import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAccount, sendCommand } from '../hooks/useApi';
import { AccountStats } from './AccountStats';
import { getOrders } from '../api/nodejsApiClient';
import { QuantumAICard } from './QuantumAICard';
import type { PipnexSuggestion, NovaSuggestion, SmcSuggestion, PunexSuggestion } from './quantumAI';
import {
    AlertCircle, Play, Square, Key, WifiOff, Server,
    AlertTriangle, RefreshCw, Shield, TrendingUp, TrendingDown,
    BookOpen, X as XIcon, Zap, Activity, ChevronDown,
    Info, Clock, BarChart3, Sparkles, Crown, MessageCircle,
    ArrowRight, DollarSign, CheckCircle2
} from 'lucide-react';
import { toast } from 'react-toastify';

type StrategyType = 'pipnex' | 'nova' | 'smc' | 'punex';

const BOT_PRICE = '$195';
// (WHATSAPP_NUMBER removed)
// (WHATSAPP_MESSAGE removed)
// (WHATSAPP_LINK removed — Get Access now goes to /subscribe)
const LOGO_URL = 'https://i.postimg.cc/RFMfM938/Neon-Cloud-Forex-AI-Logo.png';

const PREFIX: Record<StrategyType, string> = {
    pipnex: 'PipNex_',
    nova:   'Nova_',
    smc:    'Smc_',
    punex:  'Punex_',
};
const ENABLE_KEY: Record<StrategyType, string> = {
    pipnex: 'PipNex_Enable',
    nova:   'Nova_Enable',
    smc:    'Smc_Enable',
    punex:  'Punex_Enable',
};
const DISPLAY_NAME: Record<StrategyType, string> = {
    pipnex: 'PipNex',
    nova:   'NOVA',
    smc:    'SMC',
    punex:  'Punex',
};

function getStoredState(key: string, defaultValue: boolean): boolean {
    const stored = localStorage.getItem(key);
    if (stored === null) return defaultValue;
    return stored === 'true';
}
function setStoredState(key: string, value: boolean) {
    localStorage.setItem(key, String(value));
}
function loadStoredSettings(key: string): Record<string, any> {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
        return {};
    } catch { return {}; }
}
function saveStoredSettings(key: string, value: Record<string, any>) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

interface RiskSession {
    id: number;
    starting_balance: number;
    starting_equity: number;
    sl_amount: number | null;
    tp_amount: number | null;
    is_active: boolean;
    trigger_reason: string | null;
    triggered_at: string | null;
    created_at: string;
}
interface RiskCurrent {
    balance: number;
    equity: number;
    drawdown: number;
    profit: number;
    raw_drawdown: number;
    raw_profit: number;
}

export const Dashboard: React.FC = () => {
    const navigate = useNavigate();
    const { account, loading, error, refetch } = useAccount();
    const [vpsAddress, setVpsAddress] = useState<string | null>(null);

    const [pipnexEnabled, setPipnexEnabled] = useState(() => getStoredState('pipnexEnabled', false));
    const [novaEnabled, setNovaEnabled]     = useState(() => getStoredState('novaEnabled', false));
    const [smcEnabled, setSmcEnabled]       = useState(() => getStoredState('smcEnabled', false));
    const [punexEnabled, setPunexEnabled]   = useState(() => getStoredState('punexEnabled', false));

    const [pipnexSettings, setPipnexSettings] = useState<Record<string, any>>(() => loadStoredSettings('pipnexSettings'));
    const [novaSettings, setNovaSettings]     = useState<Record<string, any>>(() => loadStoredSettings('novaSettings'));
    const [smcSettings, setSmcSettings]       = useState<Record<string, any>>(() => loadStoredSettings('smcSettings'));
    const [punexSettings, setPunexSettings]   = useState<Record<string, any>>(() => loadStoredSettings('punexSettings'));

    const [isToggling, setIsToggling] = useState<string | null>(null);
    const [selectedEA, setSelectedEA] = useState<StrategyType>(() => (localStorage.getItem('dashboard_selected_ea') as StrategyType) || 'pipnex');
    const handleEASelect = (id: StrategyType) => { setSelectedEA(id); localStorage.setItem('dashboard_selected_ea', id); };
    const [commandError, setCommandError] = useState<string | null>(null);
    const [eaConnected, setEaConnected] = useState<boolean | null>(null);
    const [refreshingUser, setRefreshingUser] = useState(false);
    const [positions, setPositions] = useState<any[]>([]);

    const [slInput, setSlInput] = useState<string>(() => localStorage.getItem('riskSl') || '');
    const [tpInput, setTpInput] = useState<string>(() => localStorage.getItem('riskTp') || '');
    const [riskSession, setRiskSession] = useState<RiskSession | null>(null);
    const [riskCurrent, setRiskCurrent] = useState<RiskCurrent | null>(null);
    const [triggerAlert, setTriggerAlert] = useState<string | null>(null);
    const [autoCloseEnabled, setAutoCloseEnabled] = useState(() => getStoredState('autoCloseEnabled', false));
    const [showWelcomeGuide, setShowWelcomeGuide] = useState(false);

    // ─── Welcome banner animation state ─────────────────────
    const [showWelcomeBanner, setShowWelcomeBanner] = useState(false);

    const dismissedTriggers = useRef<Set<number>>(new Set());
    const bannerTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const accessKey = localStorage.getItem('accessKey') || '';
    const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8891/v1';

    useEffect(() => { localStorage.setItem('riskSl', slInput); }, [slInput]);
    useEffect(() => { localStorage.setItem('riskTp', tpInput); }, [tpInput]);
    useEffect(() => { saveStoredSettings('pipnexSettings', pipnexSettings); }, [pipnexSettings]);
    useEffect(() => { saveStoredSettings('novaSettings', novaSettings); }, [novaSettings]);
    useEffect(() => { saveStoredSettings('smcSettings', smcSettings); }, [smcSettings]);
    useEffect(() => { saveStoredSettings('punexSettings', punexSettings); }, [punexSettings]);
    useEffect(() => { setStoredState('autoCloseEnabled', autoCloseEnabled); }, [autoCloseEnabled]);

    // ─── Welcome banner on mount ────────────────────────────
    useEffect(() => {
        const t = setTimeout(() => setShowWelcomeBanner(true), 200);
        const hide = setTimeout(() => setShowWelcomeBanner(false), 6000);
        return () => { clearTimeout(t); clearTimeout(hide); };
    }, []);

    useEffect(() => {
        const hasSeenGuide = localStorage.getItem('hasSeenWelcomeGuide');
        if (!hasSeenGuide) {
            const timer = setTimeout(() => setShowWelcomeGuide(true), 800);
            return () => clearTimeout(timer);
        }
    }, []);

    const dismissWelcomeGuide = () => {
        localStorage.setItem('hasSeenWelcomeGuide', 'true');
        setShowWelcomeGuide(false);
    };
    const goToGuide = () => {
        localStorage.setItem('hasSeenWelcomeGuide', 'true');
        setShowWelcomeGuide(false);
        navigate('/guide');
    };

    const loadUserFromStorage = () => {
        const userStr = localStorage.getItem('user');
        if (userStr) {
            try {
                const user = JSON.parse(userStr);
                setVpsAddress(user.vps_address || null);
            } catch (e) { console.error('Failed to parse user', e); }
        }
    };

    const refreshUserInfo = async (showToast = false) => {
        setRefreshingUser(true);
        try {
            const token = localStorage.getItem('token');
            const response = await fetch(`${API_URL}/auth/me`, {
                headers: { 'Authorization': `Bearer ${token}` },
            });
            if (!response.ok) throw new Error('Failed to fetch user info');
            const user = await response.json();
            const existingUser = JSON.parse(localStorage.getItem('user') || '{}');
            const updatedUser = { ...existingUser, ...user };
            localStorage.setItem('user', JSON.stringify(updatedUser));
            if (user.vps_address) {
                setVpsAddress(user.vps_address);
                if (showToast) toast.success('VPS address updated: ' + user.vps_address);
            } else {
                setVpsAddress(null);
                if (showToast) toast.info('No VPS assigned yet');
            }
        } catch (err: any) {
            console.error('Refresh user info error:', err);
            if (showToast) toast.error('Failed to refresh user info: ' + err.message);
        } finally { setRefreshingUser(false); }
    };

    const fetchRiskStatus = async () => {
        try {
            const token = localStorage.getItem('token');
            const res = await fetch(`${API_URL}/risk/status`, {
                headers: { 'Authorization': `Bearer ${token}` },
            });
            if (!res.ok) return;
            const data = await res.json();

            if (data.session) {
                setRiskSession(data.session);
                setRiskCurrent(data.current || null);

                const sessionId = data.session.id;
                const reason = data.session.trigger_reason;

                if ((reason === 'sl_hit' || reason === 'tp_hit') &&
                    !dismissedTriggers.current.has(sessionId)) {
                    dismissedTriggers.current.add(sessionId);
                    setTriggerAlert(reason);

                    setPipnexEnabled(false);
                    setNovaEnabled(false);
                    setSmcEnabled(false);
                    setPunexEnabled(false);
                    setStoredState('pipnexEnabled', false);
                    setStoredState('novaEnabled', false);
                    setStoredState('smcEnabled', false);
                    setStoredState('punexEnabled', false);

                    sendCommand('PipNex_Enable', 0).catch(err => console.error('PipTrader stop:', err));
                    sendCommand('Nova_Enable', 0).catch(err => console.error('Nova stop:', err));
                    sendCommand('Smc_Enable', 0).catch(err => console.error('SMC stop:', err));
                    sendCommand('Punex_Enable', 0).catch(err => console.error('Punex stop:', err));

                    fetch(`${API_URL}/risk/stop`, {
                        method: 'POST',
                        headers: { 'Authorization': `Bearer ${token}` },
                    }).catch(() => {});

                    console.log(`[Risk Guard] ${reason === 'sl_hit' ? 'SL' : 'TP'} hit — all EAs stopped`);

                    if (reason === 'sl_hit') {
                        toast.error(
                            `STOP LOSS HIT — All algos stopped. Drawdown: $${data.session.sl_amount?.toFixed(2)}`,
                            { autoClose: 8000, position: 'top-center' }
                        );
                    } else {
                        toast.success(
                            `TARGET PROFIT HIT — All algos stopped. Profit: $${data.session.tp_amount?.toFixed(2)}`,
                            { autoClose: 8000, position: 'top-center' }
                        );
                    }

                    fetch(`${API_URL}/risk/dismiss`, {
                        method: 'POST',
                        headers: { 'Authorization': `Bearer ${token}` },
                    }).catch(() => {});

                    if (bannerTimeoutRef.current) clearTimeout(bannerTimeoutRef.current);
                    bannerTimeoutRef.current = setTimeout(() => setTriggerAlert(null), 30000);
                }
            } else {
                setRiskSession(null);
                setRiskCurrent(null);
            }
        } catch { /* silent */ }
    };

    useEffect(() => {
        loadUserFromStorage();
        refreshUserInfo(false);
        fetchRiskStatus();
        const userInterval = setInterval(() => refreshUserInfo(false), 30000);
        const riskInterval = setInterval(fetchRiskStatus, 5000);
        return () => {
            clearInterval(userInterval);
            clearInterval(riskInterval);
            if (bannerTimeoutRef.current) clearTimeout(bannerTimeoutRef.current);
        };
    }, []);

    useEffect(() => {
        if (!vpsAddress) return;
        const fetchPositions = async () => {
            try {
                const data = await getOrders();
                setPositions(data.opened || []);
            } catch { /* silent */ }
        };
        fetchPositions();
        const interval = setInterval(fetchPositions, 3000);
        return () => clearInterval(interval);
    }, [vpsAddress]);

    useEffect(() => {
        const checkEaHealth = async () => {
            if (!vpsAddress) { setEaConnected(false); return; }
            try {
                const token = localStorage.getItem('token');
                const response = await fetch(`${API_URL}/ea/status`, {
                    method: 'GET',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`,
                    },
                });
                if (response.ok) {
                    const data = await response.json();
                    setEaConnected(data.connected);
                } else setEaConnected(false);
            } catch { setEaConnected(false); }
        };
        checkEaHealth();
        const interval = setInterval(checkEaHealth, 15000);
        return () => clearInterval(interval);
    }, [vpsAddress]);

    useEffect(() => {
        if (!vpsAddress) return;
        const interval = setInterval(() => { refetch(); }, 1000);
        return () => clearInterval(interval);
    }, [vpsAddress, refetch]);

    useEffect(() => { setStoredState('pipnexEnabled', pipnexEnabled); }, [pipnexEnabled]);
    useEffect(() => { setStoredState('novaEnabled', novaEnabled); }, [novaEnabled]);
    useEffect(() => { setStoredState('smcEnabled', smcEnabled); }, [smcEnabled]);
    useEffect(() => { setStoredState('punexEnabled', punexEnabled); }, [punexEnabled]);

    const startRiskSession = async (): Promise<boolean> => {
        const sl = parseFloat(slInput);
        const tp = parseFloat(tpInput);
        if ((!sl || sl <= 0) && (!tp || tp <= 0)) return true;
        try {
            const token = localStorage.getItem('token');
            const res = await fetch(`${API_URL}/risk/start`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify({ sl: sl > 0 ? sl : null, tp: tp > 0 ? tp : null, auto_close: autoCloseEnabled }),
            });
            if (!res.ok) {
                const data = await res.json();
                throw new Error(data.error || 'Failed to start risk session');
            }
            await fetchRiskStatus();
            return true;
        } catch (err: any) {
            toast.error('Risk guard failed: ' + err.message);
            return false;
        }
    };

    const stopRiskSession = async () => {
        try {
            const token = localStorage.getItem('token');
            await fetch(`${API_URL}/risk/stop`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
            });
            setRiskSession(null);
            setRiskCurrent(null);
            setTriggerAlert(null);
        } catch (err: any) { console.error('Stop risk session error:', err); }
    };

    const toggleStrategy = async (type: StrategyType, enable: boolean) => {
        if (!vpsAddress || !eaConnected) {
            toast.error('VPS not configured or EA not reachable');
            return;
        }
        setIsToggling(type);
        setCommandError(null);
        try {
            if (enable) {
                const anyEnabled =
                    (type === 'pipnex' ? true : pipnexEnabled) ||
                    (type === 'nova'   ? true : novaEnabled) ||
                    (type === 'smc'    ? true : smcEnabled) ||
                    (type === 'punex'  ? true : punexEnabled);
                if (!riskSession?.is_active && anyEnabled) {
                    const ok = await startRiskSession();
                    if (!ok) { setIsToggling(null); return; }
                }
            }

            await sendCommand(ENABLE_KEY[type], enable ? 1 : 0);

            const settings =
                type === 'pipnex' ? pipnexSettings :
                type === 'nova'   ? novaSettings   :
                type === 'smc'    ? smcSettings    :
                                    punexSettings;

            if (enable) {
                for (const [key, value] of Object.entries(settings)) {
                    if (key === 'MartingaleLevel' && !settings.Martingale) continue;
                    if (key === 'MartingaleBatch' && !settings.Martingale) continue;
                    await sendCommand(`${PREFIX[type]}${key}`, value);
                }
            }

            if (type === 'pipnex') setPipnexEnabled(enable);
            else if (type === 'nova') setNovaEnabled(enable);
            else if (type === 'smc') setSmcEnabled(enable);
            else setPunexEnabled(enable);

            if (!enable) {
                const stillEnabled =
                    (type === 'pipnex' ? (novaEnabled || smcEnabled || punexEnabled) :
                     type === 'nova'   ? (pipnexEnabled || smcEnabled || punexEnabled) :
                     type === 'smc'    ? (pipnexEnabled || novaEnabled || punexEnabled) :
                                         (pipnexEnabled || novaEnabled || smcEnabled));
                if (!stillEnabled) await stopRiskSession();
            }

            toast.success(`${DISPLAY_NAME[type]} ${enable ? 'started' : 'stopped'}`);
        } catch (err: any) {
            setCommandError(err.message || 'Failed to toggle strategy');
            toast.error(`Failed to ${enable ? 'start' : 'stop'} ${type}`);
        } finally {
            setIsToggling(null);
        }
    };

    const updateSetting = async (type: StrategyType, key: string, value: number | boolean) => {
        try {
            await sendCommand(`${PREFIX[type]}${key}`, value);
            if (type === 'pipnex') setPipnexSettings(prev => ({ ...prev, [key]: value }));
            else if (type === 'nova') setNovaSettings(prev => ({ ...prev, [key]: value }));
            else if (type === 'smc') setSmcSettings(prev => ({ ...prev, [key]: value }));
            else setPunexSettings(prev => ({ ...prev, [key]: value }));
            toast.success(`${key} updated to ${value}`);
        } catch { toast.error(`Failed to update ${key}`); }
    };

    const applyPipnexSuggestion = async (suggestion: PipnexSuggestion) => {
        const { Lot, PipStep, CloseProfit, MinProfitPercent, MaxLevels, Martingale } = suggestion;
        const values = { Lot, PipStep, CloseProfit, MinProfitPercent, MaxLevels, Martingale };
        let ok = 0, fail = 0;
        for (const [key, value] of Object.entries(values)) {
            try {
                await sendCommand(`PipNex_${key}`, value as number | boolean);
                ok++;
            } catch { fail++; }
        }
        setPipnexSettings(prev => ({ ...prev, ...values }));
        if (fail === 0) toast.success(`✅ Quantum AI applied ${ok} PipTrader settings`);
        else toast.warning(`Applied ${ok}/${ok + fail} PipTrader settings`);
    };

    const applyNovaSuggestion = async (suggestion: NovaSuggestion) => {
        const { LotSize, SwingStrength, RewardRisk, MaxPositions } = suggestion;
        const values = { LotSize, SwingStrength, RewardRisk, MaxPositions };
        let ok = 0, fail = 0;
        for (const [key, value] of Object.entries(values)) {
            try { await sendCommand(`Nova_${key}`, value as number); ok++; }
            catch { fail++; }
        }
        setNovaSettings(prev => ({ ...prev, ...values }));
        if (fail === 0) toast.success(`✅ Quantum AI applied ${ok} NOVA settings`);
        else toast.warning(`Applied ${ok}/${ok + fail} NOVA settings`);
    };

    const applySmcSuggestion = async (suggestion: SmcSuggestion) => {
        const { LotSize, SwingStrength, RewardRisk, MaxPositions } = suggestion;
        const values = { LotSize, SwingStrength, RewardRisk, MaxPositions };
        let ok = 0, fail = 0;
        for (const [key, value] of Object.entries(values)) {
            try { await sendCommand(`Smc_${key}`, value as number); ok++; }
            catch { fail++; }
        }
        setSmcSettings(prev => ({ ...prev, ...values }));
        if (fail === 0) toast.success(`✅ Quantum AI applied ${ok} SMC settings`);
        else toast.warning(`Applied ${ok}/${ok + fail} SMC settings`);
    };

    const applyPunexSuggestion = async (suggestion: PunexSuggestion) => {
        const { Lot, RiskPercent, RewardRisk, NumPositions, UseFixedLot } = suggestion;
        const values = { Lot, RiskPercent, RewardRisk, NumPositions, UseFixedLot };
        let ok = 0, fail = 0;
        for (const [key, value] of Object.entries(values)) {
            try { await sendCommand(`Punex_${key}`, value as number | boolean); ok++; }
            catch { fail++; }
        }
        setPunexSettings(prev => ({ ...prev, ...values }));
        if (fail === 0) toast.success(`✅ Quantum AI applied ${ok} Punex settings`);
        else toast.warning(`Applied ${ok}/${ok + fail} Punex settings`);
    };

    const [localInputs, setLocalInputs] = useState<Record<string, Record<string, string>>>({
        pipnex: {}, nova: {}, smc: {}, punex: {},
    });

    useEffect(() => {
        const initLocal = (type: StrategyType) => {
            const settings =
                type === 'pipnex' ? pipnexSettings :
                type === 'nova'   ? novaSettings   :
                type === 'smc'    ? smcSettings    :
                                    punexSettings;
            const defs =
                type === 'pipnex' ? PIPNEX_SETTINGS :
                type === 'nova'   ? NOVA_SETTINGS   :
                type === 'smc'    ? SMC_SETTINGS    :
                                    PUNEX_SETTINGS;
            const inputs: Record<string, string> = {};
            for (const def of defs) {
                if (def.type === 'number') {
                    const val = settings[def.key] ?? def.default;
                    inputs[def.key] = String(val);
                }
            }
            setLocalInputs(prev => ({ ...prev, [type]: inputs }));
        };
        initLocal('pipnex');
        initLocal('nova');
        initLocal('smc');
        initLocal('punex');
    }, [pipnexSettings, novaSettings, smcSettings, punexSettings]);

    const handleInputChange = (type: StrategyType, key: string, rawValue: string) => {
        setLocalInputs(prev => ({ ...prev, [type]: { ...prev[type], [key]: rawValue } }));
    };

    const handleInputBlur = (type: StrategyType, key: string) => {
        const raw = localInputs[type]?.[key] || '';
        const num = parseFloat(raw);
        if (!isNaN(num)) {
            updateSetting(type, key, num);
        } else {
            const settings =
                type === 'pipnex' ? pipnexSettings :
                type === 'nova'   ? novaSettings   :
                type === 'smc'    ? smcSettings    :
                                    punexSettings;
            const defs =
                type === 'pipnex' ? PIPNEX_SETTINGS :
                type === 'nova'   ? NOVA_SETTINGS   :
                type === 'smc'    ? SMC_SETTINGS    :
                                    PUNEX_SETTINGS;
            const def = defs.find((d: any) => d.key === key);
            if (def) {
                const currentVal = settings[key] ?? def.default;
                setLocalInputs(prev => ({ ...prev, [type]: { ...prev[type], [key]: String(currentVal) } }));
            }
        }
    };

    const handleCheckboxChange = (type: StrategyType, key: string, checked: boolean) => {
        sendCommand(`${PREFIX[type]}${key}`, checked).catch(console.error);
        if (type === 'pipnex') setPipnexSettings(prev => ({ ...prev, [key]: checked }));
        else if (type === 'nova') setNovaSettings(prev => ({ ...prev, [key]: checked }));
        else if (type === 'smc') setSmcSettings(prev => ({ ...prev, [key]: checked }));
        else setPunexSettings(prev => ({ ...prev, [key]: checked }));
        toast.success(`${key} ${checked ? 'enabled' : 'disabled'}`);
    };

    // ═══════════════════════════════════════════════════════════
    //  EA NOT CONFIGURED SCREEN
    // ═══════════════════════════════════════════════════════════
    if (!vpsAddress) {
        return (
            <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 p-4 md:p-6 flex items-center justify-center">
                <div className="w-full max-w-lg">
                    <div className="relative bg-gradient-to-br from-slate-800/80 to-slate-900/80 backdrop-blur-xl rounded-3xl border border-slate-200 dark:border-slate-700/50 shadow-2xl overflow-hidden">
                        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-red-500/60 to-transparent" />
                        <div className="absolute -top-20 -right-20 w-64 h-64 bg-red-500/10 rounded-full blur-3xl pointer-events-none" />
                        <div className="relative p-6 sm:p-8">
                            <div className="flex justify-center mb-4">
                                <div className="relative">
                                    <div className="absolute inset-0 bg-red-500/40 blur-xl rounded-full" />
                                    <div className="relative inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-gradient-to-br from-red-500 to-rose-600 shadow-2xl shadow-red-600/40 ring-1 ring-red-300/40">
                                        <AlertCircle size={36} className="text-slate-900 dark:text-white" />
                                    </div>
                                </div>
                            </div>
                            <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white text-center mb-2">EA Not Configured</h2>
                            <p className="text-slate-600 dark:text-slate-400 dark:text-slate-400 text-sm text-center mb-6 max-w-md mx-auto">
                                Your account is registered but your trading setup hasn't been activated yet. Complete the steps below to unlock full access.
                            </p>

                            <div className="relative bg-gradient-to-br from-red-500/10 via-rose-500/5 to-slate-900/40 border-2 border-red-500/40 rounded-2xl p-5 mb-5 overflow-hidden">
                                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-red-400/10 to-transparent -translate-x-full animate-shimmer" />
                                <div className="relative flex items-center justify-between gap-4">
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2 mb-1">
                                            <Crown size={14} className="text-red-400" />
                                            <span className="text-[10px] text-red-300 uppercase tracking-widest font-bold">Lifetime Access</span>
                                        </div>
                                        <div className="flex items-baseline gap-2">
                                            <span className="text-4xl font-black bg-gradient-to-r from-red-200 via-rose-300 to-orange-300 bg-clip-text text-transparent">
                                                {BOT_PRICE}
                                            </span>
                                            <span className="text-xs text-slate-600 dark:text-slate-400 dark:text-slate-400 line-through">$400</span>
                                        </div>
                                        <p className="text-[11px] text-slate-600 dark:text-slate-400 dark:text-slate-400 mt-1">One-time payment · No monthly fees · Trade forever</p>
                                    </div>
                                    <div className="flex-shrink-0 p-3 bg-gradient-to-br from-red-500 to-rose-600 rounded-2xl shadow-lg shadow-red-600/30 ring-1 ring-red-300/40">
                                        <DollarSign size={26} className="text-slate-900 dark:text-white" />
                                    </div>
                                </div>
                                <div className="relative mt-4 pt-4 border-t border-red-500/20 grid grid-cols-2 gap-2">
                                    {['PipTrader Scalper Algo', 'NOVA Swing Algo', 'SMC Swing Trader', 'Punex Asian Session'].map((item, i) => (
                                        <div key={i} className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
                                            <CheckCircle2 size={11} className="text-emerald-400 flex-shrink-0" />
                                            <span className="truncate">{item}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div className="space-y-2.5 mb-5">
                                <a href="/subscribe"
                                   className="group relative flex items-center justify-between gap-3 bg-gradient-to-r from-emerald-600 to-green-700 hover:from-emerald-500 hover:to-green-600 rounded-xl p-3.5 border border-emerald-400/40 shadow-lg shadow-emerald-600/25 transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] overflow-hidden">
                                    <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/10 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-1000" />
                                    <div className="relative flex items-center gap-3">
                                        <div className="p-2 bg-white/20 rounded-xl backdrop-blur-sm border border-white/20">
                                            <MessageCircle size={18} className="text-slate-900 dark:text-white" />
                                        </div>
                                        <div>
                                            <div className="text-slate-900 dark:text-white font-bold text-sm flex items-center gap-2">
                                                Get Lifetime Access
                                                <span className="text-[10px] bg-white/25 text-slate-900 dark:text-white px-2 py-0.5 rounded-full border border-white/30 font-extrabold">{BOT_PRICE}</span>
                                            </div>
                                            <div className="text-emerald-100 text-[11px]">Choose your plan · instant activation</div>
                                        </div>
                                    </div>
                                    <ArrowRight size={16} className="relative text-slate-900 dark:text-white group-hover:translate-x-1 transition-transform flex-shrink-0" />
                                </a>

                                <button onClick={() => refreshUserInfo(true)} disabled={refreshingUser}
                                    className="w-full flex items-center justify-center gap-2 bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-700 border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white py-3 px-4 rounded-xl text-sm font-semibold transition disabled:opacity-50">
                                    <RefreshCw size={14} className={refreshingUser ? 'animate-spin' : ''} />
                                    {refreshingUser ? 'Refreshing...' : 'Already paid? Refresh access'}
                                </button>
                            </div>

                            <div className="bg-red-900/20 border border-red-500/30 rounded-xl p-3 flex items-start gap-2">
                                <Info size={14} className="text-red-400 flex-shrink-0 mt-0.5" />
                                <p className="text-[11px] text-red-200 leading-relaxed">
                                    After completing payment, our team will configure your VPS and assign your MetaTrader 5 account. This usually takes less than 15 minutes.
                                </p>
                            </div>
                        </div>
                    </div>
                    <div className="mt-4 flex items-center justify-center gap-2 text-[10px] text-slate-600 dark:text-slate-400 dark:text-slate-500">
                        <Shield size={10} className="text-emerald-400" />
                        <span>Secure payment · Lifetime access · 24/7 support</span>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 p-4 md:p-6">
            <style>{`
                @keyframes slowPulseGreen {
                    0%   { background-position:   0% 50%; }
                    50%  { background-position: 100% 50%; }
                    100% { background-position:   0% 50%; }
                }
                @keyframes slowPulseRed {
                    0%   { background-position:   0% 50%; }
                    50%  { background-position: 100% 50%; }
                    100% { background-position:   0% 50%; }
                }
                @keyframes softGlow {
                    0%, 100% { box-shadow: 0 0 20px rgba(239, 68, 68, 0.35), 0 0 40px rgba(239, 68, 68, 0.15); }
                    50%      { box-shadow: 0 0 30px rgba(239, 68, 68, 0.65), 0 0 60px rgba(239, 68, 68, 0.30); }
                }
                @keyframes welcomeFloat {
                    0%   { opacity: 0; transform: translateY(20px) scale(0.9); }
                    15%  { opacity: 1; transform: translateY(0) scale(1); }
                    85%  { opacity: 1; transform: translateY(0) scale(1); }
                    100% { opacity: 0; transform: translateY(-10px) scale(0.95); }
                }
                @keyframes welcomeRing {
                    0%   { transform: scale(1);   opacity: 0.6; }
                    100% { transform: scale(2);   opacity: 0;   }
                }
                @keyframes welcomeShimmer {
                    0%   { background-position:   0% 50%; }
                    50%  { background-position: 100% 50%; }
                    100% { background-position:   0% 50%; }
                }
                .welcome-banner { animation: welcomeFloat 6s ease-in-out forwards; }
                .welcome-ring   { animation: welcomeRing 2.2s ease-out infinite; }
                .welcome-title  {
                    background-size: 200% 100%;
                    animation: welcomeShimmer 3s ease-in-out infinite;
                }
            `}</style>

            <div className="max-w-7xl mx-auto space-y-5">

                {/* ═══════════════════════════════════════════════════════ */}
                {/*  LIVE STATUS RIBBON                                    */}
                {/* ═══════════════════════════════════════════════════════ */}
                <div className="relative rounded-2xl border border-slate-200 dark:border-slate-700/50 bg-gradient-to-r from-slate-900/85 via-slate-900/70 to-slate-950/85 backdrop-blur-xl overflow-hidden shadow-lg shadow-black/20">
                    <div className="absolute inset-0 bg-gradient-to-r from-emerald-500/5 via-transparent to-cyan-500/5 pointer-events-none" />
                    <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-emerald-400/50 to-transparent" />
                    <div className="relative px-4 py-3 flex items-center justify-between gap-3 overflow-x-auto scrollbar-hide">
                        <div className="flex items-center gap-2.5 shrink-0">
                            <span className="relative flex w-2 h-2">
                                <span className={`absolute inset-0 rounded-full ${eaConnected ? 'bg-emerald-400' : 'bg-rose-400'} animate-ping opacity-75`} />
                                <span className={`relative w-2 h-2 rounded-full ${eaConnected ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                            </span>
                            <span className={`text-[10px] font-extrabold uppercase tracking-[0.2em] ${eaConnected ? 'text-emerald-300' : 'text-rose-300'}`}>
                                {eaConnected ? 'Live' : 'Offline'}
                            </span>
                            <span className="text-[11px] text-slate-600 dark:text-slate-400 dark:text-slate-500 font-medium hidden sm:inline">
                                · {eaConnected ? 'EA Connected' : 'Check VPS / EA'}
                            </span>
                        </div>
                        {account && (
                            <div className="flex items-center gap-3 sm:gap-5 shrink-0">
                                <div className="text-right">
                                    <div className="text-[8px] text-slate-600 dark:text-slate-400 dark:text-slate-500 uppercase font-extrabold tracking-widest">Balance</div>
                                    <div className="text-[13px] font-bold text-slate-900 dark:text-white leading-tight">${account.balance.toFixed(2)}</div>
                                </div>
                                <div className="w-px h-6 bg-slate-100 dark:bg-slate-800" />
                                <div className="text-right">
                                    <div className="text-[8px] text-slate-600 dark:text-slate-400 dark:text-slate-500 uppercase font-extrabold tracking-widest">Equity</div>
                                    <div className="text-[13px] font-bold text-slate-900 dark:text-white leading-tight">${account.equity.toFixed(2)}</div>
                                </div>
                                <div className="w-px h-6 bg-slate-100 dark:bg-slate-800" />
                                <div className="text-right">
                                    <div className="text-[8px] text-slate-600 dark:text-slate-400 dark:text-slate-500 uppercase font-extrabold tracking-widest">Floating</div>
                                    <div className={`text-[13px] font-bold leading-tight ${(account.equity - account.balance) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                        {(account.equity - account.balance) >= 0 ? '+' : ''}${(account.equity - account.balance).toFixed(2)}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* ═══════════════════════════════════════════════════════ */}
                {/*  WELCOME LOGO ANIMATION BANNER                         */}
                {/* ═══════════════════════════════════════════════════════ */}
                {showWelcomeBanner && (
                    <div className="welcome-banner relative flex flex-col items-center justify-center py-8">
                        {/* Soft ambient glow */}
                        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                            <div className="w-64 h-64 bg-gradient-to-br from-cyan-500/10 via-sky-500/8 to-blue-600/10 rounded-full blur-[80px]" />
                        </div>

                        {/* Logo — clean card */}
                        <div className="relative w-24 h-24 flex items-center justify-center mb-5">
                            <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-slate-800/60 to-slate-900/60 blur-xl" />
                            <div className="relative w-20 h-20 rounded-2xl bg-gradient-to-br from-slate-800 to-slate-900 border border-slate-200 dark:border-slate-700/60 shadow-2xl shadow-black/60 flex items-center justify-center backdrop-blur-md">
                                <img src={LOGO_URL} alt="PipTrader AI" className="w-16 h-16 object-contain" />
                            </div>
                        </div>

                        {/* Text */}
                        <h2 className="welcome-title text-2xl md:text-3xl font-extrabold bg-gradient-to-r from-white via-slate-200 to-slate-300 bg-clip-text text-transparent tracking-tight text-center">
                            Welcome Back
                        </h2>
                        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 dark:text-slate-500 font-medium tracking-wide uppercase">
                            Your algos are ready · Let&apos;s trade
                        </p>
                    </div>
                )}

                {triggerAlert && (
                    <div className={`rounded-2xl p-4 border flex items-center gap-3 backdrop-blur ${
                        triggerAlert === 'sl_hit'
                            ? 'bg-gradient-to-r from-rose-900/40 to-red-900/20 border-rose-500/50 text-rose-200'
                            : 'bg-gradient-to-r from-emerald-900/40 to-green-900/20 border-emerald-500/50 text-emerald-200'
                    }`}>
                        <div className={`p-2 rounded-xl ${
                            triggerAlert === 'sl_hit'
                                ? 'bg-rose-500/20 border border-rose-500/30'
                                : 'bg-emerald-500/20 border border-emerald-500/30'
                        }`}>
                            {triggerAlert === 'sl_hit'
                                ? <TrendingDown size={20} className="text-rose-400" />
                                : <TrendingUp size={20} className="text-emerald-400" />
                            }
                        </div>
                        <div className="flex-1 min-w-0">
                            <div className="font-bold text-sm uppercase tracking-wider">
                                {triggerAlert === 'sl_hit' ? 'Stop Loss Hit' : 'Target Profit Hit'}
                            </div>
                            <div className="text-xs opacity-80 mt-0.5">
                                {triggerAlert === 'sl_hit'
                                    ? `All algos were stopped automatically to protect your account.`
                                    : `All algos were stopped automatically — profit target reached.`}
                            </div>
                        </div>
                        <button onClick={() => setTriggerAlert(null)} className="text-xs underline opacity-70 hover:opacity-100 flex-shrink-0">
                            Dismiss
                        </button>
                    </div>
                )}

                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <div className="relative p-2.5 rounded-xl bg-gradient-to-br from-slate-800 to-slate-900 border border-slate-200 dark:border-slate-700/60 shadow-lg shadow-black/30">
                            <div className="absolute inset-0 rounded-xl bg-gradient-to-br from-cyan-500/10 to-blue-500/10 pointer-events-none" />
                            <BarChart3 className="relative text-cyan-300" size={20} strokeWidth={2.2} />
                        </div>
                        <div>
                            <h1 className="text-xl md:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                                Trading Dashboard
                            </h1>
                            <p className="text-slate-600 dark:text-slate-400 dark:text-slate-500 text-[11px] mt-0.5 font-medium">Live account · EA control · Risk management</p>
                        </div>
                    </div>

                    <div className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border backdrop-blur-md transition-all ${
                        eaConnected === null
                            ? 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/50'
                            : eaConnected
                                ? 'bg-emerald-500/10 border-emerald-500/40 shadow-lg shadow-emerald-500/10'
                                : 'bg-rose-500/10 border-rose-500/40 shadow-lg shadow-rose-500/10'
                    }`}>
                        {eaConnected === null ? (
                            <>
                                <div className="w-3.5 h-3.5 border-2 border-slate-500/40 border-t-slate-300 rounded-full animate-spin" />
                                <span className="text-slate-700 dark:text-slate-300 text-[11px] font-semibold">Connecting...</span>
                            </>
                        ) : eaConnected ? (
                            <>
                                <span className="relative flex w-1.5 h-1.5">
                                    <span className="absolute inset-0 rounded-full bg-emerald-400 animate-ping opacity-75" />
                                    <span className="relative w-1.5 h-1.5 rounded-full bg-emerald-400" />
                                </span>
                                <div className="flex flex-col leading-tight">
                                    <span className="text-emerald-300 text-[10px] font-bold uppercase tracking-widest">Live</span>
                                    <span className="text-slate-600 dark:text-slate-400 dark:text-slate-500 text-[9px] font-mono">{vpsAddress?.replace('http://', '') || 'EA active'}</span>
                                </div>
                            </>
                        ) : (
                            <>
                                <WifiOff size={14} className="text-rose-400" />
                                <div className="flex flex-col leading-tight">
                                    <span className="text-rose-300 text-[10px] font-bold uppercase tracking-widest">Offline</span>
                                    <span className="text-slate-600 dark:text-slate-400 dark:text-slate-500 text-[9px]">Check VPS</span>
                                </div>
                            </>
                        )}
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {accessKey && (
                        <div className="group relative bg-white/60 dark:bg-slate-900/60 backdrop-blur rounded-xl p-3 border border-slate-200 dark:border-slate-800 hover:border-amber-500/30 transition-all overflow-hidden">
                            <div className="absolute inset-0 bg-gradient-to-br from-amber-500/5 to-transparent opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />
                            <div className="relative flex items-center gap-2.5">
                                <div className="p-1.5 rounded-md bg-amber-500/15 border border-amber-500/30 flex-shrink-0">
                                    <Key size={12} className="text-amber-300" />
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="text-[9px] text-slate-600 dark:text-slate-400 dark:text-slate-500 uppercase tracking-widest font-bold">Access Key</div>
                                    <code className="text-slate-800 dark:text-slate-200 font-mono text-[11px] truncate block mt-0.5">{accessKey}</code>
                                </div>
                            </div>
                        </div>
                    )}
                    <div className={`group relative bg-white/60 dark:bg-slate-900/60 backdrop-blur rounded-xl p-3 border transition-all overflow-hidden ${
                        vpsAddress ? 'border-slate-200 dark:border-slate-800 hover:border-emerald-500/30' : 'border-rose-500/40'
                    }`}>
                        <div className={`absolute inset-0 bg-gradient-to-br ${vpsAddress ? 'from-emerald-500/5' : 'from-rose-500/5'} to-transparent opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none`} />
                        <div className="relative flex items-center gap-2.5">
                            <div className={`p-1.5 rounded-md flex-shrink-0 border ${
                                vpsAddress
                                    ? 'bg-emerald-500/15 border-emerald-500/30'
                                    : 'bg-rose-500/15 border-rose-500/40'
                            }`}>
                                <Server size={12} className={vpsAddress ? 'text-emerald-300' : 'text-rose-300'} />
                            </div>
                            <div className="flex-1 min-w-0">
                                <div className="text-[9px] text-slate-600 dark:text-slate-400 dark:text-slate-500 uppercase tracking-widest font-bold">VPS Address</div>
                                <div className="flex items-center gap-1.5 mt-0.5">
                                    <code className={`font-mono text-[11px] truncate ${vpsAddress ? 'text-slate-800 dark:text-slate-200' : 'text-rose-400'}`}>
                                        {vpsAddress || 'Pending assignment...'}
                                    </code>
                                    <button onClick={() => refreshUserInfo(true)} disabled={refreshingUser}
                                        className="text-slate-600 dark:text-slate-400 dark:text-slate-500 hover:text-emerald-400 transition disabled:opacity-50 flex-shrink-0"
                                        title="Refresh VPS info">
                                        <RefreshCw size={10} className={refreshingUser ? 'animate-spin' : ''} />
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {loading ? (
                    <div className="flex justify-center py-12">
                        <div className="text-center">
                            <div className="w-10 h-12 border-4 border-red-500/30 border-t-red-500 rounded-full animate-spin mx-auto mb-3" />
                            <p className="text-slate-600 dark:text-slate-400 dark:text-slate-400 text-xs">Loading account data...</p>
                        </div>
                    </div>
                ) : error ? (
                    <div className="bg-rose-900/20 border border-rose-500/30 rounded-2xl p-4 text-rose-400 flex items-center gap-2">
                        <AlertCircle size={18} />
                        <span className="text-sm">{error}</span>
                        <button onClick={refetch} className="ml-auto text-xs underline">Retry</button>
                    </div>
                ) : account ? (
                    <AccountStats
                        balance={account.balance}
                        equity={account.equity}
                        profit={account.equity - account.balance}
                        currency={account.currency || '$'}
                    />
                ) : null}

                <div className={`relative rounded-2xl border overflow-hidden transition-all ${
                    riskSession?.is_active
                        ? 'border-emerald-500/40 bg-gradient-to-br from-emerald-950/20 via-slate-900/90 to-slate-950 shadow-xl shadow-emerald-500/10'
                        : 'border-slate-200 dark:border-slate-700/60 bg-gradient-to-br from-slate-900 via-slate-900/90 to-slate-950 shadow-xl shadow-black/30'
                }`}>
                    {riskSession?.is_active && (
                        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-emerald-400/60 to-transparent" />
                    )}
                    <div className="relative px-5 py-4 border-b border-slate-800/60 flex items-center justify-between">
                        <div className="flex items-center gap-3">
                            <div className={`p-2 rounded-xl border ${
                                riskSession?.is_active
                                    ? 'bg-emerald-500/15 border-emerald-500/40 shadow-lg shadow-emerald-500/20'
                                    : 'bg-amber-500/10 border-amber-500/30'
                            }`}>
                                <Shield size={16} className={riskSession?.is_active ? 'text-emerald-300' : 'text-amber-300'} strokeWidth={2.2} />
                            </div>
                            <div>
                                <h2 className="text-[11px] font-extrabold text-slate-900 dark:text-white uppercase tracking-[0.18em] flex items-center gap-2">
                                    Risk Guard
                                    {riskSession?.is_active && (
                                        <span className="flex items-center gap-1 text-[9px] bg-emerald-500/15 text-emerald-300 px-2 py-0.5 rounded-full border border-emerald-500/40 normal-case tracking-normal font-bold">
                                            <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse shadow-lg shadow-emerald-500/60" />
                                            ACTIVE
                                        </span>
                                    )}
                                    {!riskSession?.is_active && (
                                        <span className="text-[9px] bg-slate-100 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 dark:text-slate-400 px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700/60 normal-case tracking-normal font-bold">
                                            STANDBY
                                        </span>
                                    )}
                                </h2>
                                <p className="text-slate-600 dark:text-slate-400 dark:text-slate-500 text-[10px] mt-0.5 font-medium">Auto-stops all algos when SL or TP is hit</p>
                            </div>
                        </div>
                        <div className="flex items-center gap-2">
                            {!riskSession?.is_active ? (
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const sl = parseFloat(slInput);
                                        const tp = parseFloat(tpInput);
                                        if ((!sl || sl <= 0) && (!tp || tp <= 0)) {
                                            toast.error('Enter Stop Loss or Take Profit first');
                                            return;
                                        }
                                        await startRiskSession();
                                    }}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-extrabold uppercase tracking-widest bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white shadow-lg shadow-emerald-600/30 transition"
                                >
                                    <Shield size={11} strokeWidth={2.5} />
                                    Activate
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    onClick={stopRiskSession}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-extrabold uppercase tracking-widest bg-rose-600/80 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/30 transition"
                                >
                                    <Square size={11} fill="currentColor" />
                                    Stop
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="p-5">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="relative rounded-xl border border-rose-500/30 bg-white/60 dark:bg-slate-900/60 p-3">
                                <label className="flex items-center gap-1.5 text-[9px] text-rose-300 uppercase tracking-[0.18em] font-extrabold mb-1.5">
                                    <TrendingDown size={10} strokeWidth={2.5} />Stop Loss
                                </label>
                                <div className="flex items-baseline gap-1">
                                    <span className="text-slate-600 dark:text-slate-400 dark:text-slate-500 font-mono text-sm">$</span>
                                    <input type="number" step="0.01" min="0"
                                        value={riskSession?.is_active ? (riskSession.sl_amount ?? '') : slInput}
                                        onChange={(e) => setSlInput(e.target.value)}
                                        placeholder="100"
                                        disabled={riskSession?.is_active}
                                        className="flex-1 bg-transparent text-slate-900 dark:text-white text-lg font-mono font-bold focus:outline-none placeholder:text-slate-600 tabular-nums disabled:opacity-60 disabled:cursor-not-allowed"
                                    />
                                </div>
                                <p className="text-[9px] text-slate-600 dark:text-slate-400 dark:text-slate-500 mt-1.5 font-medium">Stop algos if equity drops by this amount</p>
                            </div>
                            <div className="relative rounded-xl border border-emerald-500/30 bg-white/60 dark:bg-slate-900/60 p-3">
                                <label className="flex items-center gap-1.5 text-[9px] text-emerald-300 uppercase tracking-[0.18em] font-extrabold mb-1.5">
                                    <TrendingUp size={10} strokeWidth={2.5} />Take Profit
                                </label>
                                <div className="flex items-baseline gap-1">
                                    <span className="text-slate-600 dark:text-slate-400 dark:text-slate-500 font-mono text-sm">$</span>
                                    <input type="number" step="0.01" min="0"
                                        value={riskSession?.is_active ? (riskSession.tp_amount ?? '') : tpInput}
                                        onChange={(e) => setTpInput(e.target.value)}
                                        placeholder="200"
                                        disabled={riskSession?.is_active}
                                        className="flex-1 bg-transparent text-slate-900 dark:text-white text-lg font-mono font-bold focus:outline-none placeholder:text-slate-600 tabular-nums disabled:opacity-60 disabled:cursor-not-allowed"
                                    />
                                </div>
                                <p className="text-[9px] text-slate-600 dark:text-slate-400 dark:text-slate-500 mt-1.5 font-medium">Stop algos if equity rises by this amount</p>
                            </div>
                        </div>

                        <div className={`mt-5 rounded-xl border p-4 transition-all ${
                            autoCloseEnabled
                                ? 'bg-gradient-to-br from-rose-900/20 to-slate-900/40 border-rose-500/40 shadow-lg shadow-rose-500/10'
                                : 'bg-white/40 dark:bg-slate-900/40 border-slate-200 dark:border-slate-700/40'
                        }`}>
                            <div className="flex items-center justify-between gap-3">
                                <div className="flex items-start gap-3 flex-1 min-w-0">
                                    <div className={`p-1.5 rounded-lg flex-shrink-0 border ${
                                        autoCloseEnabled ? 'bg-rose-500/20 border-rose-500/40' : 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/40'
                                    }`}>
                                        <Sparkles size={14} className={autoCloseEnabled ? "text-rose-300" : "text-slate-600 dark:text-slate-400 dark:text-slate-500"} />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">Auto-Close Positions</span>
                                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border uppercase tracking-wider ${
                                                autoCloseEnabled ? 'bg-rose-500/20 text-rose-300 border-rose-500/40' : 'bg-slate-100 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 dark:text-slate-400 border-slate-200 dark:border-slate-700/40'
                                            }`}>
                                                {autoCloseEnabled ? '● Enabled' : '○ Disabled'}
                                            </span>
                                        </div>
                                        <p className="text-[10px] text-slate-600 dark:text-slate-400 dark:text-slate-500 mt-1 leading-relaxed">
                                            When ON, all open positions close automatically if Stop Loss or Take Profit hits, or any algo stops.
                                        </p>
                                    </div>
                                </div>
                                <button type="button" onClick={() => setAutoCloseEnabled(!autoCloseEnabled)}
                                    aria-pressed={autoCloseEnabled} aria-label="Toggle auto-close"
                                    className={`relative inline-flex items-center flex-shrink-0 w-14 h-7 rounded-full transition-all duration-300 shadow-lg ${
                                        autoCloseEnabled ? 'bg-gradient-to-r from-rose-500 to-red-600 shadow-rose-500/40' : 'bg-slate-700 shadow-slate-900/40'
                                    } cursor-pointer hover:scale-105 active:scale-95`}>
                                    <span className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow-md transition-transform duration-300 flex items-center justify-center ${
                                        autoCloseEnabled ? 'translate-x-7' : 'translate-x-0'
                                    }`}>
                                        {autoCloseEnabled ? <span className="w-2 h-2 rounded-full bg-rose-500" /> : <span className="w-2 h-2 rounded-full bg-slate-400" />}
                                    </span>
                                </button>
                            </div>
                        </div>

                        {riskSession?.is_active && riskCurrent && (
                            <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-2.5">
                                <div className="relative rounded-lg border border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/60 p-3 overflow-hidden">
                                    <div className="text-[8px] text-slate-600 dark:text-slate-400 dark:text-slate-500 uppercase tracking-[0.18em] font-extrabold mb-1">Start Balance</div>
                                    <div className="font-mono text-sm text-slate-800 dark:text-slate-200 font-bold tabular-nums">
                                        <span className="text-slate-600 dark:text-slate-400 dark:text-slate-500 text-xs">$</span>{riskSession.starting_balance.toFixed(2)}
                                    </div>
                                </div>
                                <div className="relative rounded-lg border border-violet-500/30 bg-white/60 dark:bg-slate-900/60 p-3 overflow-hidden">
                                    <div className="text-[8px] text-violet-300 uppercase tracking-[0.18em] font-extrabold mb-1">Live Equity</div>
                                    <div className="font-mono text-sm text-slate-900 dark:text-white font-bold tabular-nums">
                                        <span className="text-violet-400 text-xs">$</span>{riskCurrent.equity.toFixed(2)}
                                    </div>
                                </div>
                                <div className={`relative rounded-lg p-3 overflow-hidden border ${
                                    riskCurrent.raw_drawdown > 0 ? 'bg-rose-950/30 border-rose-500/40' : 'bg-white/60 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800'
                                }`}>
                                    <div className={`text-[8px] uppercase tracking-[0.18em] font-extrabold mb-1 ${
                                        riskCurrent.raw_drawdown > 0 ? 'text-rose-300' : 'text-slate-600 dark:text-slate-400 dark:text-slate-500'
                                    }`}>Drawdown</div>
                                    <div className={`font-mono text-sm font-bold tabular-nums ${
                                        riskCurrent.raw_drawdown > 0 ? 'text-rose-400' : 'text-slate-600 dark:text-slate-400 dark:text-slate-500'
                                    }`}>
                                        <span className="text-xs opacity-70">$</span>{riskCurrent.raw_drawdown.toFixed(2)}
                                        {riskSession.sl_amount && <span className="text-[9px] opacity-60 ml-1 font-normal">/ ${riskSession.sl_amount.toFixed(2)}</span>}
                                    </div>
                                </div>
                                <div className={`rounded-xl p-3 border ${
                                    riskCurrent.raw_profit > 0 ? 'bg-emerald-900/20 border-emerald-500/30' : 'bg-white/60 dark:bg-slate-900/60 border-slate-200 dark:border-slate-700/40'
                                }`}>
                                    <div className="text-[10px] text-emerald-400 uppercase tracking-wider font-semibold mb-1">Profit</div>
                                    <div className={`font-mono text-sm font-bold ${riskCurrent.raw_profit > 0 ? 'text-emerald-400' : 'text-slate-600 dark:text-slate-400 dark:text-slate-500'}`}>
                                        ${riskCurrent.raw_profit.toFixed(2)}
                                        {riskSession.tp_amount && <span className="text-[10px] opacity-60 ml-1">/ ${riskSession.tp_amount.toFixed(2)}</span>}
                                    </div>
                                </div>
                            </div>
                        )}

                        {riskSession?.is_active && (
                            <div className="mt-3 flex items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-400 dark:text-slate-500">
                                <Clock size={10} />
                                Started at {new Date(riskSession.created_at || '').toLocaleTimeString()} · Values locked until you stop all algos
                            </div>
                        )}
                    </div>
                </div>

                {account && (
                    <QuantumAICard
                        balance={account.balance}
                        equity={account.equity}
                        positions={positions}
                        riskSession={riskSession}
                        onApplyPipnex={applyPipnexSuggestion}
                        onApplyNova={applyNovaSuggestion}
                        onApplySmc={applySmcSuggestion}
                        onApplyPunex={applyPunexSuggestion}
                        disabled={!eaConnected}
                    />
                )}

                {commandError && (
                    <div className="bg-rose-900/20 border border-rose-500/30 rounded-2xl p-3 text-rose-400 text-sm flex items-center gap-2">
                        <AlertCircle size={16} />
                        <span>{commandError}</span>
                    </div>
                )}

                {/* ═══════════════════════════════════════════════════ */}
                {/* EA SELECTOR DROPDOWN                                 */}
                {/* ═══════════════════════════════════════════════════ */}
                <div className="relative rounded-2xl p-4 border border-slate-200 dark:border-slate-700/60 bg-gradient-to-br from-slate-900 via-slate-900/90 to-slate-950 shadow-xl shadow-black/30 overflow-hidden">
                    <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-cyan-400/40 to-transparent" />
                    <label className="block text-[10px] font-extrabold text-slate-600 dark:text-slate-400 dark:text-slate-400 uppercase tracking-[0.18em] mb-2 flex items-center gap-2">
                        <span className="w-1 h-1 rounded-full bg-cyan-400" />
                        Select Expert Advisor
                    </label>
                    <div className="relative">
                        <select
                            value={selectedEA}
                            onChange={(e) => handleEASelect(e.target.value as StrategyType)}
                            className="w-full bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 focus:border-cyan-500/60 hover:border-slate-600 rounded-xl px-4 py-3 pr-10 text-slate-900 dark:text-white text-sm font-bold appearance-none focus:outline-none focus:ring-2 focus:ring-cyan-500/20 transition cursor-pointer"
                        >
                            {[
                                { id: 'pipnex', icon: '📈', label: 'PipTrader Algo', enabled: pipnexEnabled },
                                { id: 'nova',   icon: '🤖', label: 'NOVA EDGE AI', enabled: novaEnabled },
                                { id: 'smc',    icon: '📊', label: 'SMC Swing Trader', enabled: smcEnabled },
                                { id: 'punex',  icon: '🌏', label: 'Punex Asian Session', enabled: punexEnabled },
                            ].map((ea) => (
                                <option key={ea.id} value={ea.id}>
                                    {ea.icon} {ea.label}{ea.enabled ? ' · ● Active' : ''}
                                </option>
                            ))}
                        </select>
                        <ChevronDown size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 dark:text-slate-400 dark:text-slate-400 pointer-events-none" />
                    </div>
                </div>

                {/* Selected EA card */}
                {selectedEA === 'pipnex' && (
                    <StrategyCard
                        type="pipnex" label="PipTrader Algo" icon="📈"
                        description="Scalper grid with martingale"
                        enabled={pipnexEnabled} settings={pipnexSettings}
                        localInputs={localInputs.pipnex}
                        onToggle={toggleStrategy} onInputChange={handleInputChange}
                        onInputBlur={handleInputBlur} onCheckboxChange={handleCheckboxChange}
                        isToggling={isToggling === 'pipnex'}
                        settingsDef={PIPNEX_SETTINGS} disabled={!eaConnected}
                    />
                )}
                {selectedEA === 'nova' && (
                    <StrategyCard
                        type="nova" label="NOVA EDGE AI" icon="🤖"
                        description="Fibonacci swing with RSI + ATR"
                        enabled={novaEnabled} settings={novaSettings}
                        localInputs={localInputs.nova}
                        onToggle={toggleStrategy} onInputChange={handleInputChange}
                        onInputBlur={handleInputBlur} onCheckboxChange={handleCheckboxChange}
                        isToggling={isToggling === 'nova'}
                        settingsDef={NOVA_SETTINGS} disabled={!eaConnected}
                    />
                )}
                {selectedEA === 'smc' && (
                    <StrategyCard
                        type="smc" label="SMC Swing Trader" icon="📊"
                        description="HTF structure + POI (OB/FVG) + LTF CHoCH"
                        enabled={smcEnabled} settings={smcSettings}
                        localInputs={localInputs.smc}
                        onToggle={toggleStrategy} onInputChange={handleInputChange}
                        onInputBlur={handleInputBlur} onCheckboxChange={handleCheckboxChange}
                        isToggling={isToggling === 'smc'}
                        settingsDef={SMC_SETTINGS} disabled={!eaConnected}
                    />
                )}
                {selectedEA === 'punex' && (
                    <StrategyCard
                        type="punex" label="Punex Asian Session" icon="🌏"
                        description="Asian range sweep + Order Block 50% entry"
                        enabled={punexEnabled} settings={punexSettings}
                        localInputs={localInputs.punex}
                        onToggle={toggleStrategy} onInputChange={handleInputChange}
                        onInputBlur={handleInputBlur} onCheckboxChange={handleCheckboxChange}
                        isToggling={isToggling === 'punex'}
                        settingsDef={PUNEX_SETTINGS} disabled={!eaConnected}
                    />
                )}
            </div>

            {showWelcomeGuide && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
                    <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/50 shadow-2xl max-w-lg w-full p-6 md:p-8 relative">
                        <button onClick={dismissWelcomeGuide} className="absolute top-4 right-4 text-slate-600 dark:text-slate-400 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition">
                            <XIcon size={20} />
                        </button>
                        <div className="flex justify-center mb-4">
                            <div className="p-4 bg-gradient-to-br from-red-600 to-rose-700 rounded-2xl shadow-lg shadow-red-600/30">
                                <BookOpen className="text-slate-900 dark:text-white" size={32} />
                            </div>
                        </div>
                        <h2 className="text-2xl font-bold text-slate-900 dark:text-white text-center mb-2">Welcome to PipTrader AI</h2>
                        <p className="text-slate-600 dark:text-slate-400 dark:text-slate-400 text-sm text-center mb-6">You're all set up. Here's what you need to know.</p>
                        <div className="space-y-3 mb-6">
                            <div className="flex items-start gap-3 bg-white/40 dark:bg-slate-900/40 rounded-xl p-3 border border-slate-200 dark:border-slate-700/40">
                                <div className="p-1.5 bg-emerald-500/20 rounded-lg flex-shrink-0 border border-emerald-500/30">
                                    <Shield size={14} className="text-emerald-400" />
                                </div>
                                <div>
                                    <div className="text-xs font-bold text-slate-900 dark:text-white mb-0.5">Set Risk Guard first</div>
                                    <div className="text-[11px] text-slate-600 dark:text-slate-400 dark:text-slate-400">Enter Stop Loss and Take Profit amounts</div>
                                </div>
                            </div>
                            <div className="flex items-start gap-3 bg-white/40 dark:bg-slate-900/40 rounded-xl p-3 border border-slate-200 dark:border-slate-700/40">
                                <div className="p-1.5 bg-red-500/20 rounded-lg flex-shrink-0 border border-red-500/30">
                                    <Play size={14} className="text-red-400" />
                                </div>
                                <div>
                                    <div className="text-xs font-bold text-slate-900 dark:text-white mb-0.5">Click Start Algo</div>
                                    <div className="text-[11px] text-slate-600 dark:text-slate-400 dark:text-slate-400">Enable any of the 4 algos to begin trading</div>
                                </div>
                            </div>
                            <div className="flex items-start gap-3 bg-white/40 dark:bg-slate-900/40 rounded-xl p-3 border border-slate-200 dark:border-slate-700/40">
                                <div className="p-1.5 bg-rose-500/20 rounded-lg flex-shrink-0 border border-rose-500/30">
                                    <Activity size={14} className="text-rose-400" />
                                </div>
                                <div>
                                    <div className="text-xs font-bold text-slate-900 dark:text-white mb-0.5">Track performance</div>
                                    <div className="text-[11px] text-slate-600 dark:text-slate-400 dark:text-slate-400">Monitor trades in Orders and History pages</div>
                                </div>
                            </div>
                        </div>
                        <div className="bg-red-900/20 border border-red-500/30 rounded-xl p-3 mb-6 flex items-start gap-2">
                            <Info size={14} className="text-red-400 flex-shrink-0 mt-0.5" />
                            <p className="text-[11px] text-red-200">Need more help? Check out the full User Guide anytime from the top bar.</p>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-3">
                            <button onClick={goToGuide}
                                className="flex-1 flex items-center justify-center gap-2 bg-gradient-to-r from-red-600 to-rose-700 hover:from-red-700 hover:to-rose-800 text-slate-900 dark:text-white font-bold py-3 px-4 rounded-xl transition transform hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-red-600/20">
                                <BookOpen size={18} />Read the Guide
                            </button>
                            <button onClick={dismissWelcomeGuide}
                                className="flex-1 bg-slate-700/50 hover:bg-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-semibold py-3 px-4 rounded-xl transition border border-slate-200 dark:border-slate-700/60">
                                I'm Ready to Trade
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const PIPNEX_SETTINGS = [
    { key: 'Lot', label: 'Lot Size', type: 'number', step: 0.01, min: 0.01, default: 0.01 },
    { key: 'PipStep', label: 'Pip Step', type: 'number', step: 1, min: 1, default: 10 },
    { key: 'CloseProfit', label: 'Close Profit ($)', type: 'number', step: 0.05, min: 0, default: 2.0 },
    { key: 'MinProfitPercent', label: 'Min Profit %', type: 'number', step: 1, min: 0, max: 100, default: 60 },
    { key: 'MaxLevels', label: 'Max Levels', type: 'number', step: 1, min: 1, default: 20 },
    { key: 'Martingale', label: 'Martingale', type: 'checkbox', default: false },
    { key: 'MartingaleLevel', label: 'Martingale Activation', type: 'number', step: 1, min: 1, max: 20, default: 1, dependsOn: 'Martingale' },
    { key: 'MartingaleBatch', label: 'Martingale Batch Size', type: 'number', step: 1, min: 1, max: 20, default: 7, dependsOn: 'Martingale' },
];

const NOVA_SETTINGS = [
    { key: 'LotSize', label: 'Lot Size', type: 'number', step: 0.01, min: 0.01, default: 0.05 },
    { key: 'SwingStrength', label: 'Swing Strength', type: 'number', step: 1, min: 1, default: 30 },
    { key: 'RewardRisk', label: 'Reward/Risk', type: 'number', step: 0.1, min: 0.1, default: 3.0 },
    { key: 'MaxPositions', label: 'Max Positions', type: 'number', step: 1, min: 1, default: 5 },
];

const SMC_SETTINGS = [
    { key: 'LotSize', label: 'Lot Size', type: 'number', step: 0.01, min: 0.01, default: 0.05 },
    { key: 'SwingStrength', label: 'Swing Strength', type: 'number', step: 1, min: 1, default: 5 },
    { key: 'RewardRisk', label: 'Reward/Risk', type: 'number', step: 0.1, min: 0.1, default: 3.0 },
    { key: 'MaxPositions', label: 'Max Positions', type: 'number', step: 1, min: 1, default: 5 },
];

const PUNEX_SETTINGS = [
    { key: 'UseFixedLot', label: 'Use Fixed Lot', type: 'checkbox', default: true },
    { key: 'Lot', label: 'Lot Size', type: 'number', step: 0.01, min: 0.01, default: 0.10 },
    { key: 'RiskPercent', label: 'Risk % (if not fixed)', type: 'number', step: 0.1, min: 0.1, max: 10, default: 1.0 },
    { key: 'RewardRisk', label: 'Reward/Risk', type: 'number', step: 0.1, min: 0.5, default: 2.0 },
    { key: 'NumPositions', label: 'Positions to Split', type: 'number', step: 1, min: 1, max: 10, default: 4 },
];

interface StrategyCardProps {
    type: StrategyType;
    label: string;
    icon: string;
    description: string;
    enabled: boolean;
    settings: Record<string, any>;
    localInputs: Record<string, string>;
    onToggle: (type: StrategyType, enable: boolean) => void;
    onInputChange: (type: StrategyType, key: string, value: string) => void;
    onInputBlur: (type: StrategyType, key: string) => void;
    onCheckboxChange: (type: StrategyType, key: string, checked: boolean) => void;
    isToggling: boolean;
    settingsDef: any[];
    disabled?: boolean;
}

const StrategyCard: React.FC<StrategyCardProps> = ({
    type, label, icon, description, enabled, settings, localInputs,
    onToggle, onInputChange, onInputBlur, onCheckboxChange,
    isToggling, settingsDef, disabled = false,
}) => {
    const activeButtonStyle: React.CSSProperties | undefined = enabled ? {
        backgroundImage: 'linear-gradient(90deg, #dc2626 0%, #ef4444 25%, #f87171 50%, #ef4444 75%, #dc2626 100%)',
        backgroundSize: '300% 100%',
        animation: 'slowPulseRed 5s ease-in-out infinite',
    } : undefined;

    return (
        <div className={`relative rounded-2xl border transition-all duration-300 overflow-hidden ${
            enabled
                ? 'border-emerald-500/40 bg-gradient-to-br from-emerald-950/20 via-slate-900/90 to-slate-950 shadow-xl shadow-emerald-500/10'
                : 'border-slate-200 dark:border-slate-700/60 bg-gradient-to-br from-slate-900 via-slate-900/90 to-slate-950 shadow-xl shadow-black/30 hover:border-slate-600/70'
        } ${disabled ? 'opacity-60 pointer-events-none' : ''}`}>
            {enabled && (
                <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-emerald-400/60 to-transparent pointer-events-none" />
            )}

            <div className="relative p-5 border-b border-slate-800/60">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className={`relative p-2.5 rounded-xl text-xl flex-shrink-0 border ${
                            enabled
                                ? 'bg-emerald-500/15 border-emerald-500/40 shadow-lg shadow-emerald-500/20'
                                : 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/60'
                        }`}>
                            <span className="relative">{icon}</span>
                            {enabled && (
                                <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-emerald-400 shadow-lg shadow-emerald-500/70 animate-pulse" />
                            )}
                        </div>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-[15px] font-extrabold text-slate-900 dark:text-white tracking-tight">{label}</h3>
                                {enabled && (
                                    <span className="flex items-center gap-1 text-[9px] bg-emerald-500/15 text-emerald-300 px-1.5 py-0.5 rounded-full border border-emerald-500/40 font-bold uppercase tracking-wider">
                                        <span className="w-1 h-1 rounded-full bg-emerald-400 animate-pulse" />
                                        Running
                                    </span>
                                )}
                                {disabled && (
                                    <span className="flex items-center gap-1 text-[9px] bg-amber-500/15 text-amber-300 px-1.5 py-0.5 rounded-full border border-amber-500/40 font-bold uppercase tracking-wider">
                                        <AlertTriangle size={9} />
                                        Offline
                                    </span>
                                )}
                            </div>
                            <p className="text-slate-600 dark:text-slate-400 dark:text-slate-500 text-[11px] mt-0.5 font-medium truncate">{description}</p>
                        </div>
                    </div>
                    <button
                        onClick={() => onToggle(type, !enabled)}
                        disabled={isToggling || disabled}
                        style={activeButtonStyle}
                        className={`flex items-center gap-2 px-4 py-2 rounded-lg font-extrabold text-[10px] uppercase tracking-widest transition-all duration-300 transform hover:scale-[1.03] active:scale-95 shadow-lg flex-shrink-0 ${
                            enabled
                                ? 'text-slate-900 dark:text-white shadow-rose-600/40 ring-1 ring-white/10'
                                : 'bg-gradient-to-r from-emerald-600 to-green-700 hover:from-emerald-500 hover:to-green-600 text-white shadow-emerald-600/30'
                        } ${(isToggling || disabled) ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                        {isToggling ? (
                            <>
                                <div className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                                <span>Working</span>
                            </>
                        ) : enabled ? (
                            <><Square size={13} fill="currentColor" /> Stop</>
                        ) : (
                            <><Play size={13} fill="currentColor" /> Start</>
                        )}
                    </button>
                </div>
            </div>

            <div className="p-5 border-t border-slate-800/60">
                <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                        <div className="p-1 rounded bg-amber-500/15 border border-amber-500/30">
                            <Zap size={10} className="text-amber-300" strokeWidth={2.5} />
                        </div>
                        <span className="text-[9px] text-slate-600 dark:text-slate-400 dark:text-slate-400 uppercase tracking-[0.18em] font-extrabold">Parameters</span>
                    </div>
                    {enabled && (
                        <span className="text-[8px] text-emerald-400 font-extrabold uppercase tracking-widest flex items-center gap-1">
                            <span className="w-1 h-1 rounded-full bg-emerald-400 animate-pulse" />
                            Live
                        </span>
                    )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {settingsDef.map((setting) => {
                        if (setting.dependsOn && !settings[setting.dependsOn]) return null;

                        const isBool = setting.type === 'checkbox';
                        const rawValue = localInputs[setting.key] ?? String(settings[setting.key] ?? setting.default);
                        const currentValue = settings[setting.key] ?? setting.default;
                        const isChanged = currentValue !== setting.default;

                        if (isBool) {
                            const checked = !!settings[setting.key];
                            return (
                                <div key={setting.key}
                                    className={`relative rounded-lg p-3 border transition-all ${
                                        checked
                                            ? 'bg-emerald-950/30 border-emerald-500/40 shadow-lg shadow-emerald-500/10'
                                            : 'bg-white/60 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800'
                                    }`}>
                                    <div className="flex items-center justify-between gap-3">
                                        <div className="flex-1 min-w-0">
                                            <div className={`text-[9px] font-extrabold uppercase tracking-[0.18em] mb-1 ${
                                                checked ? 'text-emerald-300' : 'text-slate-600 dark:text-slate-400 dark:text-slate-500'
                                            }`}>{setting.label}</div>
                                            <div className={`text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${
                                                checked ? 'text-emerald-400' : 'text-slate-600 dark:text-slate-400'
                                            }`}>
                                                <span className={`w-1.5 h-1.5 rounded-full ${checked ? 'bg-emerald-400 shadow-lg shadow-emerald-500/60 animate-pulse' : 'bg-slate-600'}`} />
                                                {checked ? 'ON' : 'OFF'}
                                            </div>
                                        </div>
                                        <button type="button" onClick={() => onCheckboxChange(type, setting.key, !checked)}
                                            disabled={disabled} aria-pressed={checked} aria-label={`Toggle ${setting.label}`}
                                            className={`relative inline-flex items-center flex-shrink-0 w-11 h-6 rounded-full transition-all duration-300 shadow-lg ${
                                                checked
                                                    ? 'bg-gradient-to-r from-emerald-500 to-green-600 shadow-emerald-500/40'
                                                    : 'bg-slate-700 shadow-slate-900/40'
                                            } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:scale-105 active:scale-95'}`}>
                                            <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-md transition-transform duration-300 flex items-center justify-center ${
                                                checked ? 'translate-x-5' : 'translate-x-0'
                                            }`}>
                                                {checked ? <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> : <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />}
                                            </span>
                                        </button>
                                    </div>
                                </div>
                            );
                        }

                        const lblLower = setting.label.toLowerCase();
                        const prefixDollar = lblLower.includes('($)') || lblLower.includes('profit') || lblLower.includes('loss');
                        const suffixPercent = lblLower.includes('%') || lblLower.includes('percent');

                        return (
                            <div key={setting.key}
                                className={`relative rounded-lg p-3 border transition-all ${
                                    isChanged
                                        ? 'bg-amber-950/20 border-amber-500/40 shadow-lg shadow-amber-500/5'
                                        : 'bg-white/60 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 hover:border-slate-200 dark:border-slate-700'
                                }`}>
                                <div className="flex items-center justify-between mb-1.5 gap-2">
                                    <label className="text-[9px] text-slate-600 dark:text-slate-400 dark:text-slate-400 font-extrabold uppercase tracking-[0.15em] truncate">{setting.label}</label>
                                    {isChanged && (
                                        <span className="flex items-center gap-1 text-[8px] text-amber-300 font-extrabold uppercase tracking-widest flex-shrink-0">
                                            <span className="w-1 h-1 rounded-full bg-amber-400 shadow-lg shadow-amber-500/60" />
                                            Mod
                                        </span>
                                    )}
                                </div>
                                <div className="flex items-baseline gap-1">
                                    {prefixDollar && <span className="text-slate-600 dark:text-slate-400 dark:text-slate-500 font-mono text-xs font-bold">$</span>}
                                    <input type="text" inputMode="decimal" value={rawValue}
                                        onChange={(e) => onInputChange(type, setting.key, e.target.value)}
                                        onBlur={() => onInputBlur(type, setting.key)}
                                        disabled={disabled}
                                        className="flex-1 min-w-0 bg-transparent text-slate-900 dark:text-white text-base font-mono font-bold tabular-nums focus:outline-none placeholder:text-slate-600 placeholder:font-normal disabled:opacity-50"
                                        placeholder={String(setting.default)}
                                    />
                                    {suffixPercent && <span className="text-slate-600 dark:text-slate-400 dark:text-slate-500 font-mono text-xs font-bold">%</span>}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
};

export default Dashboard;
