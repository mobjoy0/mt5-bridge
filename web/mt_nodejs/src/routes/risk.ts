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

// ─── Schema bootstrap (idempotent) ───
let riskSchemaReady = false;
async function ensureRiskSchema() {
    if (riskSchemaReady) return;
    riskSchemaReady = true;
    try {
        await query(`
            CREATE TABLE IF NOT EXISTS risk_triggers (
                id SERIAL PRIMARY KEY,
                session_id INTEGER NOT NULL,
                user_id INTEGER NOT NULL,
                trigger_reason TEXT NOT NULL,
                drawdown REAL,
                profit REAL,
                positions_at_trigger INTEGER,
                positions_closed INTEGER,
                positions_remaining INTEGER,
                close_elapsed_ms INTEGER,
                triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);
        await query(`
            CREATE INDEX IF NOT EXISTS idx_risk_triggers_user
            ON risk_triggers (user_id, triggered_at DESC)
        `);
        await query(`
            CREATE TABLE IF NOT EXISTS monitor_heartbeat (
                id TEXT PRIMARY KEY DEFAULT 'singleton',
                last_tick_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                tick_count BIGINT DEFAULT 0,
                active_sessions INTEGER DEFAULT 0
            )
        `);
        console.log('✅ Risk schema ready (risk_triggers + monitor_heartbeat)');
    } catch (err: any) {
        console.error('Risk schema bootstrap error:', err.message);
    }
}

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

// ═══════════════════════════════════════════════════════════════════
// POST /risk/set-vps — user updates their own VPS address
// Body: { vps_address: "http://..." }
// ═══════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════
// POST /risk/reset — deactivate all stale sessions for current user
// ═══════════════════════════════════════════════════════════════════
router.post('/risk/reset', authMiddleware, async (req: AuthRequest, res) => {
    try {
        const userId = req.user!.id;
        const result = await query(
            `UPDATE user_risk_settings SET is_active = false, trigger_reason = 'reset_by_user', triggered_at = NOW()
             WHERE user_id = $1 AND is_active = true`,
            [userId]
        );
        res.json({
            ok: true,
            deactivated: result.rowCount || 0,
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/risk/set-vps', authMiddleware, async (req: AuthRequest, res) => {
    try {
        const userId = req.user!.id;
        const { vps_address } = req.body;
        if (!vps_address || typeof vps_address !== 'string') {
            return res.status(400).json({ error: 'vps_address required' });
        }
        const cleaned = vps_address.trim().replace(/\/$/, '');
        if (!/^https?:\/\//.test(cleaned)) {
            return res.status(400).json({ error: 'Must start with http:// or https://' });
        }
        // Verify EA reachable first
        let account;
        try {
            account = await fetchAccount(cleaned);
        } catch (err: any) {
            return res.status(400).json({
                error: `EA unreachable at ${cleaned}: ${err.message}`,
            });
        }
        // Update existing row or insert new
        const existing = await query(
            'SELECT id FROM user_mt5_accounts WHERE user_id = $1',
            [userId]
        );
        if (existing.rows.length > 0) {
            await query(
                'UPDATE user_mt5_accounts SET vps_address = $1 WHERE user_id = $2',
                [cleaned, userId]
            );
        } else {
            await query(
                'INSERT INTO user_mt5_accounts (user_id, label, vps_address) VALUES ($1, $2, $3)',
                [userId, req.user!.email, cleaned]
            );
        }
        res.json({
            success: true,
            vps_address: cleaned,
            verified_account: { balance: account.balance, equity: account.equity, login: account.login },
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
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

// ═══════════════════════════════════════════════════════════════════
// GET /risk/monitor-health — proof the 24/7 monitor is alive
// Public (no auth) so you can curl it from anywhere
// ═══════════════════════════════════════════════════════════════════
router.get('/risk/monitor-health', async (_req, res) => {
    try {
        await ensureRiskSchema();
        const result = await query(`
            SELECT last_tick_at, tick_count, active_sessions
            FROM monitor_heartbeat WHERE id = 'singleton'
        `);
        if (result.rows.length === 0) {
            return res.json({
                ok: false,
                health: 'NEVER_TICKED',
                message: 'Monitor has not run yet — restart backend'
            });
        }
        const row = result.rows[0];
        const secondsAgo = Math.floor((Date.now() - new Date(row.last_tick_at).getTime()) / 1000);
        const healthy = secondsAgo < 30; // 3s interval → stale if > 30s
        res.json({
            ok: healthy,
            health: healthy ? 'HEALTHY' : 'STALLED',
            last_tick_at: row.last_tick_at,
            seconds_since_tick: secondsAgo,
            total_ticks: Number(row.tick_count),
            active_sessions: row.active_sessions,
            note: healthy
                ? 'Monitor is running every 3s — SL/TP works 24/7 without the app'
                : 'Monitor has not ticked in >30s — check Render logs',
        });
    } catch (err: any) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

// ═══════════════════════════════════════════════════════════════════
// POST /risk/close-all-now — emergency close ALL positions + stop ALL EAs
// Use this to test or as panic button
// ═══════════════════════════════════════════════════════════════════
router.post('/risk/close-all-now', authMiddleware, async (req: AuthRequest, res) => {
    try {
        const userId = req.user!.id;
        const vpsAddress = await getUserVps(userId);
        if (!vpsAddress) return res.status(400).json({ error: 'No VPS assigned' });

        console.log(`🚨 Manual close-all requested by user ${userId} (${vpsAddress})`);

        // Stop all EAs first
        await Promise.allSettled([
            setGlobalVariable('PipNex_Enable', 0, vpsAddress),
            setGlobalVariable('Nova_Enable', 0, vpsAddress),
            setGlobalVariable('Smc_Enable', 0, vpsAddress),
            setGlobalVariable('Punex_Enable', 0, vpsAddress),
        ]);
        await new Promise(r => setTimeout(r, 300));

        const result = await closeAllPositions(vpsAddress, 5000);

        // Also deactivate any active sessions
        await query(
            `UPDATE user_risk_settings SET is_active = false, trigger_reason = 'manual_close_all', triggered_at = NOW()
             WHERE user_id = $1 AND is_active = true`,
            [userId]
        );

        res.json({
            ok: true,
            closed: result.closed,
            failed: result.failed,
            remaining: result.remaining,
            elapsed_ms: result.elapsedMs,
        });
    } catch (err: any) {
        console.error('close-all-now error:', err);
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

// ═══════════════════════════════════════════════════════════════════
// GET /risk/triggers — user's trigger history (last 20)
// Shows every SL/TP event, even ones that fired while offline
// ═══════════════════════════════════════════════════════════════════
router.get('/risk/triggers', authMiddleware, async (req: AuthRequest, res) => {
    try {
        await ensureRiskSchema();
        const userId = req.user!.id;
        const result = await query(`
            SELECT id, session_id, trigger_reason, drawdown, profit,
                   positions_at_trigger, positions_closed, positions_remaining,
                   close_elapsed_ms, triggered_at
            FROM risk_triggers
            WHERE user_id = $1
            ORDER BY triggered_at DESC
            LIMIT 20
        `, [userId]);
        res.json({ ok: true, triggers: result.rows });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
});

export async function monitorRiskSessions() {
    try {
        await ensureRiskSchema();

        // Ensure auto_close column exists
        try {
            await query('ALTER TABLE user_risk_settings ADD COLUMN IF NOT EXISTS auto_close BOOLEAN DEFAULT true');
        } catch { /* ignore */ }

        // Fix: multi-VPS dedupe via LATERAL — one session per user, most recent VPS
        const sessions = await query(`
            SELECT DISTINCT ON (r.id)
                r.*, a.vps_address, COALESCE(r.auto_close, true) as auto_close
            FROM user_risk_settings r
            LEFT JOIN LATERAL (
                SELECT vps_address
                FROM user_mt5_accounts
                WHERE user_id = r.user_id AND vps_address IS NOT NULL
                ORDER BY id DESC
                LIMIT 1
            ) a ON true
            WHERE r.is_active = true AND a.vps_address IS NOT NULL
            ORDER BY r.id, a.vps_address
        `);

        // Heartbeat every tick (proof monitor is alive)
        try {
            await query(`
                INSERT INTO monitor_heartbeat (id, last_tick_at, tick_count, active_sessions)
                VALUES ('singleton', NOW(), 1, $1)
                ON CONFLICT (id) DO UPDATE SET
                    last_tick_at = NOW(),
                    tick_count = monitor_heartbeat.tick_count + 1,
                    active_sessions = EXCLUDED.active_sessions
            `, [sessions.rows.length]);
        } catch { /* ignore */ }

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
                    let closeElapsedMs = 0;
                    let positionsAtTrigger = 0;
                    let positionsClosed = 0;
                    let positionsRemaining = 0;

                    if (s.auto_close !== false) {
                        console.log(`   🚪 Auto-close ENABLED — closing all positions (5s budget)...`);
                        const result = await closeAllPositions(s.vps_address, 5000);
                        positionsAtTrigger = result.total;
                        positionsClosed = result.closed;
                        positionsRemaining = result.remaining.length;
                        closeElapsedMs = result.elapsedMs;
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

                    // ─── Log trigger to audit trail ───
                    try {
                        await query(`
                            INSERT INTO risk_triggers
                            (session_id, user_id, trigger_reason, drawdown, profit,
                             positions_at_trigger, positions_closed, positions_remaining, close_elapsed_ms)
                            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                        `, [
                            s.id, s.user_id, trigger,
                            drawdown, profit,
                            positionsAtTrigger, positionsClosed, positionsRemaining, closeElapsedMs
                        ]);
                        console.log(`   📝 Trigger logged to audit trail`);
                    } catch (logErr: any) {
                        console.error(`   ⚠️ Failed to log trigger: ${logErr.message}`);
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
