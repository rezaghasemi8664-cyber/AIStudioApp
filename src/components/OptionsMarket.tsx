import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { get, getCached, invalidateCachedGet, put } from '../services/apiClient';
import { getSocket } from '../services/socketService';
import OptionsPortfolio from './OptionsPortfolio';
import { scalpingService } from '../services/scalpingService';

type OptionContract = Record<string, unknown>;

const BASE_SYMBOL_KEYS = ['base_l18', 'baseL18', 'baseSymbol', 'BaseSymbol', 'underlyingSymbol', 'UnderlyingSymbol', 'symbolBase', 'نماد پایه'];
const EXPIRY_KEYS = ['date_end', 'dateEnd', 'expiryDate', 'ExpiryDate', 'maturityDate', 'MaturityDate', 'endDate', 'EndDate', 'سررسید'];

function getValue(record: OptionContract, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== '') return String(value);
  }
  return '—';
}

function parseNumeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(/[,٬\s]/g, '').trim();
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatPrice(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value.toLocaleString('fa-IR', { maximumFractionDigits: 4 });
}

function formatPersianDigits(value: unknown): string {
  return String(value ?? '').replace(/[0-9]/g, (digit) => String.fromCharCode(0x06F0 + Number(digit)));
}

function tehranTodayIso(): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function getNumeric(record: OptionContract, keys: string[]): number | null {
  for (const key of keys) {
    const parsed = parseNumeric(record[key]);
    if (parsed !== null && parsed >= 0) return parsed;
  }
  return null;
}

function getPositiveNumeric(record: OptionContract, keys: string[]): number | null {
  for (const key of keys) {
    const parsed = parseNumeric(record[key]);
    if (parsed !== null && parsed > 0) return parsed;
  }
  return null;
}

function getKind(record: OptionContract): 'call' | 'put' | null {
  const raw = getValue(record, ['optionKind', 'OptionKind', 'type', 'Type', 'optionType', 'OptionType', 'callPut', 'CallPut', 'نوع']).trim().toLowerCase();
  if (raw === 'call' || raw === 'c' || raw.includes('اختیار خرید') || raw === 'خرید') return 'call';
  if (raw === 'put' || raw === 'p' || raw.includes('اختیار فروش') || raw === 'فروش') return 'put';
  return null;
}

function jalaliToGregorianDate(year: number, month: number, day: number): Date | null {
  if (year < 1300 || year > 1500 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  let jy = year + 1595;
  let days = -355668 + 365 * jy + Math.floor(jy / 33) * 8 + Math.floor(((jy % 33) + 3) / 4) + day + (month < 7 ? (month - 1) * 31 : (month - 7) * 30 + 186);
  let gy = 400 * Math.floor(days / 146097);
  days %= 146097;
  if (days > 36524) {
    gy += 100 * Math.floor(--days / 36524);
    days %= 36524;
    if (days >= 365) days += 1;
  }
  gy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    gy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  let gd = days + 1;
  const monthDays = [0, 31, ((gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 1;
  while (gm <= 12 && gd > monthDays[gm]) { gd -= monthDays[gm]; gm += 1; }
  return gm <= 12 ? new Date(Date.UTC(gy, gm - 1, gd)) : null;
}

function getExpiryDays(value: string): number | null {
  const digits = value.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
  const match = digits.match(/(13\d{2}|14\d{2}|20\d{2})[\/-]?(\d{1,2})[\/-]?(\d{1,2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const expiry = year < 1600 ? jalaliToGregorianDate(year, month, day) : new Date(Date.UTC(year, month - 1, day));
  if (!expiry || Number.isNaN(expiry.getTime())) return null;
  return Math.ceil((expiry.getTime() - Date.now()) / 86400000);
}

type RankRejectionReason = 'spot' | 'strike' | 'ask' | 'bid' | 'crossed' | 'kind' | 'expiry' | 'spread';

function getRankRejectionReason(contract: OptionContract): RankRejectionReason | null {
  const spot = getNumeric(contract, ['underlyingLastPrice']);
  const strike = getNumeric(contract, ['strikePrice', 'price_strike', 'priceStrike', 'strike']);
  const ask = getPositiveNumeric(contract, ['bestAskPrice', 'po1', 'pMeOf', 'askPrice', 'sellPrice']);
  const bid = getPositiveNumeric(contract, ['bestBidPrice', 'pd1', 'pMeDem', 'bidPrice', 'buyPrice']);
  const kind = getKind(contract);
  const days = getExpiryDays(getValue(contract, EXPIRY_KEYS));

  if (spot === null || spot <= 0) return 'spot';
  if (strike === null || strike <= 0) return 'strike';
  if (ask === null) return 'ask';
  if (bid === null) return 'bid';
  if (ask < bid) return 'crossed';
  if (!kind) return 'kind';
  if (days === null || days < 7) return 'expiry';

  const spreadPercent = ((ask - bid) / ((ask + bid) / 2)) * 100;
  if (!Number.isFinite(spreadPercent) || spreadPercent > 20) return 'spread';
  return null;
}

function normalCdf(x: number): number {
  const a1=0.319381530,a2=-0.356563782,a3=1.781477937,a4=-1.821255978,a5=1.330274429;
  const sign=x<0?-1:1,z=Math.abs(x),t=1/(1+0.2316419*z);
  const density=0.3989422804014327*Math.exp(-z*z/2);
  const tail=density*t*(a1+t*(a2+t*(a3+t*(a4+t*a5))));
  return sign===1?1-tail:tail;
}
function blackScholes(spot:number,strike:number,years:number,vol:number,kind:'call'|'put'):number {
  if(spot<=0||strike<=0||years<=0||vol<=0)return Math.max(0,kind==='call'?spot-strike:strike-spot);
  const root=Math.sqrt(years),d1=(Math.log(spot/strike)+(vol*vol/2)*years)/(vol*root),d2=d1-vol*root;
  return kind==='call'?spot*normalCdf(d1)-strike*normalCdf(d2):strike*normalCdf(-d2)-spot*normalCdf(-d1);
}
function calculateModelExitPrice(spot:number,strike:number,days:number,kind:'call'|'put',bid:number,ask:number):number|null {
  const years=days/365,mid=(bid+ask)/2;
  if(!(spot>0&&strike>0&&years>0&&mid>0))return null;
  // Infer implied volatility from the observed midpoint; do not invent volatility if the premium is outside model bounds.
  let low=0.0001,high=5;
  const intrinsic=Math.max(0,kind==='call'?spot-strike:strike-spot);
  if(mid<intrinsic)return null;
  for(let i=0;i<64;i++){const vol=(low+high)/2,price=blackScholes(spot,strike,years,vol,kind);if(price>mid)high=vol;else low=vol;}
  const iv=(low+high)/2;
  if(!Number.isFinite(iv)||iv<0.0005||iv>4.99)return null;
  // One implied-volatility standard-deviation move in the favorable direction, revalued with the same model.
  const projectedSpot=spot*Math.exp((kind==='call'?1:-1)*iv*Math.sqrt(years));
  const projectedPremium=blackScholes(projectedSpot,strike,years,iv,kind);
  if(!Number.isFinite(projectedPremium)||projectedPremium<=ask)return null;
  return Math.round(projectedPremium*10000)/10000;
}

function rankOptionContract(contract: OptionContract) {
  const spot = getNumeric(contract, ['underlyingLastPrice']);
  const strike = getNumeric(contract, ['strikePrice', 'price_strike', 'priceStrike', 'strike']);
  const ask = getPositiveNumeric(contract, ['bestAskPrice', 'po1', 'pMeOf', 'askPrice', 'sellPrice']);
  const bid = getPositiveNumeric(contract, ['bestBidPrice', 'pd1', 'pMeDem', 'bidPrice', 'buyPrice']);
  const kind = getKind(contract);
  const expiryText = getValue(contract, EXPIRY_KEYS);
  const days = getExpiryDays(expiryText);
  // Do not present a last trade as an actionable entry quote.
  // Keep rejection diagnostics and eligibility gates in one shared validation path.
  if (getRankRejectionReason(contract) !== null) return null;
  // TypeScript cannot infer narrowing from the shared rejection helper.
  // Repeat explicit guards so nullable values are narrowed before scoring.
  if (
    spot === null || spot <= 0 ||
    strike === null || strike <= 0 ||
    ask === null ||
    bid === null || ask < bid ||
    kind === null ||
    days === null || days < 7
  ) return null;

  const entryPrice = ask;
  const modelExitPrice = calculateModelExitPrice(spot, strike, days, kind, bid, ask);
  const spreadPercent = ((ask - bid) / ((ask + bid) / 2)) * 100;

  const moneyness = Math.abs(spot - strike) / spot;
  const moneynessScore = Math.max(0, 1 - moneyness / 0.15);
  const timeScore = days < 7 ? 0.15 : days < 14 ? 0.45 + (days - 7) / 7 * 0.25 : days <= 60 ? 1 : days <= 120 ? 0.8 : 0.55;
  const volume = getNumeric(contract, ['tradedVolume', 'tvol', 'volume', 'qTotTran5J']) || 0;
  const oi = getNumeric(contract, ['openInterest', 'interest_open', 'interestOpen', 'OI']) || 0;
  const liquidityScore = (Math.min(1, Math.log10(volume + 1) / 4) * 0.5) + (Math.min(1, Math.log10(oi + 1) / 5) * 0.5);
  const spreadScore = Math.max(0, 1 - spreadPercent / 20);
  const premiumRatio = entryPrice / spot;
  const premiumScore = premiumRatio <= 0.01 ? 0.5 : premiumRatio <= 0.08 ? 1 : Math.max(0, 1 - (premiumRatio - 0.08) / 0.2);
  const score = Math.round(100 * (moneynessScore * 0.25 + timeScore * 0.20 + liquidityScore * 0.30 + spreadScore * 0.15 + premiumScore * 0.10));
  return {
    contract,
    score,
    days,
    entryPrice,
    priceSource: 'best-ask',
    exitPrice: bid,
    modelExitPrice,
    spreadPercent,
    reasons: [
      moneynessScore >= 0.7 ? 'نزدیکی مناسب قیمت اعمال به قیمت پایه' : 'فاصله نسبتاً زیاد از قیمت پایه',
      liquidityScore >= 0.5 ? 'نقدشوندگی نسبی بهتر بر اساس حجم و موقعیت باز' : 'نقدشوندگی نیازمند بررسی',
      days < 14 ? 'سررسید نزدیک؛ ریسک زمانی بیشتر' : days <= 60 ? 'بازه زمانی سررسید متعادل در مدل' : 'زمان باقی‌مانده طولانی‌تر',
      `فاصله عرضه و تقاضا ${spreadPercent.toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`
    ]
  };
}

let cachedOptionContracts: { contracts: OptionContract[]; updatedAt: number; analyzedAt: string | null; analysis: any } | null = null;

const tehranDateTime = (value?: string | Date | null) => {
  if (!value) return 'هنوز ثبت نشده';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'نامشخص';
  return new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium', timeStyle: 'short', hour12: false }).format(date);
};

const OptionsMarket: React.FC = () => {
  const [activeView, setActiveView] = useState<'market' | 'portfolio'>('market');
  const [contracts, setContracts] = useState<OptionContract[]>(() => cachedOptionContracts?.contracts ?? []);
  const [analysis, setAnalysis] = useState<any>(() => cachedOptionContracts?.analysis ?? null);
  const [loading, setLoading] = useState(() => !cachedOptionContracts);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(() => cachedOptionContracts ? new Date(cachedOptionContracts.updatedAt) : null);
  const [lastAnalyzedAt, setLastAnalyzedAt] = useState<string | null>(() => cachedOptionContracts?.analyzedAt ?? null);
  const [marketStatus, setMarketStatus] = useState<{ isOpen: boolean; available: boolean }>({ isOpen: false, available: false });
  const [selectedBaseSymbol, setSelectedBaseSymbol] = useState('');
  const [selectedExpiry, setSelectedExpiry] = useState('');
  const [scenarioUnderlyingPrice, setScenarioUnderlyingPrice] = useState('');
  const [scenarioFeeRatePercent, setScenarioFeeRatePercent] = useState('');
  const [selectedOptionSymbols, setSelectedOptionSymbols] = useState<Record<string, boolean>>({});
  const [optionPurchaseQuantities, setOptionPurchaseQuantities] = useState<Record<string, string>>({});
  const [optionTradeIntents, setOptionTradeIntents] = useState<Record<string, 'BUY' | 'WATCH'>>({});
  const [optionEntryPrices, setOptionEntryPrices] = useState<Record<string, string>>({});
  const [savingToPortfolio, setSavingToPortfolio] = useState(false);
  const [portfolioSaveError, setPortfolioSaveError] = useState<string | null>(null);
  const [portfolioSaveNotice, setPortfolioSaveNotice] = useState<string | null>(null);

  const loadContracts = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) invalidateCachedGet('/brs/options');
    if (!cachedOptionContracts) setLoading(true);
    setError(null);
    try {
      const result = await getCached<OptionContract[]>('/brs/options', 300_000);
      if (!result.success || !Array.isArray(result.data)) {
        throw new Error(result.message || 'دریافت اطلاعات بازار آپشن ناموفق بود.');
      }
      const updatedAt = new Date((result as any).updatedAt || (result as any).fetchedAt || Date.now());
      const analyzedAt = typeof (result as any).analyzedAt === 'string' ? (result as any).analyzedAt : null;
      const serverAnalysis = (result as any).analysis || null;
      cachedOptionContracts = { contracts: result.data, updatedAt: updatedAt.getTime(), analyzedAt, analysis: serverAnalysis };
      setAnalysis(serverAnalysis);
      setContracts(result.data);
      setLastUpdated(updatedAt);
      setLastAnalyzedAt(analyzedAt);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات بازار آپشن.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // One initial read loads the latest persisted snapshot. Subsequent market
    // updates arrive with the complete committed snapshot over Socket.IO.
    void loadContracts(true);
    void scalpingService.getScalpingStatus().then(status => setMarketStatus(status.marketStatus));
    const socket = getSocket();
    let hasConnectedOnce = !!socket?.connected;

    const applySnapshot = (payload?: {
      contracts?: OptionContract[];
      updatedAt?: string | Date;
      fetchedAt?: string | Date;
      analyzedAt?: string | Date;
    }) => {
      if (!payload || !Array.isArray(payload.contracts)) return;
      const updatedAt = new Date(payload.updatedAt || payload.fetchedAt || Date.now());
      const analyzedAt = payload.analyzedAt ? new Date(payload.analyzedAt).toISOString() : null;
      const serverAnalysis = (payload as any).analysis || null;
      cachedOptionContracts = { contracts: payload.contracts, updatedAt: updatedAt.getTime(), analyzedAt, analysis: serverAnalysis };
      setAnalysis(serverAnalysis);
      setContracts(payload.contracts);
      setLastUpdated(updatedAt);
      setLastAnalyzedAt(analyzedAt);
      void scalpingService.getScalpingStatus().then(status => setMarketStatus(status.marketStatus));
      setError(null);
      setLoading(false);
    };

    const refreshAfterReconnect = () => {
      // Ignore the first connect because the initial read above already loads
      // the current snapshot. Re-sync only after a later reconnect gap.
      if (hasConnectedOnce) {
        void loadContracts(true);
      } else {
        hasConnectedOnce = true;
      }
    };

    socket?.on('options-market:updated', applySnapshot);
    socket?.on('connect', refreshAfterReconnect);
    const marketStatusTimer = window.setInterval(() => {
      void scalpingService.getScalpingStatus().then(status => setMarketStatus(status.marketStatus));
    }, 60_000);

    return () => {
      socket?.off('options-market:updated', applySnapshot);
      socket?.off('connect', refreshAfterReconnect);
      window.clearInterval(marketStatusTimer);
    };
  }, [loadContracts]);

  const baseSymbols = useMemo(
    () => Array.from(new Set(contracts.map((contract) => getValue(contract, BASE_SYMBOL_KEYS)).filter((value) => value !== '—'))).sort((a, b) => a.localeCompare(b, 'fa')),
    [contracts]
  );
  const expiries = useMemo(
    () => Array.from(new Set(contracts.map((contract) => getValue(contract, EXPIRY_KEYS)).filter((value) => value !== '—'))).sort(),
    [contracts]
  );
  const filteredContracts = useMemo(
    () => contracts.filter((contract) => {
      const baseMatches = !selectedBaseSymbol || getValue(contract, BASE_SYMBOL_KEYS) === selectedBaseSymbol;
      const expiryMatches = !selectedExpiry || getValue(contract, EXPIRY_KEYS) === selectedExpiry;
      return baseMatches && expiryMatches;
    }),
    [contracts, selectedBaseSymbol, selectedExpiry]
  );

  // Ranking and eligibility are produced only by the backend decision engine.
  const rankedContracts: any[] = useMemo(() => {
    const bySymbol = new Map(filteredContracts.map(contract => [getValue(contract, ['l18','L18','symbol','Symbol','contractSymbol']), contract]));
    return (Array.isArray(analysis?.ranked) ? analysis.ranked : [])
      .filter((candidate: any) => !selectedBaseSymbol || candidate.baseSymbol === selectedBaseSymbol)
      .filter((candidate: any) => !selectedExpiry || getValue(bySymbol.get(candidate.symbol) || {}, EXPIRY_KEYS) === selectedExpiry)
      .map((candidate: any) => ({ contract: bySymbol.get(candidate.symbol), score: candidate.qualityScore, days: candidate.days, entryPrice: candidate.entryAsk, exitPrice: candidate.exitBid, modelExitPrice: candidate.targetExitPrice ?? candidate.targetOptionValue ?? null, modelStopPrice: candidate.stopLossOptionPrice ?? candidate.stopOptionValue ?? null, spreadPercent: candidate.spreadPercent, reasons: candidate.reasons || [], decision: candidate }))
      .filter((item: any) => !!item.contract);
  }, [analysis, filteredContracts, selectedBaseSymbol, selectedExpiry]);

  // Watch candidates are shown separately and are never treated as approved buys.
  const watchContracts: any[] = useMemo(() => {
    const bySymbol = new Map(filteredContracts.map(contract => [getValue(contract, ['l18','L18','symbol','Symbol','contractSymbol']), contract]));
    return (Array.isArray(analysis?.candidates) ? analysis.candidates : [])
      .filter((candidate: any) => candidate.status === 'watch')
      .filter((candidate: any) => !selectedBaseSymbol || candidate.baseSymbol === selectedBaseSymbol)
      .filter((candidate: any) => !selectedExpiry || getValue(bySymbol.get(candidate.symbol) || {}, EXPIRY_KEYS) === selectedExpiry)
      .map((candidate: any) => ({ contract: bySymbol.get(candidate.symbol), decision: candidate }))
      .filter((item: any) => !!item.contract).slice(0, 8);
  }, [analysis, filteredContracts, selectedBaseSymbol, selectedExpiry]);

  const saveSelectedOptionsToPortfolio = useCallback(async () => {
    setPortfolioSaveError(null);
    setPortfolioSaveNotice(null);
    setSavingToPortfolio(true);
    try {
      const selected = rankedContracts.filter((item) => {
        const symbol = getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase();
        return Boolean(symbol && selectedOptionSymbols[symbol]);
      });
      if (!selected.length) throw new Error('ابتدا حداقل یک نماد پیشنهادی را انتخاب کنید.');
      const additions = selected.map((item) => {
        const symbol = getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase();
        const quantity = parseNumeric(optionPurchaseQuantities[symbol] ?? '1');
        const tradeIntent = optionTradeIntents[symbol] ?? 'WATCH';
        const customEntryRaw = optionEntryPrices[symbol] ?? '';
        const customEntryPrice = customEntryRaw.trim() === '' ? null : parseNumeric(customEntryRaw);
        const effectiveEntryPrice = tradeIntent === 'BUY' && customEntryPrice !== null ? customEntryPrice : item.entryPrice;
        if (tradeIntent === 'BUY' && customEntryRaw.trim() !== '' && (customEntryPrice === null || customEntryPrice <= 0)) throw new Error(`قیمت ورود ${symbol} باید عددی معتبر و بزرگ‌تر از صفر باشد.`);
        const contractSize = getPositiveNumeric(item.contract, ['contractSize', 'size_contract', 'sizeContract', 'contract_size']);
        if (!symbol || quantity === null || !Number.isInteger(quantity) || quantity <= 0 || !contractSize) {
          throw new Error(`تعداد قرارداد باید عدد صحیح مثبت باشد و اندازه قرارداد ${symbol || 'نامشخص'} معتبر باشد.`);
        }
        return {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
          symbol,
          entryPrice: effectiveEntryPrice,
          targetExitPrice: item.modelExitPrice,
          stopLossPrice: item.modelStopPrice,
          exitAlertEnabled: false,
          exitAlertTriggered: false,
          entryDate: tehranTodayIso(),
          quantity,
          contractSize,
          currentPrice: null,
          priceSource: null,
          tradeIntent,
        };
      });
      const existingResponse = await get<{ value?: string } | null>('/user-preference/optionsPortfolio');
      if (!existingResponse.success) throw new Error(existingResponse.message || 'دریافت سبد آپشن ذخیره‌شده ناموفق بود.');
      let existingItems: unknown = [];
      try { existingItems = existingResponse.data?.value ? JSON.parse(existingResponse.data.value) : []; } catch { throw new Error('اطلاعات فعلی سبد آپشن قابل‌خواندن نیست؛ برای جلوگیری از حذف اطلاعات، ذخیره انجام نشد.'); }
      if (!Array.isArray(existingItems)) throw new Error('ساختار سبد آپشن نامعتبر است؛ اطلاعات قبلی حفظ شد.');
      const saveResponse = await put<{ value: string }>('/user-preference/optionsPortfolio', { value: JSON.stringify([...existingItems, ...additions]) });
      if (!saveResponse.success) throw new Error(saveResponse.message || 'ذخیره نمادهای انتخاب‌شده در سبد آپشن ناموفق بود.');
      setPortfolioSaveNotice(`${additions.length.toLocaleString('fa-IR')} قرارداد با تعداد واردشده و تاریخ امروز به سبد آپشن افزوده شد.`);
      setSelectedOptionSymbols({});
      setOptionPurchaseQuantities({});
      setOptionTradeIntents({});
      setOptionEntryPrices({});
      setActiveView('portfolio');
    } catch (err) {
      setPortfolioSaveError(err instanceof Error ? err.message : 'ذخیره در سبد آپشن ناموفق بود.');
    } finally {
      setSavingToPortfolio(false);
    }
  }, [rankedContracts, selectedOptionSymbols, optionPurchaseQuantities, optionTradeIntents, optionEntryPrices]);

  const rankDiagnostics = useMemo(() => {
    const counts: Record<RankRejectionReason, number> = {
      spot: 0,
      strike: 0,
      ask: 0,
      bid: 0,
      crossed: 0,
      kind: 0,
      expiry: 0,
      spread: 0,
    };
    let eligible = 0;
    for (const contract of filteredContracts) {
      const reason = getRankRejectionReason(contract);
      if (reason) counts[reason] += 1;
      else eligible += 1;
    }
    return { counts, eligible };
  }, [filteredContracts]);

  return (
    <section dir="rtl" className="space-y-5">
      <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-3 dark:border-gray-700" role="tablist" aria-label="بخش‌های بازار آپشن">
        <button type="button" role="tab" aria-selected={activeView === 'market'} onClick={() => setActiveView('market')} className={`rounded-lg px-4 py-2 text-sm font-semibold ${activeView === 'market' ? 'bg-cyan-600 text-white' : 'border border-gray-300 bg-white text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200'}`}>بازار آپشن</button>
        <button type="button" role="tab" aria-selected={activeView === 'portfolio'} onClick={() => setActiveView('portfolio')} className={`rounded-lg px-4 py-2 text-sm font-semibold ${activeView === 'portfolio' ? 'bg-cyan-600 text-white' : 'border border-gray-300 bg-white text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200'}`}>سبد آپشن</button>
      </div>
      {activeView === 'portfolio' ? <OptionsPortfolio contracts={contracts} analysis={analysis} /> : <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold">بازار آپشن</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
          <p className="text-sm text-gray-500 dark:text-gray-400">وضعیت بازار بورس (ساعت تهران)</p>
          <p className={`mt-2 text-lg font-bold ${marketStatus.available ? (marketStatus.isOpen ? 'text-emerald-600' : 'text-amber-600') : 'text-gray-500'}`}>{marketStatus.available ? (marketStatus.isOpen ? 'بازار باز است' : 'بازار بسته است') : 'وضعیت بازار نامشخص'}</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
          <p className="text-sm text-gray-500 dark:text-gray-400">آخرین ارزیابی و ذخیره موفق در دیتابیس (ساعت تهران)</p>
          <p className="mt-2 text-sm font-semibold tabular-nums">{tehranDateTime(lastAnalyzedAt)}</p>
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
        <div className="flex flex-wrap items-center justify-between gap-2"><strong>رژیم کلی بازار</strong><span className="font-bold">{analysis?.marketRegime?.regime === 'bullish' ? 'صعودی' : analysis?.marketRegime?.regime === 'bearish' ? 'نزولی' : analysis?.marketRegime?.regime === 'high-risk' ? 'پرریسک' : analysis?.marketRegime?.regime === 'neutral' ? 'خنثی' : 'نامشخص'}</span></div>
        <p className="mt-2 text-xs text-gray-500">فرصت‌های تأییدشده: {(analysis?.eligibleCount ?? 0).toLocaleString('fa-IR')} · نیازمند پایش: {(analysis?.watchCount ?? 0).toLocaleString('fa-IR')} · ردشده: {(analysis?.rejectedCount ?? 0).toLocaleString('fa-IR')}</p>
        <p className="mt-1 text-xs text-gray-500">{analysis?.probabilityNote || 'احتمال سود بدون بک‌تست معتبر ارائه نمی‌شود.'}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
          <p className="text-sm text-gray-500 dark:text-gray-400">تعداد قراردادهای دریافتی</p>
          <p className="mt-2 text-2xl font-bold tabular-nums">{contracts.length.toLocaleString('fa-IR')}</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
          <p className="text-sm text-gray-500 dark:text-gray-400">منبع داده</p>
          <p className="mt-2 text-lg font-bold">BRS</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
          <p className="text-sm text-gray-500 dark:text-gray-400">آخرین دریافت موفق</p>
          <p className="mt-2 text-sm font-semibold">{lastUpdated ? lastUpdated.toLocaleString('fa-IR') : '—'}</p>
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-semibold">قیمت فرضی نماد پایه در سررسید</span>
            <input
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={scenarioUnderlyingPrice}
              onChange={(event) => setScenarioUnderlyingPrice(event.target.value)}
              placeholder="قیمت فرضی را وارد کنید"
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-900"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-semibold">کارمزد هر سمت معامله (درصد)</span>
            <input
              type="number"
              min="0"
              max="100"
              step="any"
              inputMode="decimal"
              value={scenarioFeeRatePercent}
              onChange={(event) => setScenarioFeeRatePercent(event.target.value)}
              placeholder="درصد کارمزد را وارد کنید"
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-900"
            />
          </label>
        </div>
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">سود/زیان سناریو برای یک قرارداد و با استفاده از اندازه قرارداد دریافتی از BRS محاسبه می‌شود. حداکثر حق‌بیمه سربه‌سر به‌ازای هر واحد از دارایی پایه است. اگر اندازه قرارداد معتبر نباشد، سود/زیان نمایش داده نمی‌شود. درصد کارمزد هر سمت را مطابق تعرفه واقعی وارد کنید؛ مقدار خالی معادل صفر است. کارمزد خروج به‌صورت ساده‌شده روی ارزش تسویه فرضی اعمال می‌شود؛ این سناریو پیش‌بینی قیمت نیست.</p>
      </div>

      <section className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 dark:border-blue-900 dark:bg-blue-950/20">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-bold">پیشنهادهای موتور یکپارچه تحلیل آپشن</h3>
            <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">رتبه‌بندی و تشخیص جهت فقط در بک‌اند انجام می‌شود و بر پایه رژیم بازار، روند نماد پایه، هم‌جهتی Call/Put، نقدشوندگی و قابلیت اجرای قیمت است. امتیاز کیفیت قرارداد است، نه احتمال سود.</p>
          </div>
          <span className="text-xs text-gray-500">فقط داده‌های دارای قیمت و سررسید قابل‌محاسبه</span>
        </div>
        {rankedContracts.length === 0 ? (
          <>
            <p className="mt-3 text-sm">{analysis?.marketRegime?.regime === 'unknown' ? 'داده معتبر برای تشخیص وضعیت کلی بازار موجود نیست؛ بنابراین موتور به‌صورت محافظه‌کارانه هیچ جهت معاملاتی پیشنهاد نمی‌کند.' : 'در این ارزیابی هیچ قراردادی تمام شروط جهت، روند نماد پایه، قیمت اجرایی و نسبت سود به زیان را هم‌زمان احراز نکرده است.'}</p>
            <div className="mt-3 rounded-lg border border-blue-100 bg-white/80 p-3 dark:border-gray-700 dark:bg-gray-900/70">
              <p className="text-sm font-semibold">خلاصه بررسی موتور بک‌اند</p>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">بررسی‌شده: {analysis?.candidates?.length?.toLocaleString('fa-IR') ?? '—'} · نیازمند پایش: {(analysis?.watchCount ?? 0).toLocaleString('fa-IR')} · رد فنی: {(analysis?.rejectedCount ?? 0).toLocaleString('fa-IR')}</p>
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">دلایل اصلی در خروجی هر کاندیدا ذخیره می‌شوند. نبود پیشنهاد، به معنی اجبار به خرید یا فروش نیست.</p>
            </div>
          </>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
            {rankedContracts.map((item, index) => (
              <div key={getValue(item.contract, ['l18', 'symbol', 'contractSymbol']) + '-' + index} className="rounded-lg border border-blue-100 bg-white p-3 dark:border-gray-700 dark:bg-gray-900">
                <div className="flex items-center justify-between gap-2">
                  <strong>{getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol'])}</strong>
                  <span className="rounded-full bg-blue-100 px-2 py-1 text-xs font-bold text-blue-900 dark:bg-blue-900 dark:text-blue-100">کیفیت {Number(item.score).toLocaleString('fa-IR')}</span>
                </div>
                <label className="mt-3 flex items-center gap-2 text-sm font-semibold">
                  <input type="checkbox" checked={Boolean(selectedOptionSymbols[getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase()])} onChange={(event) => { const symbol = getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase(); setSelectedOptionSymbols((current) => ({ ...current, [symbol]: event.target.checked })); setPortfolioSaveError(null); }} />
                  انتخاب برای سبد آپشن
                </label>
                <label className="mt-2 block text-sm font-semibold">وضعیت در سبد
                  <select value={optionTradeIntents[getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase()] ?? 'WATCH'} onChange={(event) => { const symbol = getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase(); setOptionTradeIntents((current) => ({ ...current, [symbol]: event.target.value as 'BUY' | 'WATCH' })); }} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800"><option value="BUY">خرید</option><option value="WATCH">پایش</option></select>
                </label>
                {(optionTradeIntents[getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase()] ?? 'WATCH') === 'BUY' && <label className="mt-2 block text-sm font-semibold">قیمت ورود در سبد (ریال)
                  <input type="number" min="1" step="any" inputMode="decimal" value={optionEntryPrices[getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase()] ?? ''} onChange={(event) => { const symbol = getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase(); setOptionEntryPrices((current) => ({ ...current, [symbol]: event.target.value })); }} placeholder={`خالی بماند: قیمت پیشنهادی ${formatPrice(item.entryPrice)}`} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800" />
                </label>}
                <label className="mt-2 block text-sm font-semibold">تعداد قرارداد
                  <input type="number" min="1" step="1" inputMode="numeric" value={optionPurchaseQuantities[getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase()] ?? '1'} onChange={(event) => { const symbol = getValue(item.contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol']).trim().toUpperCase(); setOptionPurchaseQuantities((current) => ({ ...current, [symbol]: event.target.value })); }} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800" />
                </label>
                <p className="mt-2 text-sm">نماد پایه: {getValue(item.contract, BASE_SYMBOL_KEYS)}</p>
                <p className="text-sm">جهت تحلیل: <strong>{item.decision?.kind === 'call' ? 'Call / اختیار خرید' : 'Put / اختیار فروش'}</strong> · روند پایه: <strong>{item.decision?.underlying?.trend === 'uptrend' ? 'صعودی' : item.decision?.underlying?.trend === 'downtrend' ? 'نزولی' : 'خنثی/نامشخص'}</strong></p>
                <p className="text-sm">سربه‌سر بر اساس عرضه: <strong>{formatPrice(item.decision?.breakEvenPrice)}</strong> · حرکت لازم: <strong>{typeof item.decision?.breakEvenMovePercent === 'number' ? item.decision.breakEvenMovePercent.toLocaleString('fa-IR', { maximumFractionDigits: 2 }) + '٪' : '—'}</strong></p>
                <p className="text-sm">هدف خروج مدل‌محور قرارداد: <strong>{formatPrice(item.modelExitPrice)}</strong></p>
                <p className="text-sm">حد ضرر مدل‌محور قرارداد: <strong>{formatPrice(item.modelStopPrice)}</strong></p>
                <p className="text-sm">حد ضرر/هدف تکنیکال نماد پایه: <strong>{formatPrice(item.decision?.stopUnderlyingPrice)}</strong> / <strong>{formatPrice(item.decision?.targetUnderlyingPrice)}</strong></p>
                <p className="text-sm">نسبت سود به زیان مدل‌محور: <strong>{typeof item.decision?.riskReward === 'number' ? item.decision.riskReward.toLocaleString('fa-IR', { maximumFractionDigits: 2 }) : 'تأیید نشده'}</strong></p>
                <p className="text-xs text-gray-500">IV: {typeof item.decision?.iv === 'number' ? (item.decision.iv * 100).toLocaleString('fa-IR', { maximumFractionDigits: 1 }) + '٪ (تخمینی)' : 'ناموجود'} · دلتا: {typeof item.decision?.greeks?.delta === 'number' ? item.decision.greeks.delta.toLocaleString('fa-IR', { maximumFractionDigits: 3 }) : '—'} · تتا روزانه: {typeof item.decision?.greeks?.thetaPerDay === 'number' ? item.decision.greeks.thetaPerDay.toLocaleString('fa-IR', { maximumFractionDigits: 4 }) : '—'}</p>
                <p className="text-sm">سررسید: {formatPersianDigits(getValue(item.contract, EXPIRY_KEYS))} · {Number(item.days).toLocaleString('fa-IR')} روز</p>
                <p className="mt-1 text-sm">قیمت پیشنهادی ورود (هر واحد): <strong>{formatPrice(item.entryPrice)}</strong></p>
                <p className="text-xs text-gray-500">بر مبنای بهترین قیمت عرضه ثبت‌شده؛ قیمت سفارش واقعی ممکن است تغییر کند</p>
                <p className="mt-1 text-sm">بهترین تقاضای فعلی (فروش لحظه‌ای): <strong>{formatPrice(item.exitPrice)}</strong></p>
                <p className="mt-1 text-sm">قیمت خروج قابل اجرا (تقاضا): <strong>{formatPrice(item.exitPrice)}</strong></p>
                <p className="text-xs text-gray-500">برآورد بلک–شولز با نوسان ضمنی استخراج‌شده از قیمت میانی و با فرض ثبات نوسان ضمنی و زمان باقی‌مانده؛ قیمت‌ها تضمین‌شده نیستند.</p>
                <ul className="mt-2 list-disc space-y-1 pr-4 text-xs text-gray-600 dark:text-gray-300">
                  {item.reasons.map((reason: string) => <li key={reason}>{reason}</li>)}
                </ul>
              </div>
            ))}
          </div>
        )}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-gray-600 dark:text-gray-300">برای هر قرارداد وضعیت خرید یا پایش را انتخاب کنید؛ قراردادهای خرید در صدر سبد نمایش داده می‌شوند.</p>
          <button type="button" onClick={() => void saveSelectedOptionsToPortfolio()} disabled={savingToPortfolio || rankedContracts.length === 0} className="rounded-lg bg-cyan-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{savingToPortfolio ? 'در حال ذخیره…' : 'ذخیره در سبد آپشن'}</button>
        </div>
        {portfolioSaveError && <p role="alert" className="mt-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700">{portfolioSaveError}</p>}
        {portfolioSaveNotice && <p role="status" className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{portfolioSaveNotice}</p>}

        {watchContracts.length > 0 && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900 dark:bg-amber-950/20">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">قراردادهای نیازمند پایش؛ هنوز تأیید خرید نیستند</strong><span className="text-xs text-gray-500">نمایش حداکثر ۸ مورد</span></div>
            <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
              {watchContracts.map((item, index) => (
                <div key={item.decision.symbol + '-watch-' + index} className="rounded-md border border-amber-200 bg-white p-3 text-sm dark:border-amber-900 dark:bg-gray-900">
                  <div className="flex flex-wrap items-center justify-between gap-2"><strong>{item.decision.symbol}</strong><span className="text-xs">{item.decision.kind === 'call' ? 'اختیار خرید' : 'اختیار فروش'} · پایه: {item.decision.baseSymbol}</span></div>
                  <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">عرضه: {formatPrice(item.decision.entryAsk)} · تقاضا: {formatPrice(item.decision.exitBid)} · فاصله: {typeof item.decision.spreadPercent === 'number' ? item.decision.spreadPercent.toLocaleString('fa-IR', { maximumFractionDigits: 1 }) + '٪' : '—'}</p>
                  <ul className="mt-2 list-disc space-y-1 pr-4 text-xs text-gray-600 dark:text-gray-300">{(item.decision.reasons || []).slice(0, 4).map((reason: string) => <li key={reason}>{reason}</li>)}</ul>
                </div>
              ))}
            </div>
          </div>
        )}
        {Array.isArray(analysis?.diagnostics?.topBlockingReasons) && analysis.diagnostics.topBlockingReasons.length > 0 && (
          <div className="mt-3 rounded-lg border border-gray-200 bg-white/70 p-3 dark:border-gray-700 dark:bg-gray-900/70">
            <strong className="text-xs">مهم‌ترین موانع در کل بررسی</strong>
            <div className="mt-2 flex flex-wrap gap-2">{analysis.diagnostics.topBlockingReasons.slice(0, 5).map((item: any) => <span key={item.reason} className="rounded-full bg-gray-100 px-2 py-1 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">{item.reason} ({Number(item.count).toLocaleString('fa-IR')})</span>)}</div>
          </div>
        )}
        <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">این رتبه‌بندی، غربالگری اولیه است نه پیش‌بینی سود. پیش از معامله، عمق سفارش، کارمزد، اندازه قرارداد، محدودیت نقدشوندگی و ریسک افت ارزش زمانی را بررسی کن. در نبود داده معتبر، نباید امتیاز را مبنای سفارش قرار داد.</p>
      </section>

      {error && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
          <p className="font-bold">اطلاعات بازار آپشن در دسترس نیست</p>
          <p className="mt-1">{error}</p>
          <p className="mt-2 text-xs">تا دریافت موفق از سرویس، داده‌ای جایگزین یا ساختگی نمایش داده نمی‌شود.</p>
        </div>
      )}

      {!error && !loading && contracts.length === 0 && (
        <div className="rounded-xl border border-dashed border-gray-300 p-8 text-center text-sm text-gray-500 dark:border-gray-700">
          در پاسخ منبع داده، قراردادی برای نمایش دریافت نشد.
        </div>
      )}

      {contracts.length > 0 && (
        <>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block text-sm">
            <span className="mb-1 block font-semibold">فیلتر نماد پایه</span>
            <select value={selectedBaseSymbol} onChange={(event) => setSelectedBaseSymbol(event.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800">
              <option value="">همه نمادها</option>
              {baseSymbols.map((symbol) => <option key={symbol} value={symbol}>{symbol}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-semibold">فیلتر سررسید</span>
            <select value={selectedExpiry} onChange={(event) => setSelectedExpiry(event.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800">
              <option value="">همه سررسیدها</option>
              {expiries.map((expiry) => <option key={expiry} value={expiry}>{expiry}</option>)}
            </select>
          </label>
          <div className="flex items-end justify-between gap-3 text-sm">
            <span className="text-gray-500 dark:text-gray-400">قراردادهای منطبق: {filteredContracts.length.toLocaleString('fa-IR')}</span>
            <button type="button" onClick={() => { setSelectedBaseSymbol(''); setSelectedExpiry(''); }} className="rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700">پاک‌کردن فیلترها</button>
          </div>
        </div>
        <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 text-sm dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-800">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">نماد پایه</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">نماد قرارداد</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">نوع قرارداد</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">اندازه قرارداد</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">قیمت اعمال</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">قیمت نماد پایه</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">ارزش ذاتی</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">قیمت سربه‌سر</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">سود/زیان خالص یک قرارداد</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">بازده خالص نسبت به حق‌بیمه (٪)</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">حداکثر حق‌بیمه سربه‌سر (هر واحد)</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">سررسید</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">بهترین تقاضا</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">حجم تقاضا</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">بهترین عرضه</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">حجم عرضه</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">قیمت آخرین معامله</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">حجم</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">موقعیت باز</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {filteredContracts.map((contract, index) => (
                  <tr key={getValue(contract, ['insCode', 'InsCode', 'symbol', 'Symbol', 'l18']) + '-' + index} className="hover:bg-gray-50 dark:hover:bg-gray-800/60">
                    <td className="whitespace-nowrap px-4 py-3">{getValue(contract, ['base_l18', 'baseL18', 'baseSymbol', 'BaseSymbol', 'underlyingSymbol', 'UnderlyingSymbol', 'symbolBase', 'نماد پایه'])}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-semibold">{getValue(contract, ['l18', 'L18', 'symbol', 'Symbol', 'contractSymbol', 'ContractSymbol', 'نماد'])}</td>
                    <td className="whitespace-nowrap px-4 py-3">{getValue(contract, ['type', 'Type', 'optionType', 'OptionType', 'callPut', 'CallPut', 'نوع'])}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatPrice(getNumeric(contract, ['contractSize', 'size_contract', 'sizeContract', 'contract_size']))}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{getValue(contract, ['price_strike', 'priceStrike', 'strikePrice', 'StrikePrice', 'strike', 'Strike', 'قیمت اعمال'])}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatPrice(contract.underlyingLastPrice)}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatPrice(contract.intrinsicValue)}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatPrice(contract.breakEvenPrice)}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {(() => {
                        const scenario = parseNumeric(scenarioUnderlyingPrice);
                        const strike = getNumeric(contract, ['strikePrice', 'price_strike', 'priceStrike', 'strike']);
                        const premium = getPositiveNumeric(contract, ['bestAskPrice', 'po1', 'pMeOf', 'askPrice', 'sellPrice']);
                        const contractSize = getNumeric(contract, ['contractSize', 'size_contract', 'sizeContract', 'contract_size']);
                        const kind = getKind(contract);
                        const feeInput = scenarioFeeRatePercent.trim() === '' ? 0 : parseNumeric(scenarioFeeRatePercent);
                        if (premium === null) return 'عرضه معتبر ندارد';
                        if (scenario === null || scenario < 0 || strike === null || contractSize === null || contractSize <= 0 || (kind !== 'call' && kind !== 'put') || feeInput === null || feeInput < 0 || feeInput > 100) return '—';
                        const feeRate = feeInput / 100;
                        const payoff = Math.max(0, kind === 'call' ? scenario - strike : strike - scenario);
                        const netPnlPerUnit = payoff - (premium * (1 + feeRate)) - (payoff * feeRate);
                        return formatPrice(netPnlPerUnit * contractSize);
                      })()}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {(() => {
                        const scenario = parseNumeric(scenarioUnderlyingPrice);
                        const strike = getNumeric(contract, ['strikePrice', 'price_strike', 'priceStrike', 'strike']);
                        const premium = getPositiveNumeric(contract, ['bestAskPrice', 'po1', 'pMeOf', 'askPrice', 'sellPrice']);
                        const contractSize = getNumeric(contract, ['contractSize', 'size_contract', 'sizeContract', 'contract_size']);
                        const kind = getKind(contract);
                        const feeInput = scenarioFeeRatePercent.trim() === '' ? 0 : parseNumeric(scenarioFeeRatePercent);
                        if (premium === null) return 'عرضه معتبر ندارد';
                        if (scenario === null || scenario < 0 || strike === null || contractSize === null || contractSize <= 0 || (kind !== 'call' && kind !== 'put') || feeInput === null || feeInput < 0 || feeInput > 100) return '—';
                        const feeRate = feeInput / 100;
                        const payoff = Math.max(0, kind === 'call' ? scenario - strike : strike - scenario);
                        const netPnlPerUnit = payoff - (premium * (1 + feeRate)) - (payoff * feeRate);
                        const investedPerUnit = premium * (1 + feeRate);
                        return Number.isFinite(netPnlPerUnit) && investedPerUnit > 0
                          ? (netPnlPerUnit / investedPerUnit * 100).toLocaleString('fa-IR', { maximumFractionDigits: 2 }) + '٪'
                          : '—';
                      })()}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {(() => {
                        const scenario = parseNumeric(scenarioUnderlyingPrice);
                        const strike = getNumeric(contract, ['strikePrice', 'price_strike', 'priceStrike', 'strike']);
                        const kind = getKind(contract);
                        const feeInput = scenarioFeeRatePercent.trim() === '' ? 0 : parseNumeric(scenarioFeeRatePercent);
                        if (scenario === null || scenario < 0 || strike === null || (kind !== 'call' && kind !== 'put') || feeInput === null || feeInput < 0 || feeInput > 100) return '—';
                        const feeRate = feeInput / 100;
                        const payoff = Math.max(0, kind === 'call' ? scenario - strike : strike - scenario);
                        return formatPrice(Math.max(0, payoff * (1 - feeRate) / (1 + feeRate)));
                      })()}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{getValue(contract, ['date_end', 'dateEnd', 'expiryDate', 'ExpiryDate', 'maturityDate', 'MaturityDate', 'endDate', 'EndDate', 'سررسید'])}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatPrice(getPositiveNumeric(contract, ['bestBidPrice', 'pd1', 'pMeDem', 'bestBid', 'bidPrice', 'buyPrice']))}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatPrice(parseNumeric(contract.bestBidQuantity))}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatPrice(getPositiveNumeric(contract, ['bestAskPrice', 'po1', 'pMeOf', 'bestAsk', 'askPrice', 'sellPrice']))}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatPrice(parseNumeric(contract.bestAskQuantity))}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{getValue(contract, ['pl', 'lastPrice', 'LastPrice', 'pClosing', 'PClosing', 'last', 'Last'])}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{getValue(contract, ['tvol', 'volume', 'Volume', 'qTotTran5J', 'QTotTran5J'])}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{getValue(contract, ['interest_open', 'interestOpen', 'openInterest', 'OpenInterest', 'open_interest', 'OI'])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-gray-200 px-4 py-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
            قیمت نماد پایه از دیتابیس مشترک بازار خوانده می‌شود. سود/زیان یک قرارداد با ضرب سود/زیان هر واحد در اندازه قرارداد دریافتی از BRS محاسبه می‌شود؛ اگر اندازه قرارداد معتبر نباشد، مقدار نمایش داده نمی‌شود. بازده درصدی نسبت به حق‌بیمه خرید به‌علاوه کارمزد ورود محاسبه می‌شود و پیش‌بینی یا تضمین سود نیست. حداکثر حق‌بیمه سربه‌سر به‌ازای هر واحد است و فقط در سناریوی واردشده معنا دارد. کارمزد مدل ساده‌شده است و باید با تعرفه واقعی تطبیق داده شود. «—» یعنی داده کافی یا فرض معتبر وجود ندارد.
          </p>
        </div>
        </>
      )}
      </>}
    </section>
  );
};

export default OptionsMarket;
