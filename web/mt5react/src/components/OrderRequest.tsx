import React, { useState, useEffect, useMemo } from 'react';
import {
    TrendingUp, TrendingDown, AlertTriangle, Target,
    Activity, Search, X, Info, Zap, Send, Shield, ChevronRight,
    BarChart3, Percent, CheckCircle2, Monitor, RefreshCw
} from 'lucide-react';
import { getQuote, placeOrder, getSymbols, getOrders } from "../api/nodejsApiClient";
import { toast } from "react-toastify";

interface OrderRequest {
    symbol: string;
    volume: number;
    order_type: "buy" | "sell";
    deviation: number;
    sl?: number;
    tp?: number;
    comment?: string;
}

interface Quote {
    symbol: string;
    bid: number;
    ask: number;
    flags: number;
    time: string;
    volume: number;
}

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8891/v1';

const OrderRequestForm: React.FC = () => {
    const [formData, setFormData] = useState<OrderRequest>({
        symbol: "",
        volume: 0.1,
        order_type: "buy",
        deviation: 5,
        sl: undefined,
        tp: undefined,
        comment: "PipTrader trade",
    });

    const [quote, setQuote] = useState<Quote | null>(null);
    const [loadingQuote, setLoadingQuote] = useState(false);
    const [quoteError, setQuoteError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const [symbols, setSymbols] = useState<string[]>([]);
    const [filteredSymbols, setFilteredSymbols] = useState<string[]>([]);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const [loadingSymbols, setLoadingSymbols] = useState(true);
    const [symbolsSet, setSymbolsSet] = useState<Set<string>>(new Set());

    // ─── Chart symbol auto-detection state ──────────────────
    const [chartSymbol, setChartSymbol] = useState<string | null>(null);
    const [detectingSymbol, setDetectingSymbol] = useState(true);
    const [symbolSource, setSymbolSource] = useState<'ea' | 'orders' | 'none'>('none');

    const userStr = localStorage.getItem('user');
    let vpsAddress = null;
    if (userStr) {
        try {
            const user = JSON.parse(userStr);
            vpsAddress = user.vps_address;
        } catch (e) {}
    }

    // ─── Load symbols ────────────────────────────────────────
    useEffect(() => {
        if (!vpsAddress) return;
        const loadSymbols = async () => {
            try {
                const data = await getSymbols();
                setSymbols(data);
                setSymbolsSet(new Set(data.map((s: string) => s.toUpperCase())));
            } catch (error) {
                console.error('Failed to load symbols:', error);
            } finally {
                setLoadingSymbols(false);
            }
        };
        loadSymbols();
    }, [vpsAddress]);

    // ─── AUTO-PREFILL: once symbols load, prefill if empty ───
    useEffect(() => {
        if (formData.symbol) return;         // user already picked something
        if (detectingSymbol) return;          // still detecting from EA
        if (symbols.length === 0) return;     // symbol list not ready

        const pick = (chartSymbol && symbols.includes(chartSymbol))
            ? chartSymbol
            : symbols[0];

        if (pick) {
            setFormData((prev) => ({ ...prev, symbol: pick }));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [symbols, chartSymbol, detectingSymbol]);

    // ─── Detect current chart symbol ────────────────────────
    // 1) Try EA status endpoint (returns the symbol the EA is attached to)
    // 2) Fallback: most common symbol from open + pending orders
    useEffect(() => {
        if (!vpsAddress) return;

        const detectChartSymbol = async () => {
            setDetectingSymbol(true);
            try {
                const token = localStorage.getItem('token');

                // Attempt 1: EA status endpoint
                try {
                    const res = await fetch(`${API_URL}/ea/status`, {
                        headers: { 'Authorization': `Bearer ${token}` },
                    });
                    if (res.ok) {
                        const data = await res.json();
                        // Support multiple possible field names
                        const sym =
                            data.symbol ||
                            data.current_symbol ||
                            data.chart_symbol ||
                            data.chartSymbol ||
                            null;
                        if (sym && typeof sym === 'string') {
                            setChartSymbol(sym);
                            setSymbolSource('ea');
                            // Auto-fill the form
                            setFormData(prev => ({ ...prev, symbol: sym }));
                            setDetectingSymbol(false);
                            return;
                        }
                    }
                } catch {
                    // fall through to next attempt
                }

                // Attempt 2: infer from recent orders
                try {
                    const data = await getOrders();
                    const opened = (data?.opened || []) as any[];
                    const pending = (data?.pending || []) as any[];
                    const all = [...opened, ...pending];

                    if (all.length > 0) {
                        const counts: Record<string, number> = {};
                        all.forEach((o) => {
                            const s = o?.symbol;
                            if (s && typeof s === 'string') {
                                counts[s] = (counts[s] || 0) + 1;
                            }
                        });
                        const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
                        if (sorted.length > 0) {
                            const best = sorted[0][0];
                            setChartSymbol(best);
                            setSymbolSource('orders');
                            setFormData(prev => ({ ...prev, symbol: best }));
                            setDetectingSymbol(false);
                            return;
                        }
                    }
                } catch {
                    // fall through
                }

                // Nothing detected
                setChartSymbol(null);
                setSymbolSource('none');
            } finally {
                setDetectingSymbol(false);
            }
        };

        detectChartSymbol();
    }, [vpsAddress]);

    // ─── Filter symbols ──────────────────────────────────────
    useEffect(() => {
        const input = formData.symbol.toUpperCase();
        if (input.length === 0) {
            setFilteredSymbols(symbols.slice(0, 20));
            return;
        }
        const filtered = symbols.filter((s) => s.toUpperCase().includes(input)).slice(0, 20);
        setFilteredSymbols(filtered);
    }, [formData.symbol, symbols]);

    const isSymbolValid = () => {
        if (!formData.symbol) return false;
        return symbolsSet.has(formData.symbol.toUpperCase());
    };

    // ─── Fetch quote when symbol changes ─────────────────────
    useEffect(() => {
        if (formData.symbol.length >= 2 && isSymbolValid() && vpsAddress) {
            fetchQuote();
        } else if (formData.symbol.length >= 2 && !isSymbolValid()) {
            setQuote(null);
            setQuoteError(`Symbol "${formData.symbol}" not recognized. Please select from the dropdown.`);
        } else {
            setQuote(null);
            setQuoteError(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [formData.symbol, symbolsSet, vpsAddress]);

    const fetchQuote = async () => {
        if (!formData.symbol || !vpsAddress) return;
        if (!isSymbolValid()) {
            setQuoteError(`Symbol "${formData.symbol}" not recognized.`);
            return;
        }
        setLoadingQuote(true);
        setQuoteError(null);
        try {
            const quoteData = await getQuote(formData.symbol);
            setQuote(quoteData);
        } catch (error) {
            setQuoteError(error instanceof Error ? error.message : "Failed to fetch quote");
            setQuote(null);
        } finally {
            setLoadingQuote(false);
        }
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value } = e.target;
        setFormData((prev) => ({
            ...prev,
            [name]: name === "volume" || name === "sl" || name === "tp" || name === "deviation"
                ? value === "" ? undefined : parseFloat(value)
                : value,
        }));
        if (name === "symbol") {
            setShowSuggestions(true);
            setQuoteError(null);
        }
    };

    const handleSymbolSelect = (symbol: string) => {
        setFormData((prev) => ({ ...prev, symbol }));
        setShowSuggestions(false);
        setQuoteError(null);
    };

    const handleUseChartSymbol = () => {
        if (chartSymbol) {
            setFormData((prev) => ({ ...prev, symbol: chartSymbol }));
            setShowSuggestions(false);
            setQuoteError(null);
            toast.success(`Loaded ${chartSymbol} from chart`);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!vpsAddress) {
            toast.error('VPS not configured');
            return;
        }
        if (!isSymbolValid()) {
            toast.error("Please select a valid symbol from the dropdown.");
            return;
        }
        setSubmitting(true);
        try {
            await placeOrder(formData);
            toast.success("✅ Order placed successfully!");
            // Reset symbol/volume after success but keep settings
            setFormData((prev) => ({
                ...prev,
                symbol: "",
                sl: undefined,
                tp: undefined,
            }));
            setQuote(null);
        } catch (error) {
            if (error instanceof Error) {
                toast.error(error.message || "Something went wrong");
            } else {
                toast.error("Failed to place order: Unknown error");
            }
        } finally {
            setSubmitting(false);
        }
    };

    const getCurrentPrice = () => {
        if (!quote) return null;
        return formData.order_type === "buy" ? quote.ask : quote.bid;
    };

    const getSpread = () => {
        if (!quote) return null;
        return quote.ask - quote.bid;
    };

    // ─── Computed spread as pips ─────────────────────────────
    const spreadPips = useMemo(() => {
        if (!quote) return null;
        const spread = quote.ask - quote.bid;
        // Heuristic: 1 pip = 0.0001 for 5-decimal quotes, 0.01 for 3-decimal (JPY) / gold
        const pipSize = quote.ask > 1000 ? 0.01 : quote.ask > 100 ? 0.01 : 0.0001;
        return spread / pipSize;
    }, [quote]);

    // ─── EA Not Configured ───────────────────────────────────
    if (!vpsAddress) {
        return (
            <div className="flex items-center justify-center min-h-[60vh] p-6">
                <div className="bg-slate-100 dark:bg-slate-800/60 backdrop-blur-sm rounded-2xl border border-slate-200 dark:border-slate-700/50 p-8 max-w-md text-center">
                    <AlertTriangle size={40} className="text-yellow-400 mx-auto mb-3" />
                    <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-2">EA Not Configured</h2>
                    <p className="text-slate-600 dark:text-slate-400 text-sm">
                        Please contact the administrator to set up your VPS and EA configuration.
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 p-4 md:p-6">
            <div className="max-w-4xl mx-auto space-y-6">

                {/* ─── HEADER ─────────────────────────────────────── */}
                <div className="flex items-center gap-3">
                    <div className="p-3 bg-gradient-to-br from-red-600 to-rose-700 rounded-xl shadow-lg shadow-red-600/20">
                        <Send className="text-slate-900 dark:text-white" size={22} />
                    </div>
                    <div>
                        <h1 className="text-xl md:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                            Place Trade Order
                        </h1>
                        <p className="text-slate-600 dark:text-slate-500 text-[11px] mt-0.5 font-medium">
                            Execute your strategy · Live quotes · Risk managed
                        </p>
                    </div>
                </div>

                {/* ─── CHART SYMBOL STRIP ─────────────────────────── */}
                <div className={`rounded-2xl border p-4 flex items-center gap-3 backdrop-blur transition-all ${
                    chartSymbol
                        ? 'bg-gradient-to-r from-emerald-900/20 to-slate-900/60 border-emerald-500/40'
                        : 'bg-gradient-to-r from-slate-800/60 to-slate-900/60 border-slate-200 dark:border-slate-700/50'
                }`}>
                    <div className={`p-2 rounded-xl flex-shrink-0 border ${
                        chartSymbol
                            ? 'bg-emerald-500/20 border-emerald-500/40'
                            : 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/40'
                    }`}>
                        <Monitor size={16} className={chartSymbol ? 'text-emerald-400' : 'text-slate-600 dark:text-slate-500'} />
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className={`text-[10px] uppercase tracking-wider font-bold ${
                                chartSymbol ? 'text-emerald-300' : 'text-slate-600 dark:text-slate-400'
                            }`}>
                                Current Chart Symbol
                            </span>
                            {symbolSource === 'ea' && (
                                <span className="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded-full border border-emerald-500/40 font-bold uppercase tracking-wider">
                                    ● Live from EA
                                </span>
                            )}
                            {symbolSource === 'orders' && (
                                <span className="text-[9px] bg-amber-500/20 text-amber-300 px-1.5 py-0.5 rounded-full border border-amber-500/40 font-bold uppercase tracking-wider">
                                    ◐ From open orders
                                </span>
                            )}
                        </div>
                        {detectingSymbol ? (
                            <div className="flex items-center gap-2 mt-1">
                                <div className="w-3 h-3 border-2 border-slate-500/40 border-t-slate-300 rounded-full animate-spin" />
                                <span className="text-xs text-slate-600 dark:text-slate-500">Detecting...</span>
                            </div>
                        ) : chartSymbol ? (
                            <div className="flex items-center gap-2 mt-0.5">
                                <span className="text-lg font-bold text-slate-900 dark:text-white font-mono">
                                    {chartSymbol}
                                </span>
                                {formData.symbol === chartSymbol && (
                                    <span className="flex items-center gap-1 text-[10px] text-emerald-400 font-semibold">
                                        <CheckCircle2 size={11} />
                                        Matched
                                    </span>
                                )}
                            </div>
                        ) : (
                            <div className="text-xs text-slate-600 dark:text-slate-500 mt-0.5">
                                No EA symbol detected — pick one below
                            </div>
                        )}
                    </div>
                    {chartSymbol && (
                        <button
                            type="button"
                            onClick={handleUseChartSymbol}
                            disabled={formData.symbol === chartSymbol}
                            className={`flex-shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
                                formData.symbol === chartSymbol
                                    ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-600 dark:text-slate-500 cursor-not-allowed border border-slate-200 dark:border-slate-700/40'
                                    : 'bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white shadow-lg shadow-emerald-600/30 hover:scale-105 active:scale-95'
                            }`}
                        >
                            <Zap size={12} />
                            {formData.symbol === chartSymbol ? 'In use' : 'Use this'}
                        </button>
                    )}
                </div>

                <form onSubmit={handleSubmit} className="space-y-5">

                    {/* ─── SYMBOL & VOLUME CARD ──────────────────────── */}
                    <div className="relative rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-gradient-to-br from-slate-900 via-slate-900/90 to-slate-950 shadow-xl shadow-black/30 p-5 overflow-hidden">
                        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-cyan-400/40 to-transparent" />
                        <div className="flex items-center gap-2.5 mb-4">
                            <div className="p-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/30">
                                <BarChart3 size={13} className="text-cyan-300" strokeWidth={2.5} />
                            </div>
                            <h3 className="text-[10px] font-extrabold text-slate-600 dark:text-slate-400 uppercase tracking-[0.18em]">
                                Order Details
                            </h3>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {/* Symbol Input */}
                            <div className="space-y-2 relative">
                                <label className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                                    <span>Trading Symbol</span>
                                    <div className="flex items-center gap-2">
                                        {chartSymbol && formData.symbol !== chartSymbol && (
                                            <button
                                                type="button"
                                                onClick={handleUseChartSymbol}
                                                className="text-[10px] text-emerald-400 hover:text-emerald-300 font-bold normal-case tracking-normal flex items-center gap-1 transition"
                                                title={`Use ${chartSymbol}`}
                                            >
                                                <Monitor size={10} />
                                                Use {chartSymbol}
                                            </button>
                                        )}
                                        {loadingSymbols && (
                                            <span className="text-[10px] text-red-400 animate-pulse normal-case">
                                                Loading...
                                            </span>
                                        )}
                                    </div>
                                </label>
                                <div className="relative">
                                    <input
                                        type="text"
                                        name="symbol"
                                        placeholder="e.g. XAUUSD"
                                        value={formData.symbol}
                                        onChange={handleChange}
                                        onFocus={() => setShowSuggestions(true)}
                                        onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                                        required
                                        minLength={2}
                                        className={`w-full px-4 py-3 rounded-xl border bg-white dark:bg-slate-950/70 text-slate-900 dark:text-white placeholder-slate-500 font-mono uppercase text-base font-bold tabular-nums transition-all pr-10 ${
                                            formData.symbol && !isSymbolValid() && formData.symbol.length >= 2
                                                ? 'border-rose-500/60 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/30'
                                                : formData.symbol && chartSymbol && formData.symbol.toUpperCase() === chartSymbol.toUpperCase()
                                                    ? 'border-emerald-500/50 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30'
                                                    : 'border-slate-600/60 focus:border-red-500 focus:ring-2 focus:ring-red-500/30'
                                        }`}
                                    />
                                    {formData.symbol && (
                                        <button
                                            type="button"
                                            onClick={() => setFormData((prev) => ({ ...prev, symbol: "" }))}
                                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 dark:text-slate-500 hover:text-slate-900 dark:hover:text-white transition"
                                        >
                                            <X className="w-4 h-4" />
                                        </button>
                                    )}
                                    {showSuggestions && filteredSymbols.length > 0 && (
                                        <div className="absolute z-50 w-full mt-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/60 rounded-xl shadow-2xl max-h-56 overflow-y-auto">
                                            {/* Highlight chart symbol at the top if it's in the list */}
                                            {chartSymbol && filteredSymbols.includes(chartSymbol) && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleSymbolSelect(chartSymbol)}
                                                    className="w-full text-left px-4 py-2.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-white text-sm font-mono transition-colors flex items-center gap-2 border-b border-emerald-500/30"
                                                >
                                                    <Monitor className="w-3 h-3 text-emerald-400 flex-shrink-0" />
                                                    <span className="flex-1 font-bold">{chartSymbol}</span>
                                                    <span className="text-[9px] bg-emerald-500/30 text-emerald-200 px-1.5 py-0.5 rounded-full border border-emerald-500/40 font-bold uppercase tracking-wider">
                                                        Chart
                                                    </span>
                                                </button>
                                            )}
                                            {filteredSymbols.map((s) => (
                                                <button
                                                    key={s}
                                                    type="button"
                                                    onClick={() => handleSymbolSelect(s)}
                                                    className="w-full text-left px-4 py-2.5 hover:bg-red-600/20 text-white text-sm font-mono transition-colors flex items-center gap-2 border-b border-slate-200 dark:border-slate-700/30 last:border-0"
                                                >
                                                    <Search className="w-3 h-3 text-red-400 flex-shrink-0" />
                                                    <span className="flex-1">{s}</span>
                                                    {chartSymbol && s === chartSymbol && (
                                                        <span className="text-[9px] text-emerald-400 font-bold">
                                                            current
                                                        </span>
                                                    )}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                {formData.symbol && !isSymbolValid() && formData.symbol.length >= 2 && (
                                    <p className="text-xs text-rose-400 flex items-center gap-1">
                                        <Info className="w-3 h-3" />
                                        Symbol not recognized. Select from dropdown.
                                    </p>
                                )}
                                {filteredSymbols.length === 0 && formData.symbol.length > 0 && !loadingSymbols && (
                                    <p className="text-xs text-amber-400">
                                        No matching symbols found.
                                    </p>
                                )}
                            </div>

                            {/* Volume Input */}
                            <div className="space-y-2">
                                <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                                    Trade Volume (Lots)
                                </label>
                                <input
                                    type="number"
                                    name="volume"
                                    placeholder="e.g. 0.1"
                                    value={formData.volume}
                                    onChange={handleChange}
                                    step="0.01"
                                    min={0.01}
                                    required
                                    className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-950/70 text-slate-900 dark:text-white placeholder-slate-500 text-base font-bold focus:outline-none focus:border-cyan-500/60 focus:ring-2 focus:ring-cyan-500/20 transition-all font-mono tabular-nums"
                                />
                            </div>
                        </div>
                    </div>

                    {/* ─── LIVE PRICE CARD ───────────────────────────── */}
                    {formData.symbol.length >= 2 && (
                        <div className="relative rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-950/20 via-slate-900/90 to-slate-950 shadow-xl shadow-emerald-500/10 p-5 overflow-hidden">
                            <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-emerald-400/60 to-transparent" />
                            <div className="flex items-center justify-between mb-4">
                                <div className="flex items-center gap-2.5">
                                    <div className="p-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30">
                                        <Activity size={13} className="text-emerald-300" strokeWidth={2.5} />
                                    </div>
                                    <h3 className="text-[10px] font-extrabold text-slate-600 dark:text-slate-400 uppercase tracking-[0.18em]">
                                        Live Market Price
                                    </h3>
                                </div>
                                {loadingQuote && (
                                    <div className="w-4 h-4 border-2 border-emerald-400/30 border-t-emerald-400 rounded-full animate-spin" />
                                )}
                                {quote && !loadingQuote && (
                                    <span className="flex items-center gap-1.5 text-[10px] text-emerald-400">
                                        <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                                        LIVE
                                    </span>
                                )}
                            </div>

                            {quote && !loadingQuote && (
                                <>
                                    <div className="grid grid-cols-3 gap-2.5">
                                        {/* BID */}
                                        <div className="relative rounded-xl p-3 border border-rose-500/30 bg-rose-950/20 overflow-hidden">
                                            <div className="text-[8px] text-rose-300 uppercase tracking-[0.2em] mb-1 font-extrabold">BID</div>
                                            <div className="text-lg md:text-xl font-extrabold text-rose-400 font-mono tabular-nums leading-none">
                                                {quote.bid.toFixed(5)}
                                            </div>
                                        </div>
                                        {/* SPREAD */}
                                        <div className="relative rounded-xl p-3 border border-amber-500/30 bg-amber-950/20 overflow-hidden">
                                            <div className="text-[8px] text-amber-300 uppercase tracking-[0.2em] mb-1 font-extrabold">SPREAD</div>
                                            <div className="text-lg md:text-xl font-extrabold text-amber-400 font-mono tabular-nums leading-none">
                                                {getSpread()?.toFixed(5)}
                                            </div>
                                            {spreadPips !== null && (
                                                <div className="text-[9px] text-amber-500/70 mt-1 font-mono">
                                                    {spreadPips.toFixed(1)} pips
                                                </div>
                                            )}
                                        </div>
                                        {/* ASK */}
                                        <div className="relative rounded-xl p-3 border border-emerald-500/30 bg-emerald-950/20 overflow-hidden">
                                            <div className="text-[8px] text-emerald-300 uppercase tracking-[0.2em] mb-1 font-extrabold">ASK</div>
                                            <div className="text-lg md:text-xl font-extrabold text-emerald-400 font-mono tabular-nums leading-none">
                                                {quote.ask.toFixed(5)}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Execution info */}
                                    <div className="mt-3 bg-white/50 dark:bg-slate-900/50 rounded-lg p-3 border border-slate-200 dark:border-slate-700/40">
                                        <div className="flex items-center justify-between text-xs">
                                            <span className="text-slate-600 dark:text-slate-400">
                                                <Zap size={11} className="inline mr-1 text-yellow-400" />
                                                Execution Price
                                            </span>
                                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                                                {getCurrentPrice()?.toFixed(5)}
                                            </span>
                                        </div>
                                        <div className="text-[10px] text-slate-600 dark:text-slate-500 mt-1">
                                            {formData.order_type === "buy"
                                                ? "Buy orders fill at the ASK price"
                                                : "Sell orders fill at the BID price"}
                                        </div>
                                    </div>
                                </>
                            )}

                            {quoteError && (
                                <div className="text-center py-3">
                                    <p className="text-rose-400 text-sm">{quoteError}</p>
                                    {quoteError.includes("not recognized") ? (
                                        <p className="text-xs text-slate-600 dark:text-slate-500 mt-1">
                                            Please select a symbol from the dropdown.
                                        </p>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={fetchQuote}
                                            className="mt-2 text-xs text-red-400 hover:text-red-300 underline transition-colors inline-flex items-center gap-1.5"
                                        >
                                            <RefreshCw size={11} />
                                            Retry Quote
                                        </button>
                                    )}
                                </div>
                            )}

                            {loadingQuote && (
                                <div className="text-center py-3">
                                    <p className="text-slate-600 dark:text-slate-400 text-sm animate-pulse">Loading price data...</p>
                                </div>
                            )}
                        </div>
                    )}

                    {/* ─── DIRECTION & SLIPPAGE CARD ─────────────────── */}
                    <div className="relative rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-gradient-to-br from-slate-900 via-slate-900/90 to-slate-950 shadow-xl shadow-black/30 p-5 overflow-hidden">
                        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-rose-400/40 to-transparent" />
                        <div className="flex items-center gap-2.5 mb-4">
                            <div className="p-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30">
                                <TrendingUp size={13} className="text-rose-300" strokeWidth={2.5} />
                            </div>
                            <h3 className="text-[10px] font-extrabold text-slate-600 dark:text-slate-400 uppercase tracking-[0.18em]">
                                Direction & Execution
                            </h3>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {/* Order Type - Toggle Buttons */}
                            <div className="space-y-2">
                                <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                                    Order Direction
                                </label>
                                <div className="grid grid-cols-2 gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setFormData((prev) => ({ ...prev, order_type: "buy" }))}
                                        className={`flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl font-extrabold text-xs uppercase tracking-widest transition-all ${
                                            formData.order_type === "buy"
                                                ? 'bg-gradient-to-r from-emerald-500 to-green-600 text-white shadow-lg shadow-emerald-600/40 ring-2 ring-emerald-400/30'
                                                : 'bg-white/60 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/50'
                                        }`}
                                    >
                                        <TrendingUp size={16} />
                                        BUY
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setFormData((prev) => ({ ...prev, order_type: "sell" }))}
                                        className={`flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl font-extrabold text-xs uppercase tracking-widest transition-all ${
                                            formData.order_type === "sell"
                                                ? 'bg-gradient-to-r from-rose-500 to-red-600 text-white shadow-lg shadow-rose-600/40 ring-2 ring-rose-400/30'
                                                : 'bg-white/60 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/50'
                                        }`}
                                    >
                                        <TrendingDown size={16} />
                                        SELL
                                    </button>
                                </div>
                            </div>

                            {/* Slippage */}
                            <div className="space-y-2">
                                <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                                    <Percent size={11} />
                                    Slippage Tolerance (Pips)
                                </label>
                                <input
                                    type="number"
                                    name="deviation"
                                    placeholder="e.g. 5"
                                    value={formData.deviation}
                                    onChange={handleChange}
                                    min={0}
                                    step={1}
                                    className="w-full px-4 py-3 rounded-xl border border-slate-600/60 bg-white/60 dark:bg-slate-900/60 text-slate-900 dark:text-white placeholder-slate-500 text-sm focus:outline-none focus:border-red-500 focus:ring-2 focus:ring-red-500/30 transition-all font-mono"
                                />
                            </div>
                        </div>
                    </div>

                    {/* ─── RISK MANAGEMENT CARD ──────────────────────── */}
                    <div className="relative rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-gradient-to-br from-slate-900 via-slate-900/90 to-slate-950 shadow-xl shadow-black/30 p-5 overflow-hidden">
                        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-amber-400/40 to-transparent" />
                        <div className="flex items-center gap-2.5 mb-4">
                            <div className="p-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30">
                                <Shield size={13} className="text-amber-300" strokeWidth={2.5} />
                            </div>
                            <h3 className="text-[10px] font-extrabold text-slate-600 dark:text-slate-400 uppercase tracking-[0.18em]">
                                Risk Management
                            </h3>
                            <span className="text-[9px] text-slate-600 uppercase tracking-wider font-bold">
                                Optional
                            </span>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {/* Stop Loss */}
                            <div className="space-y-2">
                                <label className="flex items-center gap-1.5 text-xs font-semibold text-rose-400 uppercase tracking-wider">
                                    <AlertTriangle size={12} />
                                    Stop Loss
                                </label>
                                <input
                                    type="number"
                                    name="sl"
                                    placeholder="Optional"
                                    value={formData.sl ?? ""}
                                    onChange={handleChange}
                                    step="0.0001"
                                    min={0}
                                    className="w-full px-4 py-3 rounded-xl border border-rose-700/40 bg-white dark:bg-slate-950/70 text-slate-900 dark:text-white placeholder-slate-500 text-base font-bold focus:outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20 transition-all font-mono tabular-nums"
                                />
                                <p className="text-[10px] text-slate-600 dark:text-slate-500">
                                    Close position if price moves against you
                                </p>
                            </div>

                            {/* Take Profit */}
                            <div className="space-y-2">
                                <label className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400 uppercase tracking-wider">
                                    <Target size={12} />
                                    Take Profit
                                </label>
                                <input
                                    type="number"
                                    name="tp"
                                    placeholder="Optional"
                                    value={formData.tp ?? ""}
                                    onChange={handleChange}
                                    step="0.0001"
                                    min={0}
                                    className="w-full px-4 py-3 rounded-xl border border-emerald-700/40 bg-white dark:bg-slate-950/70 text-slate-900 dark:text-white placeholder-slate-500 text-base font-bold focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 transition-all font-mono tabular-nums"
                                />
                                <p className="text-[10px] text-slate-600 dark:text-slate-500">
                                    Auto-close position when profit target is hit
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* ─── COMMENT CARD ──────────────────────────────── */}
                    <div className="bg-gradient-to-br from-slate-800/60 to-slate-900/60 backdrop-blur rounded-2xl border border-slate-200 dark:border-slate-700/50 p-5">
                        <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-2 block">
                            Order Comment
                        </label>
                        <input
                            type="text"
                            name="comment"
                            placeholder="Add a note for this trade..."
                            value={formData.comment ?? ""}
                            onChange={handleChange}
                            maxLength={100}
                            className="w-full px-4 py-3 rounded-xl border border-slate-600/60 bg-white/60 dark:bg-slate-900/60 text-slate-900 dark:text-white placeholder-slate-500 text-sm focus:outline-none focus:border-red-500 focus:ring-2 focus:ring-red-500/30 transition-all"
                        />
                        <p className="text-[10px] text-slate-600 dark:text-slate-500 mt-1">
                            {(formData.comment?.length || 0)}/100 characters
                        </p>
                    </div>

                    {/* ─── ORDER SUMMARY CARD ────────────────────────── */}
                    <div className="relative rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-gradient-to-br from-slate-900 via-slate-900/90 to-slate-950 shadow-xl shadow-black/30 p-5 overflow-hidden">
                        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-blue-400/40 to-transparent" />
                        <div className="flex items-center gap-2.5 mb-4">
                            <div className="p-1.5 rounded-lg bg-blue-500/15 border border-blue-500/30">
                                <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse block" />
                            </div>
                            <h3 className="text-[10px] font-extrabold text-slate-600 dark:text-slate-400 uppercase tracking-[0.18em]">
                                Order Summary
                            </h3>
                        </div>

                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                            <div className="bg-white/60 dark:bg-slate-900/60 rounded-lg p-3 border border-slate-200 dark:border-slate-700/40">
                                <div className="text-[10px] text-slate-600 dark:text-slate-500 uppercase tracking-wider mb-1">Symbol</div>
                                <div className="text-sm font-extrabold text-slate-900 dark:text-white font-mono tabular-nums truncate">
                                    {formData.symbol || "—"}
                                </div>
                            </div>
                            <div className="bg-white/60 dark:bg-slate-900/60 rounded-lg p-3 border border-slate-200 dark:border-slate-700/40">
                                <div className="text-[10px] text-slate-600 dark:text-slate-500 uppercase tracking-wider mb-1">Volume</div>
                                <div className="text-sm font-extrabold text-slate-900 dark:text-white font-mono tabular-nums">
                                    {formData.volume || "—"}
                                </div>
                            </div>
                            <div className="bg-white/60 dark:bg-slate-900/60 rounded-lg p-3 border border-slate-200 dark:border-slate-700/40">
                                <div className="text-[10px] text-slate-600 dark:text-slate-500 uppercase tracking-wider mb-1">Direction</div>
                                <div className={`text-sm font-extrabold flex items-center gap-1 tabular-nums ${
                                    formData.order_type === "buy" ? "text-emerald-400" : "text-rose-400"
                                }`}>
                                    {formData.order_type === "buy" ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                                    {formData.order_type.toUpperCase()}
                                </div>
                            </div>
                            <div className="bg-white/60 dark:bg-slate-900/60 rounded-lg p-3 border border-slate-200 dark:border-slate-700/40">
                                <div className="text-[10px] text-slate-600 dark:text-slate-500 uppercase tracking-wider mb-1">Est. Price</div>
                                <div className="text-sm font-extrabold text-amber-400 font-mono tabular-nums">
                                    {getCurrentPrice()?.toFixed(5) || "—"}
                                </div>
                            </div>
                        </div>

                        {(formData.sl || formData.tp) && (
                            <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700/40 flex flex-wrap gap-4 text-xs">
                                {formData.sl && (
                                    <div className="flex items-center gap-1.5">
                                        <AlertTriangle size={11} className="text-rose-400" />
                                        <span className="text-slate-600 dark:text-slate-400">SL:</span>
                                        <span className="text-rose-400 font-mono font-bold">{formData.sl}</span>
                                    </div>
                                )}
                                {formData.tp && (
                                    <div className="flex items-center gap-1.5">
                                        <Target size={11} className="text-emerald-400" />
                                        <span className="text-slate-600 dark:text-slate-400">TP:</span>
                                        <span className="text-emerald-400 font-mono font-bold">{formData.tp}</span>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* ─── SUBMIT BUTTON ─────────────────────────────── */}
                    <div>
                        <button
                            type="submit"
                            disabled={!isSymbolValid() || submitting}
                            className={`w-full font-extrabold py-4 px-6 rounded-2xl transition-all duration-300 transform shadow-xl flex items-center justify-center gap-2.5 uppercase tracking-widest text-sm ${
                                isSymbolValid() && !submitting
                                    ? formData.order_type === 'buy'
                                        ? 'bg-gradient-to-r from-emerald-600 via-green-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white shadow-emerald-600/30 hover:scale-[1.01] active:scale-[0.99]'
                                        : 'bg-gradient-to-r from-rose-600 via-red-600 to-rose-700 hover:from-rose-500 hover:to-rose-600 text-white shadow-rose-600/30 hover:scale-[1.01] active:scale-[0.99]'
                                    : 'bg-slate-100 dark:bg-slate-800/60 text-slate-600 dark:text-slate-500 cursor-not-allowed border border-slate-200 dark:border-slate-700/40'
                            }`}
                        >
                            {submitting ? (
                                <>
                                    <div className="w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                                    Placing Order...
                                </>
                            ) : (
                                <>
                                    {formData.order_type === "buy" ? <TrendingUp size={20} /> : <TrendingDown size={20} />}
                                    Execute {formData.order_type === "buy" ? "BUY" : "SELL"} Order
                                    <ChevronRight size={18} />
                                </>
                            )}
                        </button>
                        {!isSymbolValid() && formData.symbol.length >= 2 && (
                            <p className="text-xs text-rose-400 text-center mt-2">
                                Please select a valid symbol from the dropdown.
                            </p>
                        )}
                        {isSymbolValid() && !submitting && (
                            <p className="text-[10px] text-slate-600 dark:text-slate-500 text-center mt-2">
                                <Zap size={10} className="inline mr-1 text-yellow-400" />
                                Order will be sent to your EA instantly
                            </p>
                        )}
                    </div>
                </form>
            </div>
        </div>
    );
};

export default OrderRequestForm;
