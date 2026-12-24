'use strict';

const provider = require('./analysis-data.provider.cjs');
const technical = require('./technical-analysis.v11.service.cjs');
const sharedMarket = require('./sharedMarket.service.cjs');
const { getCachedTechnicalAnalysis } = require('./technical-analysis-cache-reader.service.cjs');

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function first(...values) {
  for (const value of values) {
    const n = num(value);
    if (n !== null) return n;
  }
  return null;
}

function qualityWarning(q) {
  if (!q || !Number.isFinite(Number(q.coverageRatio)) || Number(q.coverageRatio) >= 0.75) return null;
  const raw = Number(q.rawHistoryCount || 0);
  const valid = Number(q.candleCount || 0);
  const invalid = Number(q.invalidCandleCount || Math.max(0, raw - valid));
  return `هشدار کیفیت داده: از ${raw} رکورد، ${valid} کندل معتبر و ${invalid} رکورد نامعتبر بوده است؛ پوشش OHLC برابر ${(Number(q.coverageRatio) * 100).toFixed(1)}٪ است.`;
}

function deriveFlowNet(flow, side, averagePrice) {
  const buyVolume = first(flow?.buyVolume, flow?.buyQty, flow?.inVolume);
  const sellVolume = first(flow?.sellVolume, flow?.sellQty, flow?.outVolume);

  // BRS may expose net/netValue as 0 while the underlying buy/sell volumes
  // are populated. In that case the volume-based calculation is more useful
  // and avoids masking a real money-flow direction as zero.
  if (buyVolume !== null && sellVolume !== null && averagePrice !== null && averagePrice > 0 && buyVolume !== sellVolume) {
    return {
      value: (buyVolume - sellVolume) * averagePrice,
      estimated: true,
      method: `حجم خرید و فروش ${side} × میانگین قیمت معامله`
    };
  }

  const direct = first(flow?.netValue, flow?.net);
  if (direct !== null) return { value: direct, estimated: false, method: null };

  if (buyVolume !== null && sellVolume !== null && averagePrice !== null && averagePrice > 0) {
    return {
      value: (buyVolume - sellVolume) * averagePrice,
      estimated: true,
      method: `حجم خرید و فروش ${side} × میانگین قیمت معامله`
    };
  }

  return { value: null, estimated: false, method: null };
}

function deriveFlowValue(flow, field, averagePrice) {
  const direct = first(flow?.[field]);
  if (direct !== null) return { value: direct, estimated: false };

  const volumeField = field === 'buyValue' ? 'buyVolume' : 'sellVolume';
  const volume = first(flow?.[volumeField]);
  if (volume !== null && averagePrice !== null && averagePrice > 0) {
    return { value: volume * averagePrice, estimated: true };
  }

  return { value: null, estimated: false };
}

function normalizeMoneyFlow(market) {
  const flow = market?.moneyFlow || {};
  const real = flow.real || {};
  const legal = flow.legal || flow.institutional || {};
  const averagePrice = first(
    market.averagePrice,
    market.price?.average,
    market.trading?.value && market.trading?.volume > 0
      ? market.trading.value / market.trading.volume
      : null
  );

  const realBuy = deriveFlowValue(real, 'buyValue', averagePrice);
  const realSell = deriveFlowValue(real, 'sellValue', averagePrice);
  const legalBuy = deriveFlowValue(legal, 'buyValue', averagePrice);
  const legalSell = deriveFlowValue(legal, 'sellValue', averagePrice);

  const realDerived = deriveFlowNet(real, 'حقیقی', averagePrice);
  const legalDerived = deriveFlowNet(legal, 'حقوقی', averagePrice);

  const rawNet = first(flow.netValue, flow.net, market.moneyFlowNet);
  const calculatedNet = realDerived.value !== null && legalDerived.value !== null
    ? realDerived.value + legalDerived.value
    : null;
  const net = rawNet !== null && rawNet !== 0 ? rawNet : calculatedNet;
  // BRS currently supplies the حقیقی/حقوقی buy/sell quantities but may omit
  // monetary buyValue/sellValue. Prefer the volume-derived monetary values
  // whenever the direct monetary fields are absent or zero.
  const realInflow = first(
    real.buyValue,
    real.inflow,
    real.buyVolume != null && averagePrice != null ? Number(real.buyVolume) * averagePrice : null
  );
  const realOutflow = first(
    real.sellValue,
    real.outflow,
    real.sellVolume != null && averagePrice != null ? Number(real.sellVolume) * averagePrice : null
  );
  const legalInflow = first(
    legal.buyValue,
    legal.inflow,
    legal.buyVolume != null && averagePrice != null ? Number(legal.buyVolume) * averagePrice : null
  );
  const legalOutflow = first(
    legal.sellValue,
    legal.outflow,
    legal.sellVolume != null && averagePrice != null ? Number(legal.sellVolume) * averagePrice : null
  );

  const realBuyVolumeValue = real.buyVolume != null && averagePrice != null
    ? Number(real.buyVolume) * averagePrice
    : null;
  const realSellVolumeValue = real.sellVolume != null && averagePrice != null
    ? Number(real.sellVolume) * averagePrice
    : null;
  const legalBuyVolumeValue = legal.buyVolume != null && averagePrice != null
    ? Number(legal.buyVolume) * averagePrice
    : null;
  const legalSellVolumeValue = legal.sellVolume != null && averagePrice != null
    ? Number(legal.sellVolume) * averagePrice
    : null;

  const resolvedRealInflow = realInflow !== null && realInflow > 0 ? realInflow : realBuyVolumeValue;
  const resolvedRealOutflow = realOutflow !== null && realOutflow > 0 ? realOutflow : realSellVolumeValue;
  const resolvedLegalInflow = legalInflow !== null && legalInflow > 0 ? legalInflow : legalBuyVolumeValue;
  const resolvedLegalOutflow = legalOutflow !== null && legalOutflow > 0 ? legalOutflow : legalSellVolumeValue;

  return {
    net,
    estimated: Boolean(
      realDerived.estimated ||
      legalDerived.estimated ||
      realBuy.estimated ||
      realSell.estimated ||
      legalBuy.estimated ||
      legalSell.estimated
    ),
    real: {
      inflow: resolvedRealInflow,
      outflow: resolvedRealOutflow,
      net: realDerived.value,
      estimated: Boolean(realDerived.estimated || realBuy.estimated || realSell.estimated),
      estimateMethod: realDerived.method || (realBuy.estimated || realSell.estimated ? 'حجم معاملات حقیقی × میانگین قیمت معامله' : null),
    },
    legal: {
      inflow: resolvedLegalInflow,
      outflow: resolvedLegalOutflow,
      net: legalDerived.value,
      estimated: Boolean(legalDerived.estimated || legalBuy.estimated || legalSell.estimated),
      estimateMethod: legalDerived.method || (legalBuy.estimated || legalSell.estimated ? 'حجم معاملات حقوقی × میانگین قیمت معامله' : null),
    },
  };
}

function deriveSentiment(marketData) {
  const priceChange = first(
    marketData.lastChangePercent,
    marketData.priceChangePercent,
    marketData.dailySummary?.priceChangePercent
  );
  const totalFlow = first(marketData.moneyFlow?.net);
  const hasFlow = totalFlow !== null;

  if (priceChange !== null && hasFlow) {
    if (priceChange >= 1 && totalFlow > 0) return 'مثبت';
    if (priceChange <= -1 && totalFlow < 0) return 'منفی';
  }
  if (priceChange !== null) {
    if (priceChange >= 2) return 'مثبت';
    if (priceChange <= -2) return 'منفی';
  }
  if (hasFlow) {
    if (totalFlow > 0) return 'مثبت';
    if (totalFlow < 0) return 'منفی';
  }
  return 'خنثی';
}

function buildMarketData(data) {
  const market = data.market || {};
  const candles = Array.isArray(data.candles) ? data.candles : [];
  const latest = candles[candles.length - 1] || null;
  const currentPrice = first(market.lastPrice, market.lastTradedPrice, market.pDrCotVal, market.pl, market.currentPrice, market.price?.last);
  // Once a persisted current-session OHLC row exists, its close is the
  // canonical close for that Tehran market date; the live quote remains separate.
  const closingPrice = first(data.currentSessionCandle?.close, market.closingPrice, market.closePrice, market.pClosing, market.pc, market.close, market.price?.closing);
  const lastTradedPrice = first(market.lastPrice, market.lastTradedPrice, market.pDrCotVal, market.pl, currentPrice);
  const moneyFlow = normalizeMoneyFlow(market);

  // BRS daily-candle history can lag the live Symbol endpoint (for example,
  // the latest historical candle may still belong to an older trading day).
  // Keep technical indicators based on the historical series, but expose a
  // live "today" candle for the result chart whenever the live quote belongs
  // to a newer trading day. This makes the displayed current price come from
  // the live BRS quote, not from a stale historical close.
  const currentSessionCandle = data.currentSessionCandle || null;
  const liveDate = String(market.date || '').trim();
  const historicalLastDate = String(latest?.date || '').trim();
  const liveOpen = first(market.open, market.openingPrice, market.price?.open);
  const liveHigh = first(market.high, market.highPrice, market.price?.high);
  const liveLow = first(market.low, market.lowPrice, market.price?.low);
  const liveClose = lastTradedPrice ?? closingPrice;
  const liveCandle = liveDate && liveClose !== null &&
    liveDate !== historicalLastDate &&
    liveOpen !== null && liveHigh !== null && liveLow !== null
    ? {
        date: liveDate,
        time: String(market.time || '').trim(),
        open: liveOpen,
        high: liveHigh,
        low: liveLow,
        close: liveClose,
        last: lastTradedPrice,
        yesterday: first(market.yesterday, market.py),
        volume: first(market.tradedVolume, market.volume, market.trading?.volume),
        value: first(market.tradedValue, market.value, market.tradeValue, market.trading?.value),
      }
    : null;

  const sessionCandle = currentSessionCandle ? {
    ...currentSessionCandle,
    close: closingPrice ?? currentSessionCandle.close,
    last: lastTradedPrice ?? currentSessionCandle.close,
  } : null;
  const displayCandles = sessionCandle
    ? (candles.length && marketDateKey(candles[candles.length - 1].date) === marketDateKey(sessionCandle.date)
      ? [...candles.slice(0, -1), sessionCandle]
      : [...candles, sessionCandle])
    : liveCandle ? [...candles, liveCandle] : candles;
  const resolvedDailyCandle = sessionCandle || displayCandles[displayCandles.length - 1] || latest;
  const adjusted = Array.isArray(data.adjustedDailyCandles) && data.adjustedDailyCandles.length ? data.adjustedDailyCandles : candles;

  return {
    ...market,
    currentPrice,
    closingPrice,
    lastClosePrice: closingPrice,
    lastTradedPrice,
    pe: first(market.pe, market.fundamental?.pe),
    eps: first(market.eps, market.fundamental?.eps),
    marketCap: first(market.marketCap, market.fundamental?.marketCap),
    tradedVolume: first(market.tradedVolume, market.volume, market.trading?.volume),
    tradedValue: first(market.tradedValue, market.value, market.tradeValue, market.trading?.value),
    moneyFlow,
    realMoneyFlow: moneyFlow.real.net,
    legalMoneyFlow: moneyFlow.legal.net,
    netMoneyFlow: moneyFlow.net,
    realMoneyFlowEstimated: moneyFlow.real.estimated,
    legalMoneyFlowEstimated: moneyFlow.legal.estimated,
    dailyCandles: displayCandles,
    adjustedDailyCandles: adjusted,
    dailyCandle: resolvedDailyCandle,
    adjustedDailyCandle: adjusted[adjusted.length - 1] || displayCandles[displayCandles.length - 1] || latest,
    adjustedHistoryQuality: data.adjustedHistoryQuality || null,
    dailySummary: {
      date: resolvedDailyCandle?.date || market.date || data.fetchedAt,
      openingPrice: first(currentSessionCandle?.open, market.openingPrice, market.open, latest?.open),
      high: first(currentSessionCandle?.high, market.highPrice, market.high, latest?.high),
      low: first(currentSessionCandle?.low, market.lowPrice, market.low, latest?.low),
      average: first(market.averagePrice, market.price?.average),
      closingPrice,
      lastTradedPrice,
      priceChangePercent: first(market.closingPriceChangePercent, market.closeChangePercent, market.pcp, market.priceChangePercent),
      tradedVolume: first(currentSessionCandle?.volume, market.tradedVolume, market.volume, latest?.volume),
      tradedValue: first(currentSessionCandle?.value, market.tradedValue, market.value, latest?.value),
      pe: first(market.pe),
      eps: first(market.eps),
      marketCap: first(market.marketCap),
      moneyFlow: moneyFlow.net,
      realMoneyFlow: moneyFlow.real.net,
      legalMoneyFlow: moneyFlow.legal.net,
    },
    marketMetrics: market.marketMetrics || null,
  };
}



function tehranMarketSessionClosed(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const minutes = Number(values.hour || 0) * 60 + Number(values.minute || 0);
  return ['Sat', 'Sun', 'Mon', 'Tue', 'Wed'].includes(values.weekday) && minutes >= 12 * 60 + 30;
}

function marketDateKey(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})[-/]?(\d{2})[-/]?(\d{2})/);
  if (match) return Number(match[1]) * 10000 + Number(match[2]) * 100 + Number(match[3]);
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return null;
  const date = new Date(parsed);
  return date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
}

function tehranTodayKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return Number(values.year) * 10000 + Number(values.month) * 100 + Number(values.day);
}

// Indicators and entry triggers must use the same completed session as the
// displayed closing price. Never promote an intraday live quote to a candle.
function buildCompletedAnalysisCandles(candles, marketData, now = new Date()) {
  const base = Array.isArray(candles) ? candles.slice() : [];
  if (!tehranMarketSessionClosed(now)) return base;

  const live = marketData && marketData.dailyCandle;
  const liveKey = marketDateKey(live && live.date);
  const lastKey = marketDateKey(base[base.length - 1] && base[base.length - 1].date);
  if (liveKey === null || liveKey !== tehranTodayKey(now) || (lastKey !== null && liveKey <= lastKey)) return base;

  const open = num(live.open);
  const high = num(live.high);
  const low = num(live.low);
  const close = num(marketData.closingPrice);
  const volume = num(live.volume ?? marketData.tradedVolume);
  if (!(open > 0 && high > 0 && low > 0 && close > 0 && volume > 0)) return base;
  if (high < Math.max(open, close) || low > Math.min(open, close) || high < low) return base;

  return base.concat([{
    ...live, date: live.date, open, high, low, close,
    last: num(marketData.lastTradedPrice) ?? num(marketData.currentPrice), volume
  }]);
}

function deriveTrendLabels(candles, indicators) {
  const values = candles.map(c => num(c?.close)).filter(v => v !== null && v > 0);
  const current = values[values.length - 1] ?? null;
  const recent = values.slice(-10);
  const shortBase = recent.length >= 5 ? recent[0] : null;
  const shortChange = current !== null && shortBase !== null && shortBase > 0 ? ((current - shortBase) / shortBase) * 100 : null;
  const mediumBase = values.length >= 40 ? values[values.length - 40] : values.length >= 20 ? values[0] : null;
  const mediumChange = current !== null && mediumBase !== null && mediumBase > 0 ? ((current - mediumBase) / mediumBase) * 100 : null;
  const shortMA = indicators.ema20 ?? indicators.sma20;
  const mediumMA = indicators.sma50 ?? indicators.sma20;
  const classify = (change, ma, threshold) => {
    if (change === null && ma === null) return 'خنثی';
    const up = (change !== null && change >= threshold) || (ma !== null && current !== null && current > ma);
    const down = (change !== null && change <= -threshold) || (ma !== null && current !== null && current < ma);
    return up && !down ? 'صعودی' : down && !up ? 'نزولی' : 'خنثی';
  };
  return {
    shortTermTrend: classify(shortChange, shortMA, 1),
    mediumTermTrend: classify(mediumChange, mediumMA, 3),
    shortTermChangePercent: shortChange,
    mediumTermChangePercent: mediumChange,
  };
}

function deriveMultiLevels(candles,result){
 const current=num(result.currentPrice)??first(candles[candles.length-1]?.close);if(current===null||current<=0)return{entryPoints:[],targets:{},targetDetails:[]};
 const atrValue=num(result.indicators?.atr14)??current*0.02,sr=result.supportResistance||{},supports=Array.isArray(sr.supportZones)?sr.supportZones:[],resistances=Array.isArray(sr.resistanceZones)?sr.resistanceZones:[],gap=Math.max(atrValue*0.75,current*0.01),entries=[];
 for(const z of supports){const price=num(z.price);if(price===null||price>=current*0.998||entries.some(x=>Math.abs(x.price-price)<gap))continue;entries.push({price:Math.round(price),zone:z});if(entries.length===3)break;}
 const ema20=first(result.indicators?.ema20,result.indicators?.sma20);if(entries.length<3&&ema20!==null&&ema20<current*0.995&&!entries.some(x=>Math.abs(x.price-ema20)<gap))entries.push({price:Math.round(ema20),zone:null});
 const entryPoints=entries.map((x,i)=>({price:x.price,zone:x.zone?{lower:x.zone.lower,upper:x.zone.upper,touches:x.zone.touches}:null,reason:x.zone?(i===0?'نزدیک‌ترین ناحیه حمایت حاصل از کف‌های نوسانی تأییدشده':'ورود پله‌ای در ناحیه حمایت مستقل بعدی'):'میانگین متحرک؛ فقط در صورت واکنش مثبت قیمت، نه حمایت تأییدشده'}));
 const candidates=[];for(const z of resistances){const price=num(z.price);if(price!==null&&price>current*1.005)candidates.push({price:Math.round(price),reason:'ناحیه مقاومت حاصل از سقف‌های نوسانی تأییدشده',zone:{lower:z.lower,upper:z.upper,touches:z.touches}});}
 for(const n of [1.5,2.5,3.5,4.5])candidates.push({price:Math.round(current+atrValue*n),reason:'هدف توسعه‌یافته بر اساس دامنه نوسان ATR',zone:null});
 candidates.sort((a,b)=>a.price-b.price);const targetCandidates=[];for(const x of candidates){if(targetCandidates.some(y=>Math.abs(y.price-x.price)<gap))continue;targetCandidates.push(x);}
 const targetDetails=targetCandidates.slice(0,3);const targets={};targetDetails.forEach((x,i)=>targets['target'+(i+1)]=x.price);return{entryPoints,targets,targetDetails,targetCandidates};
}
function assessExecutableEntry(plan, executionPrice, minimumRiskReward = 1.5) {
  const entry = num(executionPrice);
  const stop = num(plan?.stopLoss);
  const target = num(plan?.targetPrice);
  if (entry === null || stop === null || target === null || !(stop > 0 && stop < entry && target > entry)) {
    return { executable: false, executionPrice: entry, riskReward: null, reason: 'invalid_execution_levels' };
  }
  const risk = entry - stop;
  const reward = target - entry;
  const riskReward = Number((reward / risk).toFixed(2));
  return {
    executable: riskReward >= minimumRiskReward,
    executionPrice: entry,
    riskReward,
    reason: riskReward >= minimumRiskReward ? 'risk_reward_acceptable' : 'execution_price_reduced_risk_reward',
  };
}

function buildSignals(result, candles) {
  const levels = deriveMultiLevels(candles, result);
  const current = num(result.currentPrice) ?? first(candles[candles.length - 1]?.close);
  const atr = num(result.indicators?.atr14) ?? (current ? current * 0.02 : null);
  const supports = Array.isArray(result.supportResistance?.supportZones) ? result.supportResistance.supportZones : [];
  const resistances = Array.isArray(result.supportResistance?.resistanceZones) ? result.supportResistance.resistanceZones : [];
  const entries = levels.entryPoints || [];
  const targets = levels.targetCandidates || levels.targetDetails || [];
  const firstTargetAbove = (price) => targets.find(x => num(x.price) !== null && num(x.price) > price)?.price ?? (atr && price ? Math.round(price + atr * 2) : null);
  const targetForRisk = (price, stop, minimumRiskReward = 1.5) => {
    const entry = num(price), loss = num(stop);
    if (entry === null || loss === null || loss <= 0 || loss >= entry) return firstTargetAbove(entry);
    const required = entry + (entry - loss) * minimumRiskReward;
    return targets.find(x => num(x.price) !== null && num(x.price) >= required)?.price ?? null;
  };
  const makePlan = ({ type, title, entry, stop, target, trigger, reason, zone = null }) => {
    // Number(null) is 0 in JavaScript; preserve absent plan levels as null.
    const e = entry == null || entry === '' ? null : num(entry);
    const s = stop == null || stop === '' ? null : num(stop);
    const t = target == null || target === '' ? null : num(target);
    const valid = e !== null && s !== null && t !== null && s > 0 && s < e && t > e;
    // Once a trigger is confirmed, evaluate the trade at the current executable
    // price rather than the earlier planned zone/level. Waiting scenarios retain
    // their planned entry price until the trigger actually occurs.
    const executionPrice = trigger === 'confirmed' ? current : e;
    const execution = valid
      ? assessExecutableEntry({ stopLoss: s, targetPrice: t }, executionPrice)
      : { executable: false, executionPrice: null, riskReward: null };
    const rr = execution.riskReward;
    return {
      type, title, entryPrice: e, executionPrice: execution.executionPrice,
      stopLoss: s, targetPrice: t,
      riskReward: rr, trigger, reason, zone,
      technicalConfirmed: trigger === 'confirmed',
      entryAllowed: Boolean(valid && execution.executable && trigger === 'confirmed'),
      status: !valid ? 'unavailable' : (rr >= 1.5 ? 'قابل‌بررسی' : 'نیازمند انتظار'),
      eligible: Boolean(valid && execution.executable && trigger === 'confirmed'),
    };
  };

  const supportEntry = entries[0] || null;
  const supportPrice = num(supportEntry?.price);
  const supportZone = supportEntry?.zone;
  const supportLower = num(supportZone?.lower) ?? supportPrice;
  const supportStop = supportLower !== null && supportLower > 0
    ? Math.round(supportLower - Math.max(atr * 0.5, supportLower * 0.01))
    : (supportPrice && atr ? Math.round(supportPrice - atr * 1.5) : null);
  const supportTarget = supportPrice !== null ? targetForRisk(supportPrice, supportStop) : null;
  const latest = candles[candles.length - 1] || {};
  const prior = candles[candles.length - 2] || {};
  const supportUpper = num(supportZone?.upper) ?? supportPrice;
  const supportConfirmed = supportPrice !== null && supportUpper !== null &&
    num(latest.low) !== null && num(latest.low) <= supportUpper * 1.01 &&
    num(latest.close) !== null && num(latest.close) > supportUpper &&
    num(latest.close) > num(latest.open) &&
    num(prior.close) !== null && num(latest.close) > num(prior.close);
  const supportPlan = makePlan({
    type: 'support_pullback', title: 'خرید روی حمایت',
    entry: supportPrice, stop: supportStop, target: supportTarget,
    trigger: supportEntry ? (supportConfirmed ? 'confirmed' : 'wait_for_price_reaction') : 'unavailable',
    reason: !supportEntry
      ? 'حمایت معتبر برای این سناریو شناسایی نشد.'
      : supportConfirmed
        ? 'قیمت حمایت را لمس کرده و با کندل صعودی بالای محدوده بسته شده است؛ واکنش مثبت تأیید شده است.'
        : 'برای تأیید ورود، قیمت باید حمایت را لمس کند و با کندل صعودی بالای محدوده بسته شود؛ برخورد به‌تنهایی کافی نیست.',
    zone: supportZone,
  });

  // Build resistance levels from the pre-retest history, then search every
  // completed candle for the breakout. This retains a broken pivot even when
  // the breakout happened many candles before the latest retest.
  const referenceCandles = candles.slice(0, -3);
  // Keep historical swing highs even when price has already moved above them.
  // Such levels are exactly what a breakout/retest setup needs to retain.
  const referenceLevels = referenceCandles.length >= 10
    ? technical.supportResistance(referenceCandles, 60, { atr, includeHistoricalResistance: true })
    : { resistanceZones: [] };
  const resistanceCandidates = (referenceLevels.resistanceZones || [])
    .map(z => ({ ...z, price: num(z.price) }))
    .filter(z => z.price !== null && z.price > 0);
  const breakoutCandidates = resistanceCandidates.map(zone => {
    let index = -1;
    const pivotIndex = Number.isFinite(Number(zone.lastIndex)) ? Number(zone.lastIndex) : -1;
    for (let i = Math.max(1, pivotIndex + 3); i < candles.length - 1; i += 1) {
      if (num(candles[i - 1]?.close) <= zone.price && num(candles[i]?.close) > zone.price) index = i;
    }
    return { ...zone, breakoutIndex: index };
  }).filter(z => z.breakoutIndex >= 0)
    .sort((a, b) => b.breakoutIndex - a.breakoutIndex || a.price - b.price);
  // A historical breakout is only an actionable breakout/retest candidate
  // while price is still close enough to the broken level to retest it. Do not
  // label a distant, already-traversed level as the current resistance: that
  // can create an entry price below the live market price.
  const breakoutProximity = current !== null
    ? Math.max(atr !== null ? atr * 1.25 : 0, current * 0.025)
    : null;
  const activeBreakoutCandidates = breakoutCandidates.filter(zone =>
    current === null || Math.abs(current - zone.price) <= breakoutProximity
  );
  const latestHistoricalBreakout = breakoutCandidates[0] || null;
  // A close crossing resistance on the latest completed candle is a fresh
  // breakout candidate, but it cannot be confirmed until a later candle holds
  // above the level. Keep this distinct from an older confirmed breakout.
  const latestClose = num(latest.close);
  const previousClose = num(prior.close);
  const latestCandleBreakout = resistanceCandidates
    .filter(zone => previousClose !== null && latestClose !== null &&
      previousClose <= zone.price && latestClose > zone.price)
    .sort((a, b) => a.price - b.price)[0] || null;
  const breakoutResistance = latestCandleBreakout
    ? { ...latestCandleBreakout, breakoutIndex: candles.length - 1, breakoutPendingConfirmation: true }
    : activeBreakoutCandidates[0] || resistanceCandidates
      .filter(z => current === null || z.price > current * 1.005)
      .sort((a, b) => {
        const distance = Math.abs(a.price - (current ?? a.price)) - Math.abs(b.price - (current ?? b.price));
        return distance || (Number(b.lastIndex) || 0) - (Number(a.lastIndex) || 0);
      })[0] || null;
  const historicalBreakout = latestHistoricalBreakout &&
    (!breakoutResistance || latestHistoricalBreakout.price !== breakoutResistance.price)
    ? latestHistoricalBreakout
    : null;
  const breakoutLevel = breakoutResistance?.price ?? (
    historicalBreakout && current !== null && current > historicalBreakout.price
      ? historicalBreakout.price
      : null
  );
  const breakoutIndex = breakoutResistance?.breakoutIndex ??
    (!breakoutResistance && breakoutLevel !== null && historicalBreakout
      ? historicalBreakout.breakoutIndex
      : -1);
  const breakoutCandle = breakoutIndex >= 0 ? candles[breakoutIndex] : null;
  const breakoutPendingConfirmation = breakoutResistance?.breakoutPendingConfirmation === true;
  const postBreakoutCandles = breakoutIndex >= 0 ? candles.slice(breakoutIndex + 1) : [];
  const breakoutFailed = breakoutIndex >= 0 && !breakoutPendingConfirmation &&
    postBreakoutCandles.some(c => num(c.close) !== null && num(c.close) < breakoutLevel * 0.99);
  const retestDetected = Boolean(breakoutIndex >= 0 && !breakoutPendingConfirmation &&
    !breakoutFailed && num(latest.low) !== null && num(latest.high) !== null &&
    num(latest.low) <= (num(breakoutResistance?.upper) ?? breakoutLevel) * 1.01 &&
    num(latest.high) >= (num(breakoutResistance?.lower) ?? breakoutLevel) * 0.99);
  const retestConfirmed = Boolean(breakoutIndex >= 0 && !breakoutPendingConfirmation &&
    !breakoutFailed && num(breakoutCandle?.close) > breakoutLevel &&
    retestDetected && num(latest.close) !== null &&
    num(latest.close) > breakoutLevel && num(latest.close) > num(latest.open) &&
    postBreakoutCandles.slice(0, -1).every(c => num(c.close) > breakoutLevel));
  const breakoutDistanceAtr = breakoutLevel !== null && current !== null && atr !== null && atr > 0
    ? Number(((current - breakoutLevel) / atr).toFixed(2))
    : null;
  const historicalBreakoutExtended = Boolean(
    breakoutIndex >= 0 && !breakoutPendingConfirmation && !breakoutFailed &&
    current !== null && current > breakoutLevel && breakoutProximity !== null &&
    Math.abs(current - breakoutLevel) > breakoutProximity
  );
  const breakoutEntry = breakoutLevel !== null && atr !== null &&
    !breakoutPendingConfirmation && !historicalBreakoutExtended && !breakoutFailed
    ? (retestConfirmed ? Math.round(current) : Math.ceil(breakoutLevel + atr * 0.15))
    : null;
  const breakoutStop = breakoutLevel !== null && atr !== null && !historicalBreakoutExtended && !breakoutFailed
    ? Math.round(breakoutLevel - atr * 0.35)
    : null;
  const breakoutTarget = breakoutEntry !== null
    ? (targetForRisk(breakoutEntry, breakoutStop) ?? Math.round(breakoutEntry + (breakoutEntry - breakoutStop) * 1.5))
    : null;
  const resistanceConfirmed = breakoutResistance?.confirmed === true || Number(breakoutResistance?.touches || 0) >= 2;
  const breakoutStatus = retestConfirmed
    ? 'confirmed_retest'
    : breakoutFailed
      ? 'failed_breakout'
      : breakoutPendingConfirmation
        ? 'awaiting_breakout_confirmation'
        : retestDetected
          ? 'retest_detected_awaiting_reaction'
          : historicalBreakoutExtended
            ? 'broken_but_away_from_retest_zone'
            : breakoutIndex >= 0
              ? 'breakout_confirmed_awaiting_retest'
              : breakoutLevel !== null
                ? 'resistance_ahead_awaiting_breakout'
                : 'resistance_unavailable';
  const retestZone = breakoutLevel !== null
    ? {
        lower: num(breakoutResistance?.lower) ?? Math.round(breakoutLevel - (atr ?? breakoutLevel * 0.02) * 0.25),
        upper: num(breakoutResistance?.upper) ?? Math.round(breakoutLevel + (atr ?? breakoutLevel * 0.02) * 0.25),
      }
    : null;
  const breakoutPlan = makePlan({
    type: 'breakout_retest', title: 'خرید پس از شکست مقاومت',
    entry: breakoutEntry, stop: breakoutStop, target: breakoutTarget,
    trigger: retestConfirmed ? 'confirmed'
      : breakoutFailed ? 'failed_breakout'
        : breakoutPendingConfirmation ? 'wait_for_breakout_confirmation'
          : retestDetected ? 'wait_for_retest_reaction'
            : historicalBreakoutExtended ? 'wait_for_pullback'
              : (breakoutIndex >= 0 ? 'wait_for_retest' : (breakoutLevel !== null ? 'wait_for_breakout' : 'unavailable')),
    reason: retestConfirmed
      ? 'مقاومت ابتدا شکسته شده و پولبک به سطح شکسته‌شده با کندل صعودی و بسته‌شدن بالای سطح تأیید شده است.'
      : breakoutFailed
        ? 'شکست قبلی ناموفق بوده و قیمت دوباره به زیر سطح شکسته‌شده برگشته است؛ این شکست مبنای ورود نیست.'
        : breakoutPendingConfirmation
          ? 'قیمت در آخرین کندل از مقاومت عبور کرده است، اما شکست هنوز با کندل بعدی تثبیت نشده؛ فعلاً ورود تأیید نمی‌شود.'
          : retestDetected
            ? 'قیمت به محدوده پولبک سطح شکسته‌شده برگشته است؛ برای ورود، واکنش صعودی و بسته‌شدن معتبر بالای سطح لازم است.'
            : historicalBreakoutExtended
              ? `مقاومت ${formatPrice(breakoutLevel)} قبلاً شکسته شده، اما قیمت ${formatNumber(breakoutDistanceAtr)} ATR از سطح شکست فاصله دارد و از محدوده مناسب پولبک دور است؛ برای جلوگیری از ورود دیرهنگام، منتظر بازگشت قیمت به محدوده پولبک بمانید.`
              : breakoutIndex >= 0
                ? 'شکست مقاومت تأیید شده است؛ سطح شکست حفظ شده و موتور منتظر بازگشت قیمت به محدوده پولبک و تأیید واکنش صعودی است.'
                : breakoutLevel !== null
                  ? (resistanceConfirmed
                    ? `مقاومت معتبر شناسایی شده است؛ قیمت ورود برنامه‌ریزی‌شده ${formatPrice(breakoutEntry)} است و ابتدا باید بسته‌شدن بالای مقاومت و سپس پولبک موفق رخ دهد.`
                    : 'یک سقف نوسانی به‌عنوان مقاومت احتمالی شناسایی شده است؛ پیش از شکست و تأیید پولبک، سیگنال خرید صادر نمی‌شود.')
                  : 'در تاریخچه قابل بررسی، سطح مقاومتی قابل اتکایی شناسایی نشد.',
    zone: breakoutLevel !== null ? {
      lower: retestZone.lower, upper: retestZone.upper,
      touches: breakoutResistance?.touches ?? historicalBreakout?.touches ?? 0,
      confirmed: resistanceConfirmed,
      breakoutLevel,
      breakoutDate: breakoutCandle?.date ?? null,
      breakoutStatus,
      breakoutDistanceAtr,
      retestDetected,
      retestConfirmed,
      historicalBreakout: historicalBreakout ? {
        price: historicalBreakout.price,
        breakoutIndex: historicalBreakout.breakoutIndex,
      } : null,
    } : null,
  });
  breakoutPlan.breakoutStatus = breakoutStatus;
  breakoutPlan.breakoutLevel = breakoutLevel;
  breakoutPlan.breakoutDate = breakoutCandle?.date ?? null;
  breakoutPlan.breakoutDistanceAtr = breakoutDistanceAtr;
  breakoutPlan.retestZone = retestZone;
  breakoutPlan.retestDetected = retestDetected;
  breakoutPlan.retestConfirmed = retestConfirmed;
  breakoutPlan.historicalBreakout = historicalBreakout ? {
    level: historicalBreakout.price,
    date: candles[historicalBreakout.breakoutIndex]?.date ?? null,
  } : null;

  const ema20 = first(result.indicators?.ema20, result.indicators?.sma20);
  const sma50 = first(result.indicators?.sma50);
  const continuationEntry = current;
  const continuationStop = current !== null && atr !== null
    ? Math.round(Math.max(current - atr * 1.5, (ema20 !== null && ema20 < current ? ema20 - atr * 0.25 : current - atr * 1.5)))
    : null;
  const continuationTarget = current !== null ? targetForRisk(current, continuationStop) : null;
  const continuationExtensionAtr = current !== null && ema20 !== null && atr !== null && atr > 0
    ? Number(((current - ema20) / atr).toFixed(2))
    : null;
  const continuationTrendConfirmed = current !== null && ema20 !== null && current > ema20 &&
    num(latest.close) !== null && num(prior.close) !== null && num(latest.close) > num(prior.close) &&
    (sma50 === null || ema20 >= sma50) &&
    (result.trend === 'صعودی' || result.trend === 'مثبت');
  // Do not chase an extended quote: continuation entries are only confirmed
  // while price remains within 2.25 ATR of EMA20. A pullback can re-arm the setup.
  const continuationNotExtended = continuationExtensionAtr !== null && continuationExtensionAtr <= 2.25;
  const continuationConfirmed = continuationTrendConfirmed && continuationNotExtended;
  const continuationPlan = makePlan({
    type: 'trend_continuation', title: 'خرید در ادامه روند صعودی / اصلاح کم‌عمق',
    entry: continuationEntry, stop: continuationStop, target: continuationTarget,
    trigger: continuationConfirmed ? 'confirmed' : 'wait_for_trend_confirmation',
    reason: continuationConfirmed
      ? 'روند صعودی و تثبیت بالای EMA20 تأیید شده و قیمت بیش از ۲٫۲۵ ATR از EMA20 فاصله ندارد؛ حد ضرر و هدف مستقل نیز بررسی شده‌اند.'
      : !continuationNotExtended
        ? `قیمت ${formatNumber(continuationExtensionAtr)} ATR بالاتر از EMA20 قرار دارد (حد مجاز ۲٫۲۵ ATR)؛ برای جلوگیری از تعقیب قیمت باید اصلاح کم‌عمق یا تثبیت نزدیک‌تر به EMA20 رخ دهد.`
        : 'برای ورود در ادامه روند، تثبیت قیمت بالای EMA20، هم‌جهتی میانگین‌ها و روند صعودی لازم است.',
  });

  const entryScenarios = [supportPlan, breakoutPlan, continuationPlan];
  const entryPoint = supportEntry;
  const entry = supportPrice ?? current;
  const supportForStop = supports.find(z => num(z.price) !== null && num(z.price) < entry);
  const legacyStop = supportForStop
    ? Math.round((num(supportForStop.lower) ?? num(supportForStop.price)) - Math.max((atr ?? entry * 0.02) * 0.5, entry * 0.01))
    : (entry !== null && atr !== null ? Math.round(entry - atr * 1.5) : null);
  const legacyTarget = num(levels.targets?.target1);
  const legacyRisk = legacyStop !== null && entry !== null ? entry - legacyStop : null;
  const legacyReward = legacyTarget !== null && entry !== null ? legacyTarget - entry : null;
  const riskReward = legacyRisk > 0 && legacyReward > 0 ? Number((legacyReward / legacyRisk).toFixed(2)) : null;

  let entryStatus = 'unavailable', entryDistancePercent = null, entryDistanceLimit = null;
  if (current !== null && entryPoint) {
    const lower = num(entryPoint.zone?.lower) ?? entry;
    const upper = num(entryPoint.zone?.upper) ?? entry;
    const tolerance = Math.max((atr ?? current * 0.015) * 1.5, current * 0.02);
    entryDistanceLimit = Number((tolerance / current * 100).toFixed(2));
    if (current < lower) {
      entryStatus = 'broken';
      entryDistancePercent = Number(((lower - current) / current * 100).toFixed(2));
    } else if (current <= upper) {
      entryStatus = 'in_zone';
      entryDistancePercent = 0;
    } else {
      const distance = current - upper;
      entryDistancePercent = Number((distance / current * 100).toFixed(2));
      entryStatus = distance <= tolerance ? 'near_zone' : 'too_far';
    }
  }

  // Evaluate a fresh trade opened at the live price with its own volatility/
  // structure stop. Never reuse the deeper pullback stop for this calculation.
  const currentStop = current !== null && atr !== null
    ? Math.round(Math.max(current - atr * 1.5, (ema20 !== null && ema20 < current ? ema20 - atr * 0.25 : current - atr * 1.5)))
    : null;
  const currentTarget = current !== null ? targetForRisk(current, currentStop) : null;
  const currentRisk = current !== null && currentStop !== null ? current - currentStop : null;
  const currentReward = currentTarget !== null && current !== null ? currentTarget - current : null;
  const currentPriceRiskReward = currentRisk > 0 && currentReward > 0
    ? Number((currentReward / currentRisk).toFixed(2))
    : null;

  const riskWarnings = [];
  if (supportPlan.riskReward === null) {
    riskWarnings.push('نسبت سود به زیان سناریوی خرید روی حمایت قابل محاسبه نیست؛ حد ورود، حد ضرر یا هدف معتبر این سناریو در دسترس نیست.');
  } else if (supportPlan.riskReward < 1.5) {
    riskWarnings.push('نسبت سود به زیان سناریوی خرید روی حمایت کمتر از حداقل ۱٫۵ است.');
  }
  if (entryStatus === 'broken') riskWarnings.push('قیمت فعلی به زیر کف محدوده حمایت شکسته است؛ تا بازپس‌گیری محدوده و تأیید حمایت، ورود مجاز نیست.');
  if (entryStatus === 'too_far') riskWarnings.push('قیمت فعلی از محدوده خرید روی حمایت دور شده است؛ تعقیب قیمت بدون تأیید مستقل سناریوی شکست یا ادامه روند توصیه نمی‌شود.');
  if (currentPriceRiskReward === null || currentPriceRiskReward < 1.5) riskWarnings.push('نسبت سود به زیان خرید در قیمت جاری کمتر از حداقل ۱٫۵ است؛ برای خرید در نرخ جاری باید منتظر اصلاح حد ضرر/هدف یا تأیید سناریوی مناسب ماند.');

  const exitPoints = (levels.targetDetails || []).map((x, i) => ({
    price: x.price, reason: x.reason, zone: x.zone,
    suggestedAction: i === 0 ? 'خروج پله‌ای اول / ذخیره بخشی از سود' : 'بررسی خروج پله‌ای بعدی',
  }));
  return {
    entryPoints: levels.entryPoints, entryScenarios,
    exitPoints, stopLoss: legacyStop, targets: levels.targets,
    riskReward, riskAmount: legacyRisk, rewardAmount: legacyReward,
    currentPriceStopLoss: currentStop, currentPriceTarget: currentTarget,
    currentPriceRiskReward, entryStatus, entryDistancePercent, entryDistanceLimit,
    rsi: num(result.indicators?.rsi),
    atrPercent: current > 0 && atr !== null ? Number((atr / current * 100).toFixed(2)) : null,
    riskWarnings,
  };
}
function formatPrice(value) {
  const n = num(value);
  return n === null ? 'نامشخص' : n.toLocaleString('fa-IR', { maximumFractionDigits: 2 });
}

function formatNumber(value, digits = 2) {
  const n = num(value);
  return n === null ? 'نامشخص' : n.toLocaleString('fa-IR', { maximumFractionDigits: digits });
}

function buildAdvancedTechnicalExplanation(result, candles, liveCurrentPrice = null) {
  const indicators = result?.indicators || {};
  const completedClose = num(candles?.[candles.length - 1]?.close);
  const livePrice = num(liveCurrentPrice);
  const comparisonPrice = completedClose ?? livePrice;
  const lines = ['تحلیل تکنیکال نمودار', ''];

  if (livePrice !== null) lines.push('قیمت جاری بازار: ' + formatPrice(livePrice));
  if (completedClose !== null) lines.push('آخرین قیمت پایانی کندل معتبر: ' + formatPrice(completedClose));

  const movingParts = [];
  for (const [label, value] of [['SMA20', indicators.sma20], ['SMA50', indicators.sma50], ['EMA20', indicators.ema20], ['EMA50', indicators.ema50]]) {
    const n = num(value);
    if (n !== null) movingParts.push(label + '=' + formatPrice(n) + (comparisonPrice !== null ? (comparisonPrice > n ? '؛ قیمت پایانی کندل بالاتر از میانگین است' : '؛ قیمت پایانی کندل پایین‌تر از میانگین است') : ''));
  }
  if (movingParts.length) {
    lines.push('میانگین‌های متحرک');
    lines.push(`• ${movingParts.join('\n• ')}`);
    lines.push('');
  }

  const rsi = num(indicators.rsi);
  if (rsi !== null) {
    const state = rsi >= 70 ? 'اشباع خرید' : rsi <= 30 ? 'اشباع فروش' : rsi >= 50 ? 'متمایل به قدرت خرید' : 'متمایل به قدرت فروش';
    lines.push('شاخص قدرت نسبی (RSI)');
    lines.push(`• RSI(14): ${formatNumber(rsi)}`);
    lines.push(`• وضعیت: ${state}`);
    lines.push('');
  }

  if (indicators.macd) {
    const m = indicators.macd;
    const parts = [];
    if (num(m.line) !== null) parts.push(`خط MACD=${formatNumber(m.line)}`);
    if (num(m.signal) !== null) parts.push(`خط سیگنال=${formatNumber(m.signal)}`);
    if (num(m.histogram) !== null) parts.push(`هیستوگرام=${formatNumber(m.histogram)}`);
    if (m.crossover && m.crossover !== 'نامشخص') parts.push(`کراس=${m.crossover}`);
    if (parts.length) {
      lines.push('MACD');
      lines.push(`• ${parts.join('\n• ')}`);
      lines.push('');
    }
  }

  if (indicators.bollinger) {
    const bb = indicators.bollinger;
    const parts = [];
    if (num(bb.upper) !== null) parts.push(`باند بالا=${formatPrice(bb.upper)}`);
    if (num(bb.middle) !== null) parts.push(`باند میانی=${formatPrice(bb.middle)}`);
    if (num(bb.lower) !== null) parts.push(`باند پایین=${formatPrice(bb.lower)}`);
    if (indicators.bollingerPosition) parts.push(`موقعیت قیمت: ${indicators.bollingerPosition}`);
    if (parts.length) {
      lines.push('باندهای بولینگر');
      lines.push(`• ${parts.join('\n• ')}`);
      lines.push('');
    }
  }

  const atr = num(indicators.atr14);
  if (atr !== null) {
    const pct = comparisonPrice && comparisonPrice > 0 ? (atr / comparisonPrice) * 100 : null;
    lines.push('نوسان‌پذیری (ATR)');
    lines.push(`• ATR(14): ${formatPrice(atr)}`);
    if (pct !== null) lines.push(`• نسبت ATR به قیمت: حدود ${formatNumber(pct)}٪`);
    lines.push('• کاربرد: سنجش دامنه نوسان و فاصله‌گذاری منطقی حد ضرر و اهداف');
    lines.push('');
  }

  if (indicators.volume) {
    const v = indicators.volume;
    lines.push('حجم معاملات');
    lines.push(`• حجم فعلی: ${formatNumber(v.current, 0)}`);
    lines.push(`• میانگین ۲۰ روزه: ${formatNumber(v.average, 0)}`);
    lines.push(`• وضعیت حجم: ${v.status || 'نامشخص'}`);
    lines.push('');
  }

  const support = num(result?.supportResistance?.support);
  const resistance = num(result?.supportResistance?.resistance);
  if (support !== null || resistance !== null) {
    lines.push('حمایت و مقاومت');
    if (support !== null) lines.push(`• حمایت اصلی: ${formatPrice(support)}`);
    if (resistance !== null) lines.push(`• مقاومت اصلی: ${formatPrice(resistance)}`);
    lines.push('');
  }

  if (Array.isArray(result?.reasons) && result.reasons.length) {
    lines.push('جمع‌بندی سیگنال‌های تکنیکال');
    result.reasons.forEach((reason) => lines.push(`• ${String(reason).replace(/[؛؛]+$/g, '').trim()}`));
    lines.push('');
  }
  if (Array.isArray(result?.riskWarnings) && result.riskWarnings.length) {
    lines.push('هشدارهای تکنیکال');
    result.riskWarnings.forEach((warning) => lines.push(`• ${String(warning).replace(/[؛؛]+$/g, '').trim()}`));
    lines.push('');
  }
  lines.push('نتیجه نهایی تکنیکال');
  lines.push(`• امتیاز تکنیکال: ${formatNumber(result?.score, 0)} از ۱۰۰`);
  lines.push(`• روند تکنیکال: ${result?.trend || 'خنثی'}`);
  lines.push(`• کیفیت اندیکاتورها: ${result?.indicatorQuality || 'نامشخص'}`);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
function buildOverallRiskAssessment({ technicalScore, fundamentalScore, technicalTrend, sentiment, fundamentalAvailable, dataQuality }) {
  const tech = num(technicalScore);
  const fund = fundamentalAvailable === true ? num(fundamentalScore) : null;
  const coverage = num(dataQuality?.coverageRatio);
  const reasons = [];
  const severeFactors = [
    tech !== null && tech < 30,
    fund !== null && fund < 30,
    technicalTrend === 'نزولی' && sentiment === 'منفی',
    coverage !== null && coverage < 0.6,
  ].filter(Boolean).length;
  const moderateFactors = [
    tech !== null && tech < 50,
    fund !== null && fund < 45,
    technicalTrend === 'نزولی',
    sentiment === 'منفی',
    coverage !== null && coverage < 0.8,
    !fundamentalAvailable,
  ].filter(Boolean).length;

  if (tech === null) {
    reasons.push({ title: 'امتیاز تکنیکال نامشخص', description: 'امتیاز تکنیکال معتبر برای ارزیابی ریسک کلی در دسترس نیست.', value: null, severity: 'warning' });
  } else if (tech < 30) {
    reasons.push({ title: 'ضعف شدید تکنیکال', description: 'امتیاز تکنیکال کمتر از ۳۰ است و ضعف قابل‌توجه ساختار نمودار را نشان می‌دهد.', value: tech, severity: 'high' });
  } else if (tech < 50) {
    reasons.push({ title: 'قدرت تکنیکال پایین', description: 'امتیاز تکنیکال کمتر از ۵۰ است و قدرت روند/اندیکاتورها محدود است.', value: tech, severity: 'medium' });
  } else if (tech >= 70) {
    reasons.push({ title: 'وضعیت تکنیکال مطلوب', description: 'امتیاز تکنیکال ۷۰ یا بیشتر است و عامل کاهنده ریسک محسوب می‌شود.', value: tech, severity: 'positive' });
  }

  if (!fundamentalAvailable || fund === null) {
    reasons.push({ title: 'نبود امتیاز بنیادی معتبر', description: 'گزارش یا امتیاز بنیادی معتبر برای این نماد در محاسبه ریسک تأیید نشده است؛ بنابراین ارزیابی بنیادی قطعی نیست.', value: null, severity: 'warning' });
  } else if (fund < 30) {
    reasons.push({ title: 'ضعف شدید بنیادی', description: 'امتیاز بنیادی کمتر از ۳۰ است و ریسک بنیادی بالایی ایجاد می‌کند.', value: fund, severity: 'high' });
  } else if (fund < 45) {
    reasons.push({ title: 'ضعف بنیادی', description: 'امتیاز بنیادی کمتر از ۴۵ است و نیاز به احتیاط دارد.', value: fund, severity: 'medium' });
  } else if (fund >= 60) {
    reasons.push({ title: 'وضعیت بنیادی قابل‌قبول', description: 'امتیاز بنیادی ۶۰ یا بیشتر است و عامل کاهنده ریسک محسوب می‌شود.', value: fund, severity: 'positive' });
  }

  if (technicalTrend === 'نزولی' && sentiment === 'منفی') {
    reasons.push({ title: 'هم‌جهتی روند و احساس منفی بازار', description: 'روند تکنیکال نزولی است و احساس بازار نیز منفی گزارش شده؛ هم‌زمانی این دو عامل ریسک کلی را تشدید می‌کند.', value: 'روند نزولی؛ احساس منفی', severity: 'high' });
  } else if (technicalTrend === 'نزولی') {
    reasons.push({ title: 'روند تکنیکال نزولی', description: 'جهت روند تکنیکال نزولی است و فشار روندی ریسک سهم را افزایش می‌دهد.', value: technicalTrend, severity: 'medium' });
  }

  if (sentiment === 'منفی' && technicalTrend !== 'نزولی') {
    reasons.push({ title: 'احساس منفی بازار', description: 'شرایط معاملات/جریان بازار منفی است؛ این عامل به‌تنهایی به معنی نزولی بودن روند میان‌مدت نیست.', value: sentiment, severity: 'medium' });
  }

  if (coverage !== null && coverage < 0.6) {
    reasons.push({ title: 'پوشش ضعیف داده', description: 'کمتر از ۶۰٪ تاریخچه خام به کندل معتبر تبدیل شده است؛ اطمینان به ارزیابی کاهش می‌یابد.', value: Number((coverage * 100).toFixed(1)), severity: 'high' });
  } else if (coverage !== null && coverage < 0.8) {
    reasons.push({ title: 'پوشش داده کمتر از حد مطلوب', description: 'پوشش کندل معتبر کمتر از ۸۰٪ است و کیفیت داده نیازمند احتیاط است.', value: Number((coverage * 100).toFixed(1)), severity: 'medium' });
  }

  let level = 'متوسط';
  if (severeFactors >= 2 || (severeFactors >= 1 && moderateFactors >= 3)) level = 'زیاد';
  else if (moderateFactors === 0 && tech !== null && tech >= 70 && (fund === null || fund >= 60)) level = 'کم';

  if (reasons.length === 0) {
    reasons.push({ title: 'نبود عامل ریسک برجسته', description: 'در شاخص‌های بررسی‌شده عامل هشداردهنده برجسته‌ای ثبت نشده، اما شواهد برای طبقه‌بندی ریسک پایین کافی نیست.', value: null, severity: 'neutral' });
  }
  return { level, reasons };
}

function buildEntryRiskAssessment(signals = {}) {
  const rr = num(signals.currentPriceRiskReward);
  const rsi = num(signals.rsi);
  const atrPercent = num(signals.atrPercent);
  const status = signals.entryStatus;
  const distance = num(signals.entryDistancePercent);
  const limit = num(signals.entryDistanceLimit);
  const scenarios = Array.isArray(signals.entryScenarios) ? signals.entryScenarios : [];
  const eligible = scenarios.filter(x => x && x.eligible === true && num(x.riskReward) !== null);
  const bestEligible = eligible.sort((x, y) => num(y.riskReward) - num(x.riskReward))[0] || null;
  const confirmedButIneligible = scenarios.find(x => x && x.trigger === 'confirmed' && x.eligible !== true) || null;
  const reasons = [];

  if (bestEligible) {
    reasons.push({
      title: 'سناریوی ورود تأییدشده',
      description: `سناریوی «${bestEligible.title}» با حد ضرر و هدف مستقل، شرایط ورود و نسبت سود به زیان قابل‌قبول دارد.`,
      value: `نسبت سود به زیان ${formatNumber(bestEligible.riskReward)}`,
      severity: 'positive',
    });
    if (status === 'too_far') {
      reasons.push({
        title: 'فاصله از حمایت؛ نه رد سناریوی روند',
        description: 'قیمت از محدوده خرید روی حمایت دور است، اما سناریوی مستقل شکست/ادامه روند تأیید شده است؛ فاصله از حمایت به‌تنهایی ریسک این سناریو را زیاد نمی‌کند.',
        value: distance === null ? null : `${formatNumber(distance)}٪ فاصله از حمایت`,
        severity: 'neutral',
      });
    }
  } else if (status === 'broken') {
    reasons.push({ title: 'شکست محدوده ورود حمایتی', description: 'قیمت از کف محدوده حمایت عبور کرده است؛ سناریوی خرید روی حمایت تا بازپس‌گیری محدوده و تأیید مجدد معتبر نیست.', value: distance === null ? null : `${formatNumber(distance)}٪ فاصله از کف محدوده`, severity: 'high' });
  } else if (status === 'too_far') {
    const scenarioExplanation = confirmedButIneligible
      ? (num(confirmedButIneligible.riskReward) === null
        ? `محرک سناریوی «${confirmedButIneligible.title}» تأیید شده، اما حد ضرر یا هدف معتبر برای محاسبه نسبت سود به زیان در دسترس نیست؛ بنابراین ورود هنوز مجاز نیست.`
        : `محرک سناریوی «${confirmedButIneligible.title}» تأیید شده، اما نسبت سود به زیان ${formatNumber(confirmedButIneligible.riskReward)} و کمتر از حداقل معیار ۱٫۵ است؛ بنابراین ورود هنوز مجاز نیست.`)
      : 'قیمت جاری از محدوده خرید روی حمایت دور شده و هنوز محرک سناریوی شکست یا ادامه روند تأیید نشده است؛ تعقیب قیمت توصیه نمی‌شود.';
    reasons.push({ title: confirmedButIneligible ? 'محرک تأیید شده؛ نسبت سود به زیان ناکافی' : 'فاصله زیاد از محدوده ورود حمایتی', description: `قیمت جاری از محدوده ورود حمایتی دور است. ${scenarioExplanation}`, value: distance === null ? null : `${formatNumber(distance)}٪ فاصله؛ حد مجاز ${formatNumber(limit)}٪`, severity: 'high' });
  } else if (status === 'in_zone') {
    reasons.push({ title: 'قیمت داخل محدوده ورود حمایتی', description: 'قیمت جاری در محدوده ورود محاسبه‌شده قرار دارد؛ واکنش مثبت قیمت همچنان باید تأیید شود.', value: 'داخل محدوده', severity: 'positive' });
  } else if (status === 'near_zone') {
    reasons.push({ title: 'قیمت نزدیک محدوده ورود حمایتی', description: 'قیمت کمی بالاتر از محدوده ورود است و هنوز در فاصله مجاز ارزیابی می‌شود؛ ورود نیازمند تأیید رفتار قیمت است.', value: distance === null ? null : `${formatNumber(distance)}٪ فاصله؛ حد مجاز ${formatNumber(limit)}٪`, severity: 'medium' });
  } else {
    reasons.push({ title: 'محدوده ورود نامشخص', description: 'محدوده ورود معتبر در دسترس نیست؛ بنابراین ریسک خرید در قیمت فعلی با اطمینان کافی قابل سنجش نیست.', value: null, severity: 'warning' });
  }

  if (rr === null) {
    reasons.push({ title: 'نسبت سود به زیان خرید جاری نامشخص', description: 'هدف و حد ضرر مستقل برای خرید در قیمت جاری هم‌زمان در دسترس نیستند.', value: null, severity: 'warning' });
  } else if (rr < 1) {
    reasons.push({ title: 'نسبت سود به زیان خرید جاری نامطلوب', description: 'سود بالقوه تا هدف اول کمتر از زیان بالقوه تا حد ضرر مستقل خرید جاری است.', value: rr, severity: 'high' });
  } else if (rr < 1.5) {
    reasons.push({ title: 'نسبت سود به زیان خرید جاری پایین‌تر از معیار', description: 'نسبت سود بالقوه به زیان بالقوه کمتر از حداقل معیار ۱٫۵ است.', value: rr, severity: 'high' });
  } else {
    reasons.push({ title: 'نسبت سود به زیان خرید جاری مناسب', description: 'بازده بالقوه تا هدف اول دست‌کم ۱٫۵ برابر زیان بالقوه با حد ضرر مستقل خرید جاری است.', value: rr, severity: 'positive' });
  }

  let level = 'متوسط';
  if (bestEligible && rr !== null && rr >= 1.5) level = 'کم';
  else if (!bestEligible && (status === 'broken' || status === 'too_far' || (rr !== null && rr < 1))) level = 'زیاد';
  else if (!bestEligible && status === 'in_zone' && rr !== null && rr >= 1.5) level = 'کم';

  const blockingReasons = [];
  if (rsi !== null && rsi >= 80) {
    reasons.push({ title: 'اشباع خرید شدید', description: 'RSI به ۸۰ یا بالاتر رسیده است؛ احتمال اصلاح یا برگشت در ورود تعقیبی افزایش می‌یابد. این عامل به‌تنهایی هشدار ریسک است و فقط در شدت بسیار بالا یا همراهی با نوسان شدید، مانع قطعی ورود می‌شود.', value: rsi, severity: 'high' });
    level = 'زیاد';
  } else if (rsi !== null && rsi >= 70) {
    reasons.push({ title: 'ورود در محدوده اشباع خرید', description: 'RSI بالاتر از ۷۰ است؛ ورود پس از اصلاح یا تثبیت و تأیید مجدد بررسی شود.', value: rsi, severity: 'medium' });
    if (level === 'کم') level = 'متوسط';
  }
  if (atrPercent !== null && atrPercent >= 6) {
    reasons.push({ title: 'نوسان‌پذیری روزانه بالا', description: 'نسبت ATR به قیمت ۶٪ یا بیشتر است؛ دامنه نوسان و احتمال فعال‌شدن حد ضرر کوتاه‌مدت بالاست. این عامل به‌تنهایی هشدار ریسک است، مگر آنکه شدت آن بسیار بالا یا با اشباع خرید شدید همراه باشد.', value: atrPercent, severity: 'high' });
    level = 'زیاد';
  } else if (atrPercent !== null && atrPercent >= 4) {
    reasons.push({ title: 'نوسان‌پذیری بالاتر از معمول', description: 'نسبت ATR به قیمت حداقل ۴٪ است؛ اندازه موقعیت و فاصله حد ضرر باید با دامنه نوسان هماهنگ شود.', value: atrPercent, severity: 'medium' });
    if (level === 'کم') level = 'متوسط';
  }

  // Risk severity and a hard entry veto are deliberately separate. One
  // elevated indicator raises the risk label; blocking requires an extreme
  // condition or two concurrent severe conditions.
  if (rsi !== null && rsi >= 85) blockingReasons.push('RSI به ۸۵ یا بالاتر رسیده و ورود تعقیبی در وضعیت اشباع بسیار شدید قرار دارد.');
  if (atrPercent !== null && atrPercent >= 8) blockingReasons.push('نسبت ATR به قیمت به ۸٪ یا بیشتر رسیده و نوسان برای ورود فعلی بیش از حد بالاست.');
  if (rsi !== null && rsi >= 80 && atrPercent !== null && atrPercent >= 6) {
    blockingReasons.push('اشباع خرید شدید و نوسان‌پذیری بالا هم‌زمان مشاهده شده‌اند؛ ورود تا کاهش هم‌زمان این ریسک‌ها مسدود است.');
  }
  if (blockingReasons.length) {
    reasons.push({
      title: 'مانع قطعی ورود',
      description: blockingReasons.join(' '),
      value: null,
      severity: 'high',
    });
  }
  return { level, reasons, blocksEntry: blockingReasons.length > 0, blockingReasons };
}
function combineAnalysisDecision({ technicalScore, fundamentalScore, technicalTrend, sentiment, fundamentalAvailable, dataQuality }) {
  const hasFundamental = num(fundamentalScore) !== null && fundamentalAvailable === true;
  const tech = Math.max(0, Math.min(100, num(technicalScore) ?? 50));
  const fund = hasFundamental ? Math.max(0, Math.min(100, num(fundamentalScore))) : null;
  const compositeScore = fund === null ? tech : (tech * 0.65) + (fund * 0.35);

  let recommendationFa = 'نگهداری';
  if (compositeScore >= 75) recommendationFa = 'خرید قوی';
  else if (compositeScore >= 60) recommendationFa = 'خرید';
  else if (compositeScore <= 25) recommendationFa = 'فروش قوی';
  else if (compositeScore <= 40) recommendationFa = 'فروش';

  const warnings = [];
  if (fund !== null && fund < 40) warnings.push('امتیاز بنیادی پایین است.');
  if (fund === null) warnings.push('امتیاز بنیادی عددی معتبر در دسترس نیست؛ جمع‌بندی فعلی بر مبنای تحلیل تکنیکال انجام شده است.');
  if (technicalTrend === 'نزولی') warnings.push('روند تکنیکال نزولی است.');
  if (sentiment === 'منفی') warnings.push('احساس بازار منفی است.');

  const riskAssessment = buildOverallRiskAssessment({
    technicalScore: tech, fundamentalScore: fund, technicalTrend, sentiment,
    fundamentalAvailable: hasFundamental, dataQuality,
  });
  let compositeTrend = technicalTrend || 'خنثی';
  if (technicalTrend === 'صعودی' && sentiment === 'مثبت') compositeTrend = 'صعودی';
  else if (technicalTrend === 'نزولی' && sentiment === 'منفی') compositeTrend = 'نزولی';
  else if (technicalTrend === 'خنثی') compositeTrend = sentiment || 'خنثی';

  return {
    hasFundamental,
    compositeScore,
    recommendationFa,
    recommendation: ['خرید', 'خرید قوی'].includes(recommendationFa) ? 'BUY' : ['فروش', 'فروش قوی'].includes(recommendationFa) ? 'SELL' : 'HOLD',
    riskLevel: riskAssessment.level,
    riskReasons: riskAssessment.reasons,
    compositeTrend,
    decisionBasis: hasFundamental ? 'جمع‌بندی ترکیبی ۶۵٪ تکنیکال و ۳۵٪ بنیادی' : 'جمع‌بندی تکنیکال؛ امتیاز بنیادی عددی معتبر در دسترس نبود',
    riskWarnings: warnings
  };
}

async function analyzeStock(params = {}) {
  const symbol = String(params.symbol || params.stock || '').trim();
  if (!symbol) throw Object.assign(new Error('نماد سهم برای تحلیل مشخص نیست.'), { statusCode: 400, code: 'SYMBOL_REQUIRED' });

  const historyCount = Math.max(50, Math.min(500, Number(params.historyCount ?? params.dailyCount ?? 50)));

  // /api/analyze/stock calls this service directly, without the controller
  // context. Therefore Fundamental data must be resolved here when the caller
  // has not already supplied it. This keeps every deterministic entry point
  // independent of AI and guarantees the CODAL score is carried into the
  // final response instead of falling back to zero.
  // The /api/analyze/stock route is a public deterministic entry point and
  // must never inherit a cached/legacy Fundamental object from another
  // analysis context. Even a legacy object marked "calculated" can contain
  // score=0 and the old insufficient-data explanation. Always resolve the
  // canonical CODAL Fundamental result here, then pass that exact result to
  // the market-data provider so the score and explanation come from the same
  // calculation.
  const fundamentalResult = await provider.getFundamentalData(symbol);
  const fundamentalAnalysis = fundamentalResult && fundamentalResult.analysis
    ? fundamentalResult.analysis
    : null;
  const fundamentalData = fundamentalResult && fundamentalResult.data
    ? fundamentalResult.data
    : null;

  const data = await provider.getMarketData(symbol, {
    historyCount,
    // Reuse the Fundamental result already resolved above. This prevents a
    // second CODAL fetch from producing a different/stale result.
    fundamentalAnalysis,
    fundamentalData,
  });
  if (!data.dataQuality?.deterministicReady) {
    throw Object.assign(new Error('تاریخچه معتبر برای تحلیل تکنیکال کافی نیست.'), { statusCode: 422, code: 'INSUFFICIENT_VALID_HISTORY', dataQuality: data.dataQuality, source: data.sources });
  }

  const marketData = buildMarketData(data);
  const analysisCandles = buildCompletedAnalysisCandles(data.candles, marketData);
  const cacheResult = await getCachedTechnicalAnalysis({
    symbol,
    candles: analysisCandles,
    historyCount,
    lookback: params.lookback,
    rsiPeriod: params.rsiPeriod,
    getSnapshot: sharedMarket.getActiveTechnicalSnapshot,
  });
  const result = cacheResult.analysis || technical.analyze(analysisCandles, {
    lookback: params.lookback === undefined ? undefined : Number(params.lookback),
    rsiPeriod: params.rsiPeriod === undefined ? undefined : Number(params.rsiPeriod),
  });
  result.supportResistance = technical.supportResistance(analysisCandles, 60, { atr: result.indicators?.atr14 });
  const warning = qualityWarning(data.dataQuality);

  // Resolve the canonical Fundamental result before composing the final decision.
  // These values used to be declared after combineAnalysisDecision(), which caused
  // a Temporal Dead Zone ReferenceError at runtime and aborted deterministic analysis.
  const fundamental = (
    data.fundamentalAnalysis &&
    typeof data.fundamentalAnalysis === 'object'
  ) ? data.fundamentalAnalysis : {
    available: false,
    score: null,
    scoreStatus: 'unavailable',
    scoreCoverage: 0,
    reason: 'برای محاسبه امتیاز بنیادی، داده عددی معتبر از صورت‌های مالی CODAL در دسترس نیست.'
  };
  // Preserve an unavailable score as null; Number(null) would incorrectly become 0.
  const fundamentalScore = fundamental.score === null || fundamental.score === undefined
    ? null
    : num(fundamental.score);
  const fundamentalReason = String(
    fundamental.reason ||
    'برای محاسبه امتیاز بنیادی، داده عددی معتبر از صورت‌های مالی CODAL در دسترس نیست.'
  );
  const fundamentalAvailable =
    fundamental.available === true &&
    fundamental.scoreStatus === 'calculated' &&
    fundamentalScore !== null;

  const sentimentForDecision = deriveSentiment(marketData);
  const decision = combineAnalysisDecision({
    technicalScore: num(result.score) ?? 0,
    fundamentalScore,
    technicalTrend: result.trend || 'خنثی',
    sentiment: sentimentForDecision,
    fundamentalAvailable,
    dataQuality: data.dataQuality,
  });
  const signals = buildSignals({ ...result, currentPrice: marketData.currentPrice, recommendation: decision.recommendationFa }, analysisCandles);
  const signalWarnings = signals.riskWarnings || [];
  const confirmedScenario = (signals.entryScenarios || []).some(x => x.eligible === true);
  const entryRiskAssessment = buildEntryRiskAssessment(signals);
  const entryRiskLevel = entryRiskAssessment.level;
  if (!confirmedScenario && ['خرید', 'خرید قوی'].includes(decision.recommendationFa)) {
    decision.recommendationFa = 'نگهداری';
    decision.recommendation = 'HOLD';
    const entryGateReason = 'پیشنهاد خرید صادر نشد؛ محرک ورود هیچ‌یک از سناریوهای حمایت، شکست مقاومت یا ادامه روند هنوز تأیید نشده است. نسبت سود به زیان برنامه‌ریزی‌شده به‌تنهایی جایگزین تأیید محرک ورود نیست.';
    if (!decision.riskWarnings.includes(entryGateReason)) decision.riskWarnings.push(entryGateReason);
  }
  const riskBlocksEntry = entryRiskAssessment.blocksEntry === true;
  if (riskBlocksEntry && ['خرید', 'خرید قوی'].includes(decision.recommendationFa)) {
    decision.recommendationFa = 'نگهداری';
    decision.recommendation = 'HOLD';
    const highRiskGateReason = 'پیشنهاد خرید به‌دلیل وجود مانع قطعی ریسک ورود به نگهداری تغییر یافت؛ جزئیات عامل مسدودکننده در بخش ریسک ورود نمایش داده شده است.';
    if (!decision.riskWarnings.includes(highRiskGateReason)) decision.riskWarnings.push(highRiskGateReason);
  }
  const entryScenarios = signals.entryScenarios || [];
  const technicalConfirmedScenarioCount = entryScenarios.filter(x => x.technicalConfirmed === true).length;
  const technicallyEligibleScenarioCount = entryScenarios.filter(x => x.entryAllowed === true).length;
  const entryAllowedScenarioCount = riskBlocksEntry ? 0 : technicallyEligibleScenarioCount;
  const entryScenarioAssessment = {
    technicalConfirmedScenarioCount,
    entryAllowedScenarioCount,
    riskBlocksEntry,
    riskBlockingReasons: entryRiskAssessment.blockingReasons || [],
    status: entryAllowedScenarioCount > 0
      ? 'entry_allowed'
      : (technicalConfirmedScenarioCount > 0 || technicallyEligibleScenarioCount > 0)
        ? 'confirmed_but_blocked'
        : 'awaiting_confirmation'
  };
  const technicalScore = num(result.score) ?? 0;
  const trendLabels = deriveTrendLabels(analysisCandles, result.indicators || {});
  const sentiment = deriveSentiment(marketData);
  const advancedTechnicalExplanation = buildAdvancedTechnicalExplanation(result, analysisCandles, marketData.currentPrice);
  const summary = [
    `جمع‌بندی نهایی نماد بر اساس ${decision.decisionBasis} انجام شد.`,
    `پیشنهاد نهایی: ${decision.recommendationFa}؛ امتیاز ترکیبی: ${formatNumber(decision.compositeScore, 0)} از ۱۰۰.`,
    `امتیاز تکنیکال: ${formatNumber(technicalScore, 0)}؛ امتیاز بنیادی: ${fundamentalScore !== null ? formatNumber(fundamentalScore, 0) : 'نامشخص'}.`,
    `روند تکنیکال: ${result.trend || 'خنثی'}؛ احساس بازار: ${sentiment}؛ روند جمع‌بندی: ${decision.compositeTrend}.`,
    `سطوح کلیدی، نقاط ورود و خروج بر پایه ساختار نمودار و نتیجه جمع‌بندی نهایی تعیین شده‌اند.`
  ];
  if (decision.riskWarnings.length) summary.push(`ریسک: ${decision.riskLevel}؛ ${decision.riskWarnings.join(' ')}`);
  if (warning) summary.push(warning);

  return {
    success: true,
    symbol: data.symbol,
    recommendation: decision.recommendation,
    recommendationFa: decision.recommendationFa,
    sentiment,
    shortTermTrend: trendLabels.shortTermTrend,
    mediumTermTrend: trendLabels.mediumTermTrend,
    shortTermChangePercent: trendLabels.shortTermChangePercent,
    mediumTermChangePercent: trendLabels.mediumTermChangePercent,
    currentPrice: marketData.currentPrice,
    closingPrice: marketData.closingPrice,
    score: technicalScore,
    confidence: Math.max(0, Math.min(100, decision.compositeScore)),
    trend: decision.compositeTrend,
    riskLevel: decision.riskLevel,
    entryRiskLevel,
    entryRiskReasons: entryRiskAssessment.reasons,
    entryScenarioAssessment,
    riskReasons: decision.riskReasons,
    summary: summary.join(' '),
    technicalAnalysis: advancedTechnicalExplanation,
    technicalExplanation: advancedTechnicalExplanation,
    compositeScore: decision.compositeScore,
    decisionBasis: decision.decisionBasis,
    // Canonical Fundamental payload. Do not flatten this object to a string:
    // the frontend and history layer use score/status/reason from this exact result.
    fundamentalAnalysis: fundamental,
    fundamentalAvailable,
    // Backward-compatible scalar aliases derived from the canonical object above.
    fundamentalScore,
    fundamentalReason,
    scores: { fundamentalScore, technicalScore },
    signals,
    entryPoints: signals.entryPoints,
    exitPoints: signals.exitPoints,
    stopLoss: signals.stopLoss,
    targets: signals.targets,
    currentPriceRiskReward: signals.currentPriceRiskReward,
    currentPriceStopLoss: signals.currentPriceStopLoss,
    currentPriceTarget: signals.currentPriceTarget,
    entryScenarios: signals.entryScenarios,
    entryScenarioAssessment,
    entryStatus: signals.entryStatus,
    entryDistancePercent: signals.entryDistancePercent,
    marketData,
    marketMetrics: marketData.marketMetrics,
    dailySummary: marketData.dailySummary,
    adjustedDailyCandle: marketData.adjustedDailyCandle,
    adjustedHistoryQuality: marketData.adjustedHistoryQuality,
    indicators: result.indicators,
    // This is the raw-candle cache diagnostic. It is intentionally separate
    // from technicalCache above, which describes cached indicator calculations.
    technicalHistoryCache: {
      source: data.sources?.history || 'unknown',
      cacheHit: data.meta?.history?.cacheHit === true,
      centralSupplementAttempted: data.meta?.history?.centralSupplementAttempted === true,
      candleCount: data.candles.length,
    },
    technicalCache: {
      used: !!cacheResult.analysis,
      reason: cacheResult.reason,
      versionId: cacheResult.versionId || null,
      calculatedAt: cacheResult.calculatedAt || null,
    },
    supportResistance: result.supportResistance,
    riskWarnings: [...(result.riskWarnings || []), ...decision.riskWarnings, ...signalWarnings],
    dataQualityWarnings: warning ? [warning] : [],
    reasons: result.reasons || [],
    scoreBreakdown: result.scoreBreakdown || [],
    indicatorQuality: result.indicatorQuality || 'نامشخص',
    deterministic: true,
    engine: { name: 'deterministic-technical-analysis', version: result.version || '1.2.0', deterministic: true },
    dataQuality: data.dataQuality,
    source: data.sources,
    fetchedAt: data.fetchedAt,
    fundamentalMeta: data.meta?.fundamentalAnalysis || null,
    priceHistory: { daily: data.candles, adjustedDaily: marketData.adjustedDailyCandles, weekly: [] },
    analysisDate: data.fetchedAt || new Date().toISOString(),
  };
}

module.exports = { analyzeStock, deriveMultiLevels, buildSignals, assessExecutableEntry, buildEntryRiskAssessment, buildAdvancedTechnicalExplanation, buildCompletedAnalysisCandles, buildMarketData };
