'use strict';

// Deterministic options decision engine. All market/underlying inputs are supplied
// by the shared database cache; this module never makes upstream BRS requests.
const DAY_MS = 86400000;
// Reject a contract when its enriched live underlying quote materially diverges
// from the latest persisted daily close. Keep the quote as the valuation spot only
// when both sources agree within this conservative tolerance.
const SPOT_HISTORY_MAX_DEVIATION_PERCENT = 2;
function n(v) { if (v === null || v === undefined || v === '') return null; const x = Number(v); return Number.isFinite(x) ? x : null; }
function first(o, keys) { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return null; }
function normText(v) { return String(v || '').trim().toLowerCase(); }
function kindOf(c) {
  const k = normText(first(c, ['optionKind','type','Type','optionType','OptionType','callPut','CallPut']));
  if (['call','c','خرید'].includes(k) || k.includes('اختیار خرید')) return 'call';
  if (['put','p','فروش'].includes(k) || k.includes('اختیار فروش')) return 'put';
  return null;
}
function expiryDays(v, now) {
  const s=String(v||'').replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const m=s.match(/(13\d{2}|14\d{2}|20\d{2})[\/-]?(\d{1,2})[\/-]?(\d{1,2})/); if(!m)return null;
  let y=+m[1], mo=+m[2], d=+m[3], utc;
  if(y<1600){const jy=y+1595;let z=-355668+365*jy+Math.floor(jy/33)*8+Math.floor(((jy%33)+3)/4)+d+(mo<7?(mo-1)*31:(mo-7)*30+186);let gy=400*Math.floor(z/146097);z%=146097;if(z>36524){gy+=4*Math.floor(--z/1461);z%=1461;}else{gy+=4*Math.floor(z/1461);z%=1461;}if(z>365){gy+=Math.floor((z-1)/365);z=(z-1)%365;}let gd=z+1,gm=1,md=[0,31,((gy%4===0&&gy%100!==0)||gy%400===0)?29:28,31,30,31,30,31,31,30,31,30,31];while(gm<=12&&gd>md[gm]){gd-=md[gm++];}if(gm>12)return null;utc=Date.UTC(gy,gm-1,gd);
  } else utc=Date.UTC(y,mo-1,d);
  return Math.ceil((utc-now)/DAY_MS);
}
function cdf(x) { const a=Math.abs(x),t=1/(1+0.2316419*a),d=0.3989422804014327*Math.exp(-a*a/2),p=1-d*t*(0.319381530+t*(-0.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));return x>=0?p:1-p; }
function bs(s,k,t,v,kind) { if(!(s>0&&k>0&&t>0&&v>0))return Math.max(0,kind==='call'?s-k:k-s);const r=Math.sqrt(t),d1=(Math.log(s/k)+.5*v*v*t)/(v*r),d2=d1-v*r;return kind==='call'?s*cdf(d1)-k*cdf(d2):k*cdf(-d2)-s*cdf(-d1); }
function inferIv(s,k,days,mid,kind) {
  const intrinsic=Math.max(0,kind==='call'?s-k:k-s); if(!(s>0&&k>0&&days>0&&mid>=intrinsic))return null;
  let lo=.0001,hi=5,t=days/365;
  for(let i=0;i<70;i++){const m=(lo+hi)/2;if(bs(s,k,t,m,kind)>mid)hi=m;else lo=m;}
  const iv=(lo+hi)/2;return iv>=.001&&iv<=4.99?iv:null;
}
function greeks(s,k,days,iv,kind) {
  if(!(s>0&&k>0&&days>0&&iv>0))return null;
  const t=days/365,r=Math.sqrt(t),d1=(Math.log(s/k)+.5*iv*iv*t)/(iv*r),d2=d1-iv*r, density=Math.exp(-d1*d1/2)/Math.sqrt(2*Math.PI);
  const delta=kind==='call'?cdf(d1):cdf(d1)-1;
  const gamma=density/(s*iv*r),theta=-(s*density*iv)/(2*r)/365;
  const vega=s*density*r/100;
  return {delta,gamma,thetaPerDay:theta,vegaPerOneVolPoint:vega,source:'implied-from-midpoint-model-estimate'};
}
function normalizeMarketContext(market, breadth) {
  if (!market) return null;
  let raw = {};
  if (market.dataJson) {
    try { raw = typeof market.dataJson === 'string' ? JSON.parse(market.dataJson) : market.dataJson; }
    catch (_) { raw = {}; }
  }
  const overallChange = n(first(market, ['priceIndexChangePercent','overallChangePercent']))
    ?? n(first(raw, ['priceIndexChangePercent','indexPriceChangePercent','index_price_change_percent']));
  const equalChange = n(first(market, ['priceEqualWeightIndexChangePercent','equalChangePercent']))
    ?? n(first(raw, ['priceEqualWeightIndexChangePercent','equalWeightIndexChangePercent','index_equalWeight_change_percent']));
  const positiveStocks = n(breadth?.positive) ?? n(market.positiveStocks);
  const negativeStocks = n(breadth?.negative) ?? n(market.negativeStocks);
  const neutralStocks = n(breadth?.neutral) ?? n(market.neutralStocks);
  return {
    ...market,
    overallChange,
    equalChange,
    positiveStocks,
    negativeStocks,
    neutralStocks,
    isStale: Boolean(market.isStale || breadth?.stale === true),
    optionsMarketContextNormalized: true
  };
}
function analyzeRegime(market) {
  if(!market || market.isStale || !market.updatedAt) return {regime:'unknown',allowCall:false,allowPut:false,reasons:['داده معتبر وضعیت کلی بازار در دسترس نیست']};
  const breadthTotal=(n(market.positiveStocks)||0)+(n(market.negativeStocks)||0)+(n(market.neutralStocks)||0);
  const breadth=breadthTotal>0?(n(market.positiveStocks)||0)/breadthTotal:null;
  const overall=n(market.overallChange), equal=n(market.equalChange);
  if(overall===null||equal===null||breadth===null) return {regime:'unknown',allowCall:false,allowPut:false,reasons:['برای تشخیص رژیم بازار، شاخص‌ها و پهنای بازار کامل نیستند']};
  let regime='neutral';
  if(overall<=-1 && equal<=-1 && breadth<.35)regime='bearish';
  else if(overall>=.5 && equal>=.3 && breadth>=.6)regime='bullish';
  else if(overall<=-1.5 || equal<=-1.5 || breadth<.25)regime='high-risk';
  // High-risk is not an automatic ban on both directions. Each contract still
  // needs a confirmed matching underlying trend and all execution/risk gates.
  const allowPut = regime==='bearish' || regime==='neutral' || (regime==='high-risk' && (overall<0 || equal<0) && breadth<.60);
  // In a high-risk tape, permit selective Calls only when breadth is not collapsing,
  // the equal-weight index is relatively resilient, and the headline index is not
  // in an extreme drawdown. Per-contract trend, entry timing, liquidity and R/R
  // gates remain mandatory below.
  const selectiveCallWindow = regime==='high-risk' && breadth>=.50 && equal>-.75 && overall> -2.25;
  const allowCall = regime==='bullish' || regime==='neutral' || selectiveCallWindow;
  const reasons=['تغییر شاخص کل '+overall.toFixed(2)+'٪','تغییر شاخص هم‌وزن '+equal.toFixed(2)+'٪','نسبت نمادهای مثبت '+(breadth*100).toFixed(1)+'٪'];
  if(regime==='high-risk') reasons.push('بازار پرریسک است؛ فقط قراردادهای هم‌جهت با روند مستقل نماد پایه و دارای نسبت سود به زیان معتبر قابل تأییدند');
  return {regime,breadth,overallChange:overall,equalChange:equal,allowCall,allowPut,reasons};
}
function analyzeUnderlying(rows) {
  // History is supplied oldest-to-newest. Confirm direction from several
  // independent signals so a short pullback does not erase a larger trend.
  const candles = (Array.isArray(rows) ? rows : [])
    .map(row => {
      const close = n(row?.close);
      if (!(close > 0)) return null;
      const high = n(row?.high);
      const low = n(row?.low);
      return { close, high: high > 0 ? high : close, low: low > 0 ? low : close };
    })
    .filter(Boolean);
  if (candles.length < 21) {
    return { trend: 'unknown', direction: 'none', lastPrice: candles.length ? candles[candles.length - 1].close : null, trendScore: 0, reasons: ['کمتر از ۲۱ کندل معتبر برای تحلیل روند'] };
  }
  const closes = candles.map(c => c.close);
  const last = closes[closes.length - 1];
  const prev5 = closes[closes.length - 6];
  const prev20 = closes[closes.length - 21];
  const recent = candles.slice(-20);
  const sma20 = recent.reduce((sum, candle) => sum + candle.close, 0) / 20;
  const previousSma20Window = candles.slice(-25, -5);
  const previousSma20 = previousSma20Window.length === 20
    ? previousSma20Window.reduce((sum, candle) => sum + candle.close, 0) / 20
    : null;
  const sma20SlopePercent = previousSma20 > 0 ? (sma20 / previousSma20 - 1) * 100 : null;
  const sma50 = candles.length >= 50
    ? closes.slice(-50).reduce((sum, close) => sum + close, 0) / 50
    : null;
  const changes = [];
  for (let i = Math.max(1, closes.length - 14); i < closes.length; i++) changes.push(closes[i] - closes[i - 1]);
  const gains = changes.reduce((sum, value) => sum + Math.max(0, value), 0);
  const losses = changes.reduce((sum, value) => sum + Math.max(0, -value), 0);
  const rsi = losses === 0 ? 100 : 100 - (100 / (1 + gains / losses));
  const ret5 = (last / prev5 - 1) * 100;
  const ret20 = (last / prev20 - 1) * 100;
  const trueRanges = [];
  for (let i = Math.max(1, candles.length - 14); i < candles.length; i++) {
    const current = candles[i];
    const previousClose = candles[i - 1].close;
    trueRanges.push(Math.max(current.high - current.low, Math.abs(current.high - previousClose), Math.abs(current.low - previousClose)));
  }
  const atr14 = trueRanges.length ? trueRanges.reduce((sum, value) => sum + value, 0) / trueRanges.length : null;

  const recentStructure = candles.slice(-10);
  const priorStructure = candles.slice(-20, -10);
  const recentHigh = Math.max(...recentStructure.map(c => c.high));
  const priorHigh = Math.max(...priorStructure.map(c => c.high));
  const recentLow = Math.min(...recentStructure.map(c => c.low));
  const priorLow = Math.min(...priorStructure.map(c => c.low));
  const higherHighs = recentHigh > priorHigh;
  const higherLows = recentLow > priorLow;
  const lowerHighs = recentHigh < priorHigh;
  const lowerLows = recentLow < priorLow;

  const bullishSignals = [
    last > sma20,
    ret5 > 0,
    ret20 > 1,
    sma20SlopePercent !== null && sma20SlopePercent > 0,
    higherHighs && higherLows,
    sma50 !== null && sma20 > sma50
  ];
  const bearishSignals = [
    last < sma20,
    ret5 < 0,
    ret20 < -1,
    sma20SlopePercent !== null && sma20SlopePercent < 0,
    lowerHighs && lowerLows,
    sma50 !== null && sma20 < sma50
  ];
  // With 21–49 candles, the unavailable SMA50 confirmation is not counted.
  const availableSignals = candles.length >= 50 ? 6 : 5;
  const bullishScore = bullishSignals.slice(0, availableSignals).filter(Boolean).length;
  const bearishScore = bearishSignals.slice(0, availableSignals).filter(Boolean).length;
  const confirmationThreshold = availableSignals === 6 ? 4 : 4;
  let trend = 'sideways';
  let direction = 'none';
  let trendScore = Math.max(bullishScore, bearishScore);
  if (ret20 > 1 && last > sma20 && bullishScore >= confirmationThreshold && bullishScore > bearishScore) {
    trend = 'uptrend';
    direction = 'call';
    trendScore = bullishScore;
  } else if (ret20 < -1 && last < sma20 && bearishScore >= confirmationThreshold && bearishScore > bullishScore) {
    trend = 'downtrend';
    direction = 'put';
    trendScore = bearishScore;
  }

  const support20 = Math.min(...recent.map(c => c.low));
  const resistance20 = Math.max(...recent.map(c => c.high));
  const reasons = [
    `بازده ۵ کندل: ${ret5.toFixed(2)}٪`,
    `بازده ۲۰ کندل: ${ret20.toFixed(2)}٪`,
    `RSI تقریبی: ${rsi.toFixed(1)}`,
    last >= sma20 ? 'قیمت بالای میانگین ۲۰ کندل' : 'قیمت زیر میانگین ۲۰ کندل',
    sma20SlopePercent === null ? 'شیب میانگین ۲۰ کندل قابل محاسبه نیست' : `شیب میانگین ۲۰ کندل: ${sma20SlopePercent.toFixed(2)}٪`,
    higherHighs && higherLows ? 'ساختار سقف و کف‌های بالاتر تأیید شد' : lowerHighs && lowerLows ? 'ساختار سقف و کف‌های پایین‌تر تأیید شد' : 'ساختار سقف و کف‌ها هنوز هم‌جهت نیست',
    `تأیید روند: صعودی ${bullishScore}/${availableSignals}، نزولی ${bearishScore}/${availableSignals}`
  ];
  if (sma50 !== null) reasons.push(sma20 >= sma50 ? 'میانگین ۲۰ بالاتر از میانگین ۵۰ کندل است' : 'میانگین ۲۰ پایین‌تر از میانگین ۵۰ کندل است');
  const callEntryTimingBlocked = rsi >= 85 || (rsi >= 78 && ret5 > 0);
  const putEntryTimingBlocked = rsi <= 15 || (rsi <= 22 && ret5 < 0);
  if (callEntryTimingBlocked) reasons.push('شتاب کوتاه‌مدت در محدوده اشباع خرید است؛ ورود Call تا اصلاح یا تأیید مجدد متوقف شد');
  if (putEntryTimingBlocked) reasons.push('شتاب کوتاه‌مدت در محدوده اشباع فروش است؛ ورود Put تا برگشت یا تأیید مجدد متوقف شد');
  if (direction === 'none') reasons.push('تعداد تأییدهای مستقل برای تعیین جهت روند کافی نیست');
  return {
    trend, direction, trendScore, bullishScore, bearishScore, availableSignals,
    lastPrice: last, sma20, sma50, sma20SlopePercent,
    support20, resistance20, atr14, return5d: ret5, return20d: ret20, rsi,
    higherHighs, higherLows, lowerHighs, lowerLows,
    reasons, overbought: rsi >= 78, oversold: rsi <= 22,
    callEntryTimingBlocked, putEntryTimingBlocked
  };
}
function selectProtectiveStopLevel(kind, spot, underlying) {
  if (!(spot > 0) || !underlying) return null;
  const atr = n(underlying.atr14);
  // Avoid a stop sitting inside ordinary market noise. The closest level must
  // remain at least half an ATR (or 0.5% of spot when ATR is unavailable) away.
  const minimumDistance = Math.max(spot * 0.005, atr > 0 ? atr * 0.5 : 0);
  const candidates = (kind === 'call'
    ? [underlying.support20, underlying.sma20]
    : kind === 'put'
      ? [underlying.resistance20, underlying.sma20]
      : [])
    .map(n)
    .filter(level => Number.isFinite(level) && (
      kind === 'call'
        ? level < spot && spot - level >= minimumDistance
        : level > spot && level - spot >= minimumDistance
    ));
  if (!candidates.length) return null;
  // Call: nearest valid support below spot. Put: nearest valid resistance above.
  return kind === 'call' ? Math.max(...candidates) : Math.min(...candidates);
}

function analyzeContracts(contracts, context={}) {
  const marketContext=normalizeMarketContext(context.market,context.breadth);
  const regime=analyzeRegime(marketContext), histories=context.underlyingHistories||{}, now=context.now||Date.now(), feeRate=Math.max(0,n(context.feeRate)||0);
  const accepted=[],rejected=[];
  for(const c of Array.isArray(contracts)?contracts:[]) {
    const symbol=String(first(c,['l18','L18','symbol','Symbol','contractSymbol'])||'—'),base=String(first(c,['base_l18','baseL18','baseSymbol','BaseSymbol','underlyingSymbol'])||'—');
    const spot=n(c.underlyingLastPrice),strike=n(first(c,['strikePrice','price_strike','priceStrike','strike'])),ask=n(first(c,['bestAskPrice','po1','pMeOf','askPrice','sellPrice'])),bid=n(first(c,['bestBidPrice','pd1','pMeDem','bidPrice','buyPrice'])),kind=kindOf(c),days=expiryDays(first(c,['date_end','dateEnd','expiryDate','ExpiryDate','maturityDate','MaturityDate','endDate','EndDate']),now);
    const reasons=[];
    if(!(spot>0))reasons.push('قیمت نماد پایه نامعتبر');
    if(!(strike>0))reasons.push('قیمت اعمال نامعتبر');
    if(!(ask>0))reasons.push('قیمت عرضه معتبر وجود ندارد');
    if(!(bid>0)||ask<bid)reasons.push('قیمت تقاضا نامعتبر یا بازار سفارش متقاطع است');
    if(!kind)reasons.push('نوع اختیار مشخص نیست');
    if(days===null||days<7)reasons.push('سررسید کمتر از حداقل ۷ روز یا نامعتبر است');
    const spread=ask>0&&bid>0&&ask>=bid?((ask-bid)/((ask+bid)/2))*100:null;
    if(spread===null||spread>20)reasons.push('فاصله عرضه و تقاضا بیش از ۲۰٪ یا نامشخص است');
    const underlying=analyzeUnderlying(histories[base]||[]);
    const historyLastPrice=n(underlying.lastPrice);
    const spotDeviationPercent=spot>0&&historyLastPrice>0?Math.abs(spot-historyLastPrice)/historyLastPrice*100:null;
    const spotConsistencyStatus=spotDeviationPercent===null?'unverified':spotDeviationPercent<=SPOT_HISTORY_MAX_DEVIATION_PERCENT?'consistent':'mismatch';
    if(spotConsistencyStatus==='unverified')reasons.push('قیمت پایه با آخرین قیمت تاریخچه معتبر قابل تطبیق نیست؛ محاسبات اختیار متوقف شد');
    else if(spotConsistencyStatus==='mismatch')reasons.push(`اختلاف قیمت پایه زنده با آخرین قیمت تاریخچه ${spotDeviationPercent.toFixed(2)}٪ است و از حد مجاز ${SPOT_HISTORY_MAX_DEVIATION_PERCENT}٪ بیشتر است؛ سیگنال تا تطبیق داده‌ها مسدود شد`);
    if(underlying.direction==='none')reasons.push('روند مستقل نماد پایه جهت معاملاتی معتبر ندارد');
    if(kind==='call'&&!regime.allowCall)reasons.push('رژیم کلی بازار از Call پشتیبانی نمی‌کند');
    if(kind==='put'&&!regime.allowPut)reasons.push('رژیم کلی بازار از Put پشتیبانی نمی‌کند');
    if(underlying.direction!==kind)reasons.push('جهت قرارداد با روند نماد پایه همسو نیست');
    if(kind==='call'&&underlying.callEntryTimingBlocked)reasons.push('شتاب کوتاه‌مدت نماد پایه برای ورود Call بیش از حد کشیده شده است');
    if(kind==='put'&&underlying.putEntryTimingBlocked)reasons.push('شتاب کوتاه‌مدت نماد پایه برای ورود Put بیش از حد کشیده شده است');
    const volume=Math.max(0,n(first(c,['tradedVolume','tvol','volume','qTotTran5J']))||0),oi=Math.max(0,n(first(c,['openInterest','interest_open','interestOpen','OI']))||0);
    if(volume===0&&oi===0)reasons.push('حجم و موقعیت باز هر دو صفر/ناموجودند');
    const valid=spot>0&&spotConsistencyStatus==='consistent'&&strike>0&&ask>0&&bid>0&&ask>=bid&&kind&&days!==null&&days>=7&&spread!==null&&spread<=20;
    const midpoint=valid?(ask+bid)/2:null,iv=valid?inferIv(spot,strike,days,midpoint,kind):null,greek=iv===null?null:greeks(spot,strike,days,iv,kind);
    const breakEven=valid?(kind==='call'?strike+ask*(1+feeRate):strike-ask*(1+feeRate)):null;
    const structuralTarget=kind==='call'?underlying.resistance20:underlying.support20;
    // When the 20-candle boundary is too close (or already crossed), project a
    // bounded target from ATR only for a confirmed trend. The R/R and break-even
    // gates below still decide whether the projection is actionable.
    const atrMultiple=underlying.trendScore>=5?1.75:1.25;
    const atrProjection=spot>0&&underlying.atr14>0&&underlying.direction===kind&&underlying.trendScore>=4
      ? spot+(kind==='call'?1:-1)*underlying.atr14*atrMultiple
      : null;
    const targetLevel=Number.isFinite(structuralTarget)
      ? (kind==='call'?Math.max(structuralTarget,atrProjection??-Infinity):Math.min(structuralTarget,atrProjection??Infinity))
      : atrProjection;
    const targetMethod=atrProjection!==null&&(!Number.isFinite(structuralTarget)||(kind==='call'?atrProjection>structuralTarget:atrProjection<structuralTarget))?'atr-projection':'20-candle-structure';
    const stopLevel=selectProtectiveStopLevel(kind,spot,underlying);
    const targetIsAhead=Number.isFinite(targetLevel) && (kind==='call'?targetLevel>spot:targetLevel<spot);
    // A technically favorable move is not enough: the underlying target must
    // also cross the option's fee-adjusted break-even level. Otherwise the
    // option can remain loss-making even when the underlying reaches target.
    const targetReachesBreakEven=Number.isFinite(targetLevel) && breakEven!==null
      && (kind==='call'?targetLevel>breakEven:targetLevel<breakEven);
    const stopIsProtective=stopLevel!==null;
    const targetUnderlyingPrice=valid&&targetIsAhead&&targetReachesBreakEven?targetLevel:null;
    const stopUnderlyingPrice=valid&&stopIsProtective?stopLevel:null;
    const targetOptionValue=iv!==null&&targetUnderlyingPrice>0?bs(targetUnderlyingPrice,strike,days/365,iv,kind):null;
    const stopOptionValue=iv!==null&&stopUnderlyingPrice>0?bs(stopUnderlyingPrice,strike,days/365,iv,kind):null;
    const riskAmount=stopOptionValue!==null?ask-stopOptionValue:null;
    const rewardAmount=targetOptionValue!==null?targetOptionValue-ask:null;
    const riskReward=riskAmount>0&&rewardAmount>0?rewardAmount/riskAmount:null;
    if(valid&&!targetIsAhead)reasons.push('سطح هدف معتبر در جهت سود نسبت به قیمت فعلی نماد پایه وجود ندارد');
    else if(valid&&!targetReachesBreakEven)reasons.push('هدف تکنیکال نماد پایه به نقطه سربه‌سر اختیار پس از کارمزد نمی‌رسد');
    if(valid&&!stopIsProtective)reasons.push('سطح حد ضرر معتبر در سمت زیان نسبت به قیمت فعلی نماد پایه وجود ندارد');
    if(valid&&(riskReward===null||riskReward<1.5))reasons.push('نسبت سود به زیان برآوردی کمتر از ۱٫۵ یا سطوح تکنیکال کافی نیست');
    const breakevenMove=valid?(kind==='call'?(breakEven/spot-1)*100:(spot-breakEven)/spot*100):null;
    const liquidity=(Math.min(1,Math.log10(volume+1)/4)*.5)+(Math.min(1,Math.log10(oi+1)/5)*.5);
    const spreadScore=spread===null?0:Math.max(0,1-spread/20),moneyness=valid?Math.max(0,1-Math.abs(spot-strike)/spot/.15):0,timeScore=days===null?0:days<14?.5:days<=60?1:days<=120?.8:.55;
    const qualityScore=Math.round(100*(moneyness*.2+timeScore*.15+liquidity*.25+spreadScore*.2+(iv!==null?.2:0)));
    const entryTimingBlocked=kind==='call'?underlying.callEntryTimingBlocked:underlying.putEntryTimingBlocked;
    const hardRejected=!valid, directionAllowed=valid&&riskReward!==null&&riskReward>=1.5&&regime[`allow${kind==='call'?'Call':'Put'}`]&&underlying.direction===kind&&!entryTimingBlocked;
    const status=hardRejected?'rejected':directionAllowed&&reasons.length===0?'eligible':'watch';
    const result={symbol,baseSymbol:base,kind,days,spot,historyLastPrice,spotDeviationPercent,spotConsistencyStatus,maxSpotDeviationPercent:SPOT_HISTORY_MAX_DEVIATION_PERCENT,spotSource:'shared-market-symbol-lastPrice',strike,entryAsk:ask,exitBid:bid,midpoint,spreadPercent:spread,breakEvenPrice:breakEven,breakEvenMovePercent:breakevenMove,targetUnderlyingPrice,targetMethod,stopUnderlyingPrice,targetOptionValue,stopOptionValue,targetExitPrice:targetOptionValue,stopLossOptionPrice:stopOptionValue,optionPriceModel:'black-scholes-constant-iv-and-time',riskAmount,rewardAmount,riskReward,feeRate,iv:iv===null?null:iv,ivSource:iv===null?'unavailable':'estimated-from-midpoint',greeks:greek,volume,openInterest:oi,underlying,marketRegime:regime,qualityScore,status,reasons};
    (status==='eligible'?accepted:rejected).push(result);
  }
  accepted.sort((a,b)=>b.qualityScore-a.qualityScore);
  const allCandidates=accepted.concat(rejected);
  const reasonCounts=new Map();
  for(const candidate of allCandidates) for(const reason of candidate.reasons||[]) reasonCounts.set(reason,(reasonCounts.get(reason)||0)+1);
  const topBlockingReasons=Array.from(reasonCounts,([reason,count])=>({reason,count})).sort((a,b)=>b.count-a.count).slice(0,8);
  return {marketRegime:regime,eligibleCount:accepted.length,watchCount:rejected.filter(x=>x.status==='watch').length,rejectedCount:rejected.filter(x=>x.status==='rejected').length,ranked:accepted.slice(0,3),candidates:allCandidates,diagnostics:{topBlockingReasons,callAllowed:regime.allowCall,putAllowed:regime.allowPut},analyzedAt:new Date(now).toISOString(),method:'unified-backend-regime-underlying-contract-engine-v3-directional-high-risk',probabilityOfProfit:null,probabilityNote:'احتمال سود تا زمان وجود تاریخچه نتایج واقعی و بک‌تست بدون نگاه به آینده محاسبه نمی‌شود.'};
}
module.exports={analyzeContracts,analyzeRegime,analyzeUnderlying,normalizeMarketContext,expiryDays,inferIv,greeks,selectProtectiveStopLevel};
