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
  const closingPrice = first(market.closingPrice, market.closePrice, market.pClosing, market.pc, market.close, market.price?.closing);
  const lastTradedPrice = first(market.lastPrice, market.lastTradedPrice, market.pDrCotVal, market.pl, currentPrice);
  const moneyFlow = normalizeMoneyFlow(market);

  // BRS daily-candle history can lag the live Symbol endpoint (for example,
  // the latest historical candle may still belong to an older trading day).
  // Keep technical indicators based on the historical series, but expose a
  // live "today" candle for the result chart whenever the live quote belongs
  // to a newer trading day. This makes the displayed current price come from
  // the live BRS quote, not from a stale historical close.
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

  const displayCandles = liveCandle ? [...candles, liveCandle] : candles;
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
    dailyCandle: displayCandles[displayCandles.length - 1] || latest,
    adjustedDailyCandle: adjusted[adjusted.length - 1] || displayCandles[displayCandles.length - 1] || latest,
    dailySummary: {
      date: latest?.date || market.date || data.fetchedAt,
      openingPrice: first(market.openingPrice, market.open, latest?.open),
      high: first(market.highPrice, market.high, latest?.high),
      low: first(market.lowPrice, market.low, latest?.low),
      average: first(market.averagePrice, market.price?.average),
      closingPrice,
      lastTradedPrice,
      priceChangePercent: first(market.closingPriceChangePercent, market.closeChangePercent, market.pcp, market.priceChangePercent),
      tradedVolume: first(market.tradedVolume, market.volume, latest?.volume),
      tradedValue: first(market.tradedValue, market.value, latest?.value),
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

function deriveMultiLevels(candles, result) {
  const current = num(result.currentPrice) ?? first(candles[candles.length - 1]?.close);
  if (current === null || current <= 0) return { entryPoints: [], targets: {} };
  const atrValue = num(result.indicators?.atr14) ?? current * 0.03;
  const support = first(result.supportResistance?.support);
  const resistance = first(result.supportResistance?.resistance);
  const lowerBand = num(result.indicators?.bollinger?.lower);
  const ema20 = first(result.indicators?.ema20, result.indicators?.sma20);
  const highs = candles.slice(-60).map(c => num(c.high)).filter(v => v !== null && v > current);
  const lows = candles.slice(-60).map(c => num(c.low)).filter(v => v !== null && v < current);
  const uniqueSorted = (arr) => [...new Set(arr.map(v => Math.round(v)))].sort((a,b) => a-b);
  const entries = uniqueSorted([
    support,
    lowerBand,
    ema20,
    ...lows.filter(v => v < current * 0.995).slice(-6)
  ]).filter(v => v > 0 && v < current * 0.995);
  const entryCandidates = entries.length ? entries.slice(-3).sort((a,b)=>b-a) : [current * 0.985, current * 0.965, current * 0.94].map(v=>Math.round(v));
  const entryPoints = entryCandidates.map((price, i) => ({
    price,
    reason: i === 0 ? 'ورود نزدیک‌ترین حمایت معتبر زیر قیمت فعلی' : i === 1 ? 'ورود پله‌ای در حمایت پایین‌تر / میانگین متحرک' : 'ورود پله‌ای عمیق‌تر برای اصلاح قیمت'
  }));
  const targetCandidates = uniqueSorted([
    resistance,
    ...highs,
    current + atrValue,
    current + atrValue * 2,
    current + atrValue * 3
  ]).filter(v => v > current * 1.01);
  const targets = {};
  targetCandidates.slice(0, 4).forEach((v, i) => { targets['target' + (i + 1)] = v; });
  if (!Object.keys(targets).length) {
    [1,2,3].forEach((n, i) => { targets['target' + (i + 1)] = Math.round(current + atrValue * n); });
  }
  return { entryPoints, targets };
}
function buildSignals(result, candles) {
  const levels = deriveMultiLevels(candles, result);
  const resistance = first(result.supportResistance?.resistance);
  const exitPoints = Object.entries(levels.targets).map(([key, price]) => ({
    price,
    reason: key === 'target1' ? 'اولین مقاومت/هدف معتبر بالاتر از قیمت فعلی' : 'هدف قیمتی بعدی بر اساس مقاومت و دامنه نوسان'
  }));
  const support = first(result.supportResistance?.support);
  return {
    entryPoints: levels.entryPoints,
    exitPoints,
    stopLoss: (() => {
      const current = num(result.currentPrice);
      const atr = num(result.indicators?.atr14);
      const support = first(result.supportResistance?.support);
      const technicalFloor = support !== null && support > 0 ? support : null;
      if (current === null) return null;
      // Technical stop: prefer structural support, then ATR volatility.
      const atrStop = atr !== null && atr > 0 ? current - (atr * 1.5) : null;
      const candidate = technicalFloor !== null
        ? Math.min(technicalFloor * 0.98, atrStop ?? technicalFloor * 0.98)
        : (atrStop ?? current * 0.93);
      return Math.max(0, Math.round(candidate));
    })(),
    targets: levels.targets,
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

function buildAdvancedTechnicalExplanation(result, candles) {
  const indicators = result?.indicators || {};
  const current = num(result?.currentPrice) ?? num(candles?.[candles.length - 1]?.close);
  const lines = ['تحلیل تکنیکال نمودار', ''];

  if (current !== null) lines.push(`قیمت فعلی: ${formatPrice(current)}`);

  const movingParts = [];
  for (const [label, value] of [['SMA20', indicators.sma20], ['SMA50', indicators.sma50], ['EMA20', indicators.ema20], ['EMA50', indicators.ema50]]) {
    const n = num(value);
    if (n !== null) movingParts.push(`${label}=${formatPrice(n)}${current !== null ? (current > n ? '؛ قیمت بالاتر از میانگین است' : '؛ قیمت پایین‌تر از میانگین است') : ''}`);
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
    const pct = current && current > 0 ? (atr / current) * 100 : null;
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
function combineAnalysisDecision({ technicalScore, fundamentalScore, technicalTrend, sentiment, technicalRisk, fundamentalAvailable }) {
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
  if (technicalRisk === 'زیاد') warnings.push('ریسک تکنیکال بالا است.');
  if (fund !== null && fund < 40) warnings.push('امتیاز بنیادی پایین است.');
  if (fund === null) warnings.push('امتیاز بنیادی عددی معتبر در دسترس نیست؛ جمع‌بندی فعلی بر مبنای تحلیل تکنیکال انجام شده است.');
  if (technicalTrend === 'نزولی') warnings.push('روند تکنیکال نزولی است.');
  if (sentiment === 'منفی') warnings.push('احساس بازار منفی است.');

  const riskLevel = warnings.length >= 3 || compositeScore < 30 ? 'زیاد' : warnings.length === 0 && compositeScore >= 65 ? 'کم' : 'متوسط';
  let compositeTrend = technicalTrend || 'خنثی';
  if (technicalTrend === 'صعودی' && sentiment === 'مثبت') compositeTrend = 'صعودی';
  else if (technicalTrend === 'نزولی' && sentiment === 'منفی') compositeTrend = 'نزولی';
  else if (technicalTrend === 'خنثی') compositeTrend = sentiment || 'خنثی';

  return {
    hasFundamental,
    compositeScore,
    recommendationFa,
    recommendation: ['خرید', 'خرید قوی'].includes(recommendationFa) ? 'BUY' : ['فروش', 'فروش قوی'].includes(recommendationFa) ? 'SELL' : 'HOLD',
    riskLevel,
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

  const cacheResult = await getCachedTechnicalAnalysis({
    symbol,
    candles: data.candles,
    historyCount,
    lookback: params.lookback,
    rsiPeriod: params.rsiPeriod,
    getSnapshot: sharedMarket.getActiveTechnicalSnapshot,
  });
  const result = cacheResult.analysis || technical.analyze(data.candles, {
    lookback: params.lookback === undefined ? undefined : Number(params.lookback),
    rsiPeriod: params.rsiPeriod === undefined ? undefined : Number(params.rsiPeriod),
  });
  const marketData = buildMarketData(data);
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
  const fundamentalScore = num(fundamental.score);
  const fundamentalReason = String(
    fundamental.reason ||
    'برای محاسبه امتیاز بنیادی، داده عددی معتبر از صورت‌های مالی CODAL در دسترس نیست.'
  );
  const fundamentalAvailable =
    fundamental.available === true &&
    fundamental.scoreStatus === 'calculated' &&
    fundamentalScore !== null;

  const technicalRisk = Array.isArray(result.riskWarnings) && result.riskWarnings.length > 1 ? 'زیاد' : 'متوسط';
  const decision = combineAnalysisDecision({
    technicalScore: num(result.score) ?? 0,
    fundamentalScore,
    technicalTrend: result.trend || 'خنثی',
    sentiment: deriveSentiment(marketData),
    technicalRisk,
    fundamentalAvailable,
  });
  const signals = buildSignals({ ...result, currentPrice: marketData.currentPrice, recommendation: decision.recommendationFa }, data.candles);
  const technicalScore = num(result.score) ?? 0;
  const trendLabels = deriveTrendLabels(data.candles, result.indicators || {});
  const sentiment = deriveSentiment(marketData);
  const advancedTechnicalExplanation = buildAdvancedTechnicalExplanation(result, data.candles);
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
    marketData,
    marketMetrics: marketData.marketMetrics,
    dailySummary: marketData.dailySummary,
    adjustedDailyCandle: marketData.adjustedDailyCandle,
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
    riskWarnings: [...(result.riskWarnings || []), ...decision.riskWarnings],
    dataQualityWarnings: warning ? [warning] : [],
    reasons: result.reasons || [],
    scoreBreakdown: result.scoreBreakdown || [],
    indicatorQuality: result.indicatorQuality || 'نامشخص',
    deterministic: true,
    engine: { name: 'deterministic-technical-analysis', version: result.version || '1.1.1', deterministic: true },
    dataQuality: data.dataQuality,
    source: data.sources,
    fetchedAt: data.fetchedAt,
    fundamentalMeta: data.meta?.fundamentalAnalysis || null,
    priceHistory: { daily: data.candles, adjustedDaily: marketData.adjustedDailyCandles, weekly: [] },
    analysisDate: data.fetchedAt || new Date().toISOString(),
  };
}

module.exports = { analyzeStock };
