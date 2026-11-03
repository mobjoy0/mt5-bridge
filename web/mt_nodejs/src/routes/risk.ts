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

async function closeAllPositions(vpsAddress: string): Promise<{ closed: number; failed: number; total: number }> {
    let closed = 0;
    let failed = 0;

    try {
        console.log(`   🔍 Fetching open positions from ${vpsAddress}...`);
        const orders = await fetchOrderList(vpsAddress);
        console.log(`   📋 Order list response:`, JSON.stringify(orders).slice(0, 500));

        // Try MANY possible response shapes
        let opened: any[] = [];
        if (Array.isArray(orders)) {
            opened = orders;
        } else if (orders && typeof orders === 'object') {
            opened = orders.opened
                  || orders.data?.opened
                  || orders.positions
                  || orders.data?.positions
                  || orders.orders
                  || orders.data?.orders
                  || orders.trades
                  || orders.data
                  || [];
            if (!Array.isArray(opened)) opened = [];
        }

        console.log(`   📊 Parsed ${opened.length} open position(s)`);

        if (opened.length === 0) {
            return { closed: 0, failed: 0, total: 0 };
        }

        // First pass
        for (const order of opened) {
            const ticket = order.ticket || order.Ticket || order.id || order.ID;
            const symbol = order.symbol || order.Symbol || '?';
            const volume = order.volume || order.Volume || order.lots || '?';

            if (!ticket) {
                console.warn(`   ⚠ Skipping order without ticket:`, JSON.stringify(order));
                failed++;
                continue;
            }

            console.log(`   → Closing ticket #${ticket} (${symbol}, ${volume})...`);

            try {
                const result = await closeSendOrder({ ticket }, vpsAddress);
                console.log(`   ✓ Closed ticket #${ticket}:`, JSON.stringify(result).slice(0, 200));
                closed++;
            } catch (closeErr: any) {
                console.error(`   ✗ Failed ticket #${ticket}: ${closeErr.message}`);
                failed++;
            }

            await new Promise(r => setTimeout(r, 300));
        }

        // Retry failed tickets once
        if (failed > 0) {
            console.log(`   🔁 Retrying ${failed} failed close(s)...`);
            await new Promise(r => setTimeout(r, 1000));

            const retryList = await fetchOrderList(vpsAddress).catch(() => null);
            let retryOpened: any[] = [];
            if (Array.isArray(retryList)) retryOpened = retryList;
            else if (retryList?.opened) retryOpened = retryList.opened;
            else if (retryList?.positions) retryOpened = retryList.positions;

            let retrySuccess = 0;
            for (const order of retryOpened) {
                const ticket = order.ticket || order.Ticket || order.id || order.ID;
                if (!ticket) continue;
                try {
                    await closeSendOrder({ ticket }, vpsAddress);
                    closed++;
                    failed--;
                    retrySuccess++;
                } catch { /* still failed */ }
                await new Promise(r => setTimeout(r, 300));
            }
            if (retrySuccess > 0) {
                console.log(`   ✅ Retry closed ${retrySuccess} more position(s)`);
            }
        }

    } catch (err: any) {
        console.error(`   ⚠ Failed to fetch/close positions: ${err.message}`);
    }

    return { closed, failed, total: closed + failed };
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

                    // Step 2: Close positions ONLY if auto_close is enabled
                    if (s.auto_close !== false) {
                        console.log(`   🚪 Auto-close ENABLED — closing positions...`);
                        const result = await closeAllPositions(s.vps_address);
                        console.log(`   ✅ Close summary: ${result.closed} closed, ${result.failed} failed, ${result.total} total`);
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
