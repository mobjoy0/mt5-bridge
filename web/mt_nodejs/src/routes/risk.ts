import { Router } from 'express';
import { query } from '../db';
import { authMiddleware, AuthRequest } from '../auth';
import {
    fetchAccount,
    setGlobalVariable,
    fetchOrderList,
    closeSendOrder,
} from '../services/SocketBridgeApi';

const router = Router();

async function getUserVps(userId: number): Promise<string | null> {
    const result = await query(
        'SELECT vps_address FROM user_mt5_accounts WHERE user_id = $1 ORDER BY id DESC LIMIT 1',
        [userId]
    );
    return result.rows[0]?.vps_address || null;
}

router.post('/risk/start', authMiddleware, async (req: AuthRequest, res) => {
    try {
        const userId = req.user!.id;
        const { sl, tp, auto_close } = req.body;

        const vpsAddress = await getUserVps(userId);
        if (!vpsAddress) return res.status(400).json({ error: 'No VPS assigned' });

        let account;
        try {
            account = await fetchAccount(vpsAddress);
        } catch (err: any) {
            return res.status(503).json({ error: 'Cannot reach EA: ' + err.message });
        }

        await query(
            'UPDATE user_risk_settings SET is_active = false, trigger_reason = $1 WHERE user_id = $2 AND is_active = true',
            ['replaced', userId]
        );

        // Add auto_close column if missing (idempotent)
        try {
            await query('ALTER TABLE user_risk_settings ADD COLUMN IF NOT EXISTS auto_close BOOLEAN DEFAULT true');
        } catch { /* ignore */ }

        const result = await query(
            `INSERT INTO user_risk_settings 
             (user_id, starting_balance, starting_equity, sl_amount, tp_amount, auto_close, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, true)
             RETURNING id, starting_balance, starting_equity, sl_amount, tp_amount, auto_close, created_at`,
            [
                userId,
                account.balance,
                account.equity,
                sl && sl > 0 ? sl : null,
                tp && tp > 0 ? tp : null,
                auto_close !== false,  // default true
            ]
        );

        res.json({
            success: true,
            session: result.rows[0],
            current: { balance: account.balance, equity: account.equity },
        });
    } catch (err: any) {
        console.error('Risk start error:', err);
        res.status(500).json({ error: err.message || 'Failed to start risk session' });
    }
});

router.post('/risk/stop', authMiddleware, async (req: AuthRequest, res) => {
    try {
        const userId = req.user!.id;
        await query(
            `UPDATE user_risk_settings 
             SET is_active = false, trigger_reason = 'manual_stop', triggered_at = NOW()
             WHERE user_id = $1 AND is_active = true`,
            [userId]
        );
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/risk/status', authMiddleware, async (req: AuthRequest, res) => {
    try {
        const userId = req.user!.id;
        const result = await query(
            `SELECT id, starting_balance, starting_equity, sl_amount, tp_amount,
                    COALESCE(auto_close, true) as auto_close,
                    is_active, trigger_reason, triggered_at, created_at
             FROM user_risk_settings
             WHERE user_id = $1
             ORDER BY id DESC
             LIMIT 1`,
            [userId]
        );

        if (result.rows.length === 0) return res.json({ active: false, session: null });

        const session = result.rows[0];

        let current = null;
        if (session.is_active) {
            const vpsAddress = await getUserVps(userId);
            if (vpsAddress) {
                try {
                    const account = await fetchAccount(vpsAddress);
                    const drawdown = session.starting_equity - account.equity;
                    const profit = account.equity - session.starting_equity;
                    current = {
                        balance: account.balance,
                        equity: account.equity,
                        drawdown: Math.max(0, drawdown),
                        profit: Math.max(0, profit),
                        raw_drawdown: drawdown,
                        raw_profit: profit,
                    };
                } catch (err) {
                    // EA offline
                }
            }
        }

        res.json({ active: session.is_active, session, current });
    } catch (err: any) {
        console.error('Risk status error:', err);
        res.status(500).json({ error: err.message });
    }
});

router.post('/risk/dismiss', authMiddleware, async (req: AuthRequest, res) => {
    try {
        const userId = req.user!.id;
        await query(
            `UPDATE user_risk_settings 
             SET trigger_reason = NULL
             WHERE user_id = $1 AND trigger_reason IN ('sl_hit', 'tp_hit')`,
            [userId]
        );
        res.json({ success: true });
    } catch (err: any) {
        console.error('Risk dismiss error:', err);
        res.status(500).json({ error: err.message });
    }
});

async function closeAllPositions(
    vpsAddress: string,
    timeoutMs: number = 5000
): Promise<{ closed: number; failed: number; total: number; remaining: any[]; elapsedMs: number }> {
    const startTime = Date.now();
    let totalClosed = 0;
    let iterationCount = 0;
    let firstPositionsSeen = 0;
    const closedTickets = new Set<number>();

    console.log(`🚪 [CLOSE] START — budget ${timeoutMs}ms`);

    // ─── Parse any EA order-list response shape ───
    function parseOpenPositions(orders: any): any[] {
        if (Array.isArray(orders)) return orders;
        if (!orders || typeof orders !== 'object') return [];
        const candidate =
            orders.opened ||
            orders.data?.opened ||
            orders.positions ||
            orders.data?.positions ||
            orders.orders ||
            orders.data?.orders ||
            orders.trades ||
            orders.data?.trades ||
            (Array.isArray(orders.data) ? orders.data : []);
        return Array.isArray(candidate) ? candidate : [];
    }

    // ─── Get ticket from any shape ───
    function getTicket(o: any): number | null {
        const t = o?.ticket ?? o?.Ticket ?? o?.id ?? o?.ID ?? o?.position ?? null;
        const n = Number(t);
        return Number.isFinite(n) ? n : null;
    }

    // ─── Main loop: keep trying until 0 positions or budget exhausted ───
    while (Date.now() - startTime < timeoutMs) {
        iterationCount++;
        const elapsed = Date.now() - startTime;
        console.log(`   🔄 Iteration ${iterationCount} @ ${elapsed}ms`);

        // Re-stop EAs every loop (in case EA ignored first signal)
        try {
            await Promise.allSettled([
                setGlobalVariable('PipNex_Enable', 0, vpsAddress),
                setGlobalVariable('Nova_Enable', 0, vpsAddress),
                setGlobalVariable('Smc_Enable', 0, vpsAddress),
                setGlobalVariable('Punex_Enable', 0, vpsAddress),
            ]);
        } catch { /* ignore */ }

        // Fetch current open positions
        let opened: any[] = [];
        try {
            const orders = await fetchOrderList(vpsAddress);
            opened = parseOpenPositions(orders);
        } catch (err: any) {
            console.error(`   ⚠ Fetch failed: ${err.message}`);
            await new Promise(r => setTimeout(r, 200));
            continue;
        }

        if (iterationCount === 1) {
            firstPositionsSeen = opened.length;
            console.log(`   📊 Initial open count: ${firstPositionsSeen}`);
        }

        // Success — all closed
        if (opened.length === 0) {
            console.log(`   🎯 Zero positions confirmed`);
            break;
        }

        // Filter out already-closed tickets (stale EA cache)
        const toClose = opened
            .map(o => ({ raw: o, ticket: getTicket(o) }))
            .filter(x => x.ticket !== null && !closedTickets.has(x.ticket as number));

        if (toClose.length === 0) {
            console.log(`   ⏸ ${opened.length} still shown but all attempted — waiting for EA cache refresh`);
            await new Promise(r => setTimeout(r, 300));
            continue;
        }

        console.log(`   📤 Closing ${toClose.length} position(s) (batch=8)`);

        // Close in batches of 8
        const BATCH = 8;
        for (let i = 0; i < toClose.length; i += BATCH) {
            if (Date.now() - startTime >= timeoutMs) {
                console.log(`   ⏰ Budget exhausted mid-batch`);
                break;
            }
            const batch = toClose.slice(i, i + BATCH);
            const results = await Promise.allSettled(
                batch.map(item =>
                    closeSendOrder({ ticket: item.ticket as number }, vpsAddress)
                        .then(result => {
                            closedTickets.add(item.ticket as number);
                            totalClosed++;
                            console.log(`   ✓ Closed #${item.ticket}`);
                            return result;
                        })
                        .catch(err => {
                            console.warn(`   ✗ #${item.ticket} failed: ${err?.message || err}`);
                            throw err;
                        })
                )
            );
            // Track failures
            results.forEach((r, idx) => {
                if (r.status === 'rejected') {
                    console.warn(`   ⚠ Batch item ${idx} (ticket ${batch[idx].ticket}) rejected`);
                }
            });
        }

        // Brief pause to let MT5 remove closed positions from list
        await new Promise(r => setTimeout(r, 250));
    }

    // ─── Final verification ───
    let remaining: any[] = [];
    try {
        const finalOrders = await fetchOrderList(vpsAddress);
        remaining = parseOpenPositions(finalOrders);
    } catch { /* ignore */ }

    const elapsedMs = Date.now() - startTime;
    console.log(`🚪 [CLOSE] END — ${elapsedMs}ms, ${iterationCount} iterations`);
    console.log(`   📊 Started: ${firstPositionsSeen} | Closed: ${totalClosed} | Remaining: ${remaining.length}`);

    return {
        closed: totalClosed,
        failed: remaining.length,
        total: totalClosed + remaining.length,
        remaining: remaining.map(o => getTicket(o)).filter(t => t !== null),
        elapsedMs,
    };
}

export async function monitorRiskSessions() {
    try {
        // Ensure auto_close column exists
        try {
            await query('ALTER TABLE user_risk_settings ADD COLUMN IF NOT EXISTS auto_close BOOLEAN DEFAULT true');
        } catch { /* ignore */ }

        const sessions = await query(`
            SELECT r.*, a.vps_address, COALESCE(r.auto_close, true) as auto_close
            FROM user_risk_settings r
            JOIN user_mt5_accounts a ON a.user_id = r.user_id
            WHERE r.is_active = true AND a.vps_address IS NOT NULL
        `);

        for (const s of sessions.rows) {
            try {
                const account = await fetchAccount(s.vps_address);
                const equity = account.equity;
                const drawdown = s.starting_equity - equity;
                const profit = equity - s.starting_equity;

                let trigger: string | null = null;
                let message = '';

                if (s.sl_amount && drawdown >= s.sl_amount) {
                    trigger = 'sl_hit';
                    message = `Drawdown of $${drawdown.toFixed(2)} exceeded SL of $${s.sl_amount.toFixed(2)}`;
                } else if (s.tp_amount && profit >= s.tp_amount) {
                    trigger = 'tp_hit';
                    message = `Profit of $${profit.toFixed(2)} hit TP of $${s.tp_amount.toFixed(2)}`;
                }

                if (trigger) {
                    console.log(`🛑 ==========================================`);
                    console.log(`🛑 Risk triggered for user ${s.user_id}: ${message}`);
                    console.log(`🛑 VPS: ${s.vps_address}`);
                    console.log(`🛑 auto_close: ${s.auto_close !== false}`);

                    // Step 1: Stop all EAs (always)
                    try {
                        await setGlobalVariable('PipNex_Enable', 0, s.vps_address);
                        await setGlobalVariable('Nova_Enable', 0, s.vps_address);
                        await setGlobalVariable('Smc_Enable', 0, s.vps_address);
                        await setGlobalVariable('Punex_Enable', 0, s.vps_address);
                        console.log(`   ✓ All EAs stopped (PipNex/Nova/Smc/Punex_Enable = 0)`);
                    } catch (err: any) {
                        console.error(`   ✗ Failed to stop individual EAs: ${err.message}`);
                    }

                    // Small delay so the EA processes the stop
                    await new Promise(r => setTimeout(r, 500));

                    // Step 2: Close positions ONLY if auto_close is enabled (5s hard budget)
                    if (s.auto_close !== false) {
                        console.log(`   🚪 Auto-close ENABLED — closing all positions (5s budget)...`);
                        const result = await closeAllPositions(s.vps_address, 5000);
                        if (result.remaining.length === 0) {
                            console.log(`   ✅ ALL CLEAR — closed ${result.closed} position(s) in ${result.elapsedMs}ms`);
                        } else {
                            console.error(`   ⚠️ ${result.remaining.length} position(s) STILL OPEN after ${result.elapsedMs}ms`);
                            console.error(`   ⚠️ Remaining tickets: [${result.remaining.join(', ')}]`);
                            console.error(`   ⚠️ Manual intervention may be needed — check EA/VPS`);
                        }
                    } else {
                        console.log(`   ⏸ Auto-close DISABLED — leaving positions open (user must close manually)`);
                    }

                    // Step 3: Mark session triggered
                    await query(
                        `UPDATE user_risk_settings 
                         SET is_active = false, trigger_reason = $1, triggered_at = NOW() 
                         WHERE id = $2`,
                        [trigger, s.id]
                    );
                    console.log(`🛑 ==========================================`);
                }
            } catch (err: any) {
                console.warn(`Risk monitor: cannot reach VPS ${s.vps_address} for user ${s.user_id}:`, err.message);
            }
        }
    } catch (err: any) {
        console.error('Risk monitor error:', err);
    }
}

export default router;
