'use strict';

const prismaModule = require('../config/prisma.cjs');
const prisma = prismaModule.prisma || prismaModule;
const snapshotService = require('./allSymbolsSnapshot.service.cjs');
const PREF_KEY = 'watchlist_alerts';
const HISTORY_KEY = 'watchlist_alert_history';
const METRICS = new Set([
  'lastPrice','lastChangePercent','volume','closePrice','closeChangePercent',
  'targetPrice','stopLoss','profitPercent','lossPercent','dailyRise','dailyFall',
  'realMoneyInflow','realMoneyOutflow','volumeSurge','sma20Cross','sma50Cross',
  'rsiOverbought','rsiOversold','macdBullish','macdBearish','supportBreak','resistanceBreak',
  'radarEarly','radarConfirmed','radarInvalidated','codalImportant'
]);
const OPERATORS = new Set(['gt','gte','lt','lte','eq']);
const STATUSES = new Set(['armed','triggered','disabled']);
const LOGICS = new Set(['AND','OR']);
const HISTORY_LIMIT = 200;
const AUTO_EVALUATE_MS = 60 * 1000;

function getUserId(req) { const id = Number(req.user && (req.user.id ?? req.user.userId)); return Number.isInteger(id) && id > 0 ? id : null; }
function normalizeSymbol(value) { return String(value || '').normalize('NFKC').trim().toUpperCase().replace(/[\u064A\u0649]/g, 'ی').replace(/\u0643/g, 'ک'); }
function normalizeCondition(input) {
  const metric = String(input?.metric ?? ''); const operator = String(input?.operator ?? ''); const threshold = Number(input?.threshold);
  if (!METRICS.has(metric) || !OPERATORS.has(operator) || !Number.isFinite(threshold)) return null;
  return { metric, operator, threshold };
}
function normalizeRule(input, existing = {}) {
  const symbol = normalizeSymbol(input?.symbol ?? existing.symbol);
  const status = String(input?.status ?? existing.status ?? 'armed');
  const logic = String(input?.logic ?? existing.logic ?? 'AND').toUpperCase();
  const sourceConditions = Array.isArray(input?.conditions) ? input.conditions : (Array.isArray(existing.conditions) ? existing.conditions : null);
  const legacy = { metric: input?.metric ?? existing.metric, operator: input?.operator ?? existing.operator, threshold: input?.threshold ?? existing.threshold };
  const conditions = (sourceConditions || [legacy]).map(normalizeCondition).filter(Boolean);
  const referenceRaw = Object.prototype.hasOwnProperty.call(input || {}, 'referencePrice') ? input.referencePrice : existing.referencePrice;
  const referencePrice = referenceRaw === undefined || referenceRaw === null || referenceRaw === '' ? null : Number(referenceRaw);
  if (!symbol || !conditions.length || conditions.length > 10 || !STATUSES.has(status) || !LOGICS.has(logic) || (referencePrice !== null && (!Number.isFinite(referencePrice) || referencePrice <= 0))) return null;
  const primary = conditions[0]; const now = new Date().toISOString();
  return {
    id: String(existing.id || input?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`), symbol,
    metric: primary.metric, operator: primary.operator, threshold: primary.threshold, conditions, logic, status,
    createdAt: String(existing.createdAt || now), updatedAt: now,
    ...(status === 'armed' ? {} : (existing.triggeredAt || input?.triggeredAt ? { triggeredAt: String(input?.triggeredAt ?? existing.triggeredAt) } : {})),
    wasConfirmed: input?.wasConfirmed === true || existing.wasConfirmed === true,
    ...(referencePrice !== null ? { referencePrice } : {}),
    ...(input?.note !== undefined || existing.note !== undefined ? { note: String(input?.note ?? existing.note ?? '').trim() || undefined } : {})
  };
}
function evaluate(value, operator, threshold) {
  if (value === null || value === undefined || !Number.isFinite(Number(value)) || !Number.isFinite(Number(threshold))) return false;
  const v = Number(value), t = Number(threshold);
  if (operator === 'gt') return v > t; if (operator === 'gte') return v >= t; if (operator === 'lt') return v < t; if (operator === 'lte') return v <= t; if (operator === 'eq') return v === t; return false;
}
async function readRules(userId) {
  const row = await prisma.userPreference.findUnique({ where: { userId_key: { userId, key: PREF_KEY } } });
  if (!row?.value) return [];
  try { const parsed = JSON.parse(row.value); return Array.isArray(parsed) ? parsed.map(item => normalizeRule(item, item)).filter(Boolean) : []; } catch (_) { return []; }
}
async function writeRules(userId, rules) {
  await prisma.userPreference.upsert({ where: { userId_key: { userId, key: PREF_KEY } }, create: { userId, key: PREF_KEY, value: JSON.stringify(rules) }, update: { value: JSON.stringify(rules) } });
}
async function readHistory(userId) {
  const row = await prisma.userPreference.findUnique({ where: { userId_key: { userId, key: HISTORY_KEY } } });
  if (!row?.value) return []; try { const parsed = JSON.parse(row.value); return Array.isArray(parsed) ? parsed : []; } catch (_) { return []; }
}
async function writeHistory(userId, history) {
  const value = JSON.stringify(history.slice(0, HISTORY_LIMIT));
  await prisma.userPreference.upsert({ where: { userId_key: { userId, key: HISTORY_KEY } }, create: { userId, key: HISTORY_KEY, value }, update: { value } });
}
async function deleteHistoryItem(userId, id) { const history = await readHistory(userId); const next = history.filter(item => String(item.id) !== String(id)); if (next.length === history.length) return false; await writeHistory(userId, next); return true; }
async function createRule(userId, input) { const rule = normalizeRule(input); if (!rule) throw new Error('قانون هشدار نامعتبر است.'); const rules = await readRules(userId); rules.push(rule); await writeRules(userId, rules); return rule; }
async function updateRule(userId, id, input) { const rules = await readRules(userId); const index = rules.findIndex(item => item.id === String(id)); if (index < 0) return null; const updated = normalizeRule(input, rules[index]); if (!updated) throw new Error('قانون هشدار نامعتبر است.'); rules[index] = updated; await writeRules(userId, rules); return updated; }
async function deleteRule(userId, id) { const rules = await readRules(userId); const next = rules.filter(item => item.id !== String(id)); if (next.length === rules.length) return false; await writeRules(userId, next); return true; }
function num(...values) { for (const value of values) { if (value === null || value === undefined || value === '') continue; const n = Number(value); if (Number.isFinite(n)) return n; } return null; }
function average(values) { return values.length ? values.reduce((a,b)=>a+b,0)/values.length : null; }
function ema(values, period) { if (values.length < period) return []; const k=2/(period+1), result=[]; let current=average(values.slice(0,period)); result[period-1]=current; for(let i=period;i<values.length;i++){current=values[i]*k+current*(1-k);result[i]=current;} return result; }
function calcRsi(closes, period=14) { if(closes.length<=period)return null; let gain=0,loss=0; for(let i=1;i<=period;i++){const d=closes[i]-closes[i-1];gain+=Math.max(0,d);loss+=Math.max(0,-d);} gain/=period;loss/=period; for(let i=period+1;i<closes.length;i++){const d=closes[i]-closes[i-1];gain=(gain*(period-1)+Math.max(0,d))/period;loss=(loss*(period-1)+Math.max(0,-d))/period;} if(loss===0)return gain>0?100:50; return 100-100/(1+gain/loss); }
function sessionProgress(now) { const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value])); const m=Number(p.hour)*60+Number(p.minute); return Math.max(.08,Math.min(1,(m-540)/210)); }
async function loadSymbolMetrics(symbol, snapshot) {
  const quote = snapshot.symbols.find(item => normalizeSymbol(item.symbol) === normalizeSymbol(symbol));
  if (!quote) return null;
  const now = new Date(); const snapshotTime = new Date(snapshot.snapshotUpdatedAt || 0).getTime();
  // Snapshot age only controls intraday fields. The last valid close and adjusted
  // daily history remain usable outside market hours and on non-trading days.
  const snapshotTimeValid = Number.isFinite(snapshotTime) && snapshotTime <= Date.now() + 30000;
  const quoteFresh = quote.isStale !== true && snapshotTimeValid && Date.now() - snapshotTime <= 180000;
  const from = new Date(Date.now()-120*86400000);
  const [history, volumeRows] = await Promise.all([
    prisma.marketDailyAdjusted.findMany({ where:{symbol, date:{gte:from}}, orderBy:{date:'asc'}, select:{date:true,high:true,low:true,close:true} }),
    prisma.marketDaily.findMany({ where:{symbol, date:{gte:from}}, orderBy:{date:'asc'}, select:{date:true,volume:true} })
  ]);
  const closes=history.map(x=>num(x.close)).filter(x=>x!==null&&x>0), highs=history.map(x=>num(x.high)).filter(x=>x!==null&&x>0), lows=history.map(x=>num(x.low)).filter(x=>x!==null&&x>0);
  const volumes=volumeRows.map(x=>num(x.volume)).filter(x=>x!==null&&x>0);
  const livePrice=quoteFresh?num(quote.lastPrice,quote.lastTradedPrice,quote.last,quote.pl):null;
  const close=num(quote.closingPrice,quote.closePrice,quote.pc);
  const price=livePrice??close;
  const change=quoteFresh?num(quote.lastChangePercent,quote.changePercent,quote.plp):num(quote.closingChangePercent,quote.closeChangePercent,quote.pcp);
  const closeChange=num(quote.closingChangePercent,quote.closeChangePercent,quote.pcp);
  const volume=quoteFresh?num(quote.tradeVolume,quote.volume,quote.tvol):null;
  const realBuy=quoteFresh?num(quote.realBuyVolume,quote.buyRealVolume):null;
  const realSell=quoteFresh?num(quote.realSellVolume,quote.sellRealVolume):null;
  const realNet=realBuy!==null&&realSell!==null?realBuy-realSell:null;
  const sma20=closes.length>=20?average(closes.slice(-20)):null, sma50=closes.length>=50?average(closes.slice(-50)):null, rsi=calcRsi(closes);
  const e12=ema(closes,12),e26=ema(closes,26), macd=closes.map((_,i)=>Number.isFinite(e12[i])&&Number.isFinite(e26[i])?e12[i]-e26[i]:null).filter(x=>x!==null), signal=ema(macd,9);
  const bullish=macd.length>=10&&signal.length>=10?Number(macd.at(-1)>signal.at(-1)&&macd.at(-2)<=signal.at(-2)):null;
  const bearish=macd.length>=10&&signal.length>=10?Number(macd.at(-1)<signal.at(-1)&&macd.at(-2)>=signal.at(-2)):null;
  const high20=highs.length>=20?Math.max(...highs.slice(-20)):null, low20=lows.length>=20?Math.min(...lows.slice(-20)):null;
  const avgVol=volumes.length>=20?average(volumes.slice(-20)):null, volumeRatio=volume!==null&&avgVol>0?volume/(avgVol*sessionProgress(now)):null;
  const [radar, codal] = await Promise.all([getCachedRadarSnapshot(), getCachedCodalSnapshot()]);
  const radarAt=new Date(radar?.calculatedAt||0).getTime(), radarFresh=Number.isFinite(radarAt)&&radarAt<=Date.now()&&Date.now()-radarAt<=10*60*1000;
  const radarItem=[...(radar?.opportunities?.early||[]),...(radar?.opportunities?.confirmed||[])].find(x=>normalizeSymbol(x.symbol)===normalizeSymbol(symbol));
  let codalImportant=null;
  const codalFetched=new Date(codal?.fetchedAt||0).getTime(); if(codal?.snapshotId&&codalFetched<=Date.now()&&Date.now()-codalFetched<=36*3600000) codalImportant=(codal.announcements||[]).some(x=>normalizeSymbol(x.l18||x.symbol)===normalizeSymbol(symbol)&&/(افشای اطلاعات بااهمیت|اطلاعات بااهمیت|توقف نماد|افزایش سرمایه|دعوت به مجمع)/i.test(String(x.title||'')))?1:0;
  return {
    symbol,lastPrice:livePrice,lastChangePercent:quoteFresh?change:null,volume,closePrice:close,closeChangePercent:closeChange,
    effectivePrice:price,targetPrice:price,stopLoss:price,dailyRise:change,dailyFall:change,
    realMoneyInflow:realNet,realMoneyOutflow:realNet,volumeSurge:volumeRatio,
    sma20Cross:price!==null&&sma20!==null?Number(price>sma20):null,sma50Cross:price!==null&&sma50!==null?Number(price>sma50):null,
    rsiOverbought:rsi,rsiOversold:rsi,macdBullish:bullish,macdBearish:bearish,
    supportBreak:price!==null&&low20!==null?Number(price<low20*.997):null,resistanceBreak:price!==null&&high20!==null?Number(price>high20*1.003):null,
    radarEarly:radarFresh?Number(radarItem?.group==='early'):null,radarConfirmed:radarFresh?Number(radarItem?.group==='confirmed'):null,
    radarInvalidated:null,codalImportant,
    capturedAt:snapshot.snapshotUpdatedAt,dataStatus:'CACHED',source:quoteFresh?'active-market-snapshot':'last-valid-close-and-daily-history',stale:!quoteFresh,sma20,sma50,rsi14:rsi,volumeRatio,netFlow:realNet,radarFresh
  };
}
const METRIC_CACHE_TTL_MS=45000;
async function getCachedRadarSnapshot(){const now=Date.now(),hit=global.__roniyaWatchlistRadarCache;if(hit&&hit.expiresAt>now)return hit.value;let value=null;try{const row=await prisma.appConfig.findUnique({where:{key:'hidden-opportunities-radar:latest'},select:{value:true}});value=JSON.parse(row?.value||'{}');}catch(_){}global.__roniyaWatchlistRadarCache={value,expiresAt:now+30000};return value;}
async function getCachedCodalSnapshot(){const now=Date.now(),hit=global.__roniyaWatchlistCodalCache;if(hit&&hit.expiresAt>now)return hit.value;let value=null;try{value=await require('./codalSnapshot.service.cjs').getCodalSnapshotFromCache();}catch(_){}global.__roniyaWatchlistCodalCache={value,expiresAt:now+60000};return value;}
if(!global.__roniyaWatchlistMetricCache)global.__roniyaWatchlistMetricCache=new Map();
async function getCachedSymbolMetrics(symbol,snapshot){const cache=global.__roniyaWatchlistMetricCache,key=normalizeSymbol(symbol),now=Date.now(),hit=cache.get(key);if(hit&&hit.expiresAt>now)return hit.value;const value=await loadSymbolMetrics(symbol,snapshot);cache.set(key,{value,expiresAt:now+METRIC_CACHE_TTL_MS});if(cache.size>5000){for(const [k,v] of cache){if(v.expiresAt<=now)cache.delete(k);if(cache.size<=4000)break;}}return value;}
async function evaluateArmedRules(userId) {
  const rules=await readRules(userId), armed=rules.filter(rule=>rule.status==='armed'), triggered=[], metrics=new Map();
  let snapshot=null; try { snapshot=await snapshotService.getSnapshot(); } catch (_) {}
  if (!snapshot || snapshot.status!=='FOUND' || !Array.isArray(snapshot.symbols)) return {checked:armed.length,triggered:[]};
  let rulesChanged=false;
  for(const rule of armed) {
    const cacheKey=normalizeSymbol(rule.symbol);
    if(!metrics.has(cacheKey)){try{metrics.set(cacheKey,await getCachedSymbolMetrics(rule.symbol,snapshot));}catch(error){console.warn('[WATCHLIST-ALERT] metric load failed:',rule.symbol,error.message);metrics.set(cacheKey,null);}}
    const quote=metrics.get(cacheKey); if(!quote)continue;
    const values={...quote};
    const pnl=quote.effectivePrice!==null&&quote.effectivePrice!==undefined&&rule.referencePrice>0?((quote.effectivePrice-rule.referencePrice)/rule.referencePrice)*100:null;
    values.profitPercent=pnl; values.lossPercent=pnl;
    if(quote.radarFresh){ if(quote.radarConfirmed===1&&!rule.wasConfirmed){rule.wasConfirmed=true;rulesChanged=true;} values.radarInvalidated=rule.wasConfirmed&&quote.radarConfirmed!==1?1:0; }
    const results=rule.conditions.map(condition=>({ ...condition, value:values[condition.metric]??null, matched:evaluate(values[condition.metric],condition.operator,condition.threshold) }));
    const matched=rule.logic==='OR'?results.some(x=>x.matched):results.every(x=>x.matched); if(!matched)continue;
    const triggeredAt=new Date().toISOString(), nextRule={...rule,status:'triggered',triggeredAt,updatedAt:triggeredAt};
    const index=rules.findIndex(x=>x.id===rule.id); if(index>=0)rules[index]=nextRule;
    const primary=results[0], snapshotEntry={...quote,metric:primary.metric,value:primary.value,ruleId:rule.id};
    triggered.push({rule:nextRule,snapshot:snapshotEntry,conditions:results});
  }
  if(triggered.length){
    await writeRules(userId,rules); const history=await readHistory(userId);
    const entries=triggered.map(item=>({id:`${item.rule.id}-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,ruleId:item.rule.id,symbol:item.rule.symbol,metric:item.rule.metric,operator:item.rule.operator,threshold:item.rule.threshold,value:item.snapshot.value,triggeredAt:item.rule.triggeredAt,logic:item.rule.logic,conditions:item.conditions,snapshot:item.snapshot,dataStatus:item.snapshot.dataStatus,source:item.snapshot.source,stale:item.snapshot.stale}));
    await writeHistory(userId,[...entries.reverse(),...history]);
    if(prisma.notification?.create)for(const entry of entries){try{await prisma.notification.create({data:{userId,title:'هشدار دیده‌بان صادر شد',message:`هشدار دیده‌بان برای نماد ${entry.symbol} فعال شد. برای مشاهده جزئیات، این اعلان را باز کنید.`,type:`wa:${entry.id}`,isRead:false}});}catch(error){console.error('[WATCHLIST-ALERT] notification creation failed:',error.message);}}
  } else if(rulesChanged) { await writeRules(userId,rules); }
  return {checked:armed.length,triggered};
}
async function evaluateAllUsers(){try{const rows=await prisma.userPreference.findMany({where:{key:PREF_KEY},select:{userId:true}});const ids=[...new Set(rows.map(x=>Number(x.userId)).filter(x=>Number.isInteger(x)&&x>0))];for(const id of ids){try{await evaluateArmedRules(id);}catch(error){console.error(`[WATCHLIST-ALERT] auto evaluation failed for user ${id}:`,error.message);}}}catch(error){console.error('[WATCHLIST-ALERT] auto evaluation cycle failed:',error.message);}}
if(!global.__roniyaWatchlistAlertScheduler){global.__roniyaWatchlistAlertScheduler=setInterval(()=>{void evaluateAllUsers();},AUTO_EVALUATE_MS);if(typeof global.__roniyaWatchlistAlertScheduler.unref==='function')global.__roniyaWatchlistAlertScheduler.unref();}
async function getEngineDataStatus() {
  let snapshot = null;
  try { snapshot = await snapshotService.getSnapshot(); } catch (_) {}
  if (!snapshot || snapshot.status !== 'FOUND' || !Array.isArray(snapshot.symbols) || !snapshot.symbols.length) {
    return { dataStatus: 'UNAVAILABLE', source: null, capturedAt: null, stale: true, symbolCount: 0 };
  }
  const capturedAt = snapshot.snapshotUpdatedAt || null;
  const snapshotTime = new Date(capturedAt || 0).getTime();
  const timestampValid = Number.isFinite(snapshotTime) && snapshotTime > 0 && snapshotTime <= Date.now() + 30000;
  const fresh = timestampValid && Date.now() - snapshotTime <= 180000;
  const hasLiveQuote = snapshot.symbols.some(item =>
    item.isStale !== true && num(item.lastPrice, item.lastTradedPrice, item.last, item.pl) !== null
  );
  return {
    dataStatus: fresh && hasLiveQuote ? 'LIVE' : 'CACHED',
    source: snapshot.source || 'versioned-market-snapshot',
    capturedAt,
    stale: !(fresh && hasLiveQuote),
    symbolCount: snapshot.symbols.length
  };
}
module.exports={getUserId,readRules,readHistory,deleteHistoryItem,createRule,updateRule,deleteRule,evaluateArmedRules,getEngineDataStatus};
