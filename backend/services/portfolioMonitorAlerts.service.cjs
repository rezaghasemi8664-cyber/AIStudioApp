'use strict';

const prismaModule = require('../config/prisma.cjs');
const prisma = prismaModule.prisma || prismaModule;
const snapshotService = require('./allSymbolsSnapshot.service.cjs');

const PREF_KEY = 'portfolio_monitor_alerts_v1';
const ALERTS = new Set([
  'targetPrice','stopLoss','profitPercent','lossPercent','dailyRise','dailyFall',
  'realMoneyInflow','realMoneyOutflow','volumeSurge','sma20Cross','sma50Cross',
  'rsiOverbought','rsiOversold','macdBullish','macdBearish','supportBreak','resistanceBreak',
  'radarEarly','radarConfirmed','radarInvalidated','codalImportant'
]);
const DEFAULTS = {
  targetPrice: { enabled: false, threshold: 0 },
  stopLoss: { enabled: false, threshold: 0 },
  profitPercent: { enabled: false, threshold: 5 },
  lossPercent: { enabled: false, threshold: 5 },
  dailyRise: { enabled: false, threshold: 3 },
  dailyFall: { enabled: false, threshold: 3 },
  realMoneyInflow: { enabled: false, threshold: 0 },
  realMoneyOutflow: { enabled: false, threshold: 0 },
  volumeSurge: { enabled: false, threshold: 1.5 },
  sma20Cross: { enabled: false, threshold: 0 },
  sma50Cross: { enabled: false, threshold: 0 },
  rsiOverbought: { enabled: false, threshold: 70 },
  rsiOversold: { enabled: false, threshold: 30 },
  macdBullish: { enabled: false, threshold: 0 },
  macdBearish: { enabled: false, threshold: 0 },
  supportBreak: { enabled: false, threshold: 0 },
  resistanceBreak: { enabled: false, threshold: 0 },
  radarEarly: { enabled: false, threshold: 0 },
  radarConfirmed: { enabled: false, threshold: 0 },
  radarInvalidated: { enabled: false, threshold: 0 },
  codalImportant: { enabled: false, threshold: 0 }
};
const LABELS = {
  targetPrice: 'رسیدن به قیمت هدف', stopLoss: 'رسیدن به حد ضرر',
  profitPercent: 'رسیدن به درصد سود', lossPercent: 'رسیدن به درصد زیان',
  dailyRise: 'رشد روزانه غیرعادی', dailyFall: 'افت روزانه غیرعادی',
  realMoneyInflow: 'خالص حجم خرید حقیقی', realMoneyOutflow: 'خالص حجم فروش حقیقی',
  volumeSurge: 'افزایش غیرعادی حجم', sma20Cross: 'عبور قیمت از SMA20',
  sma50Cross: 'عبور قیمت از SMA50', rsiOverbought: 'RSI در محدوده اشباع خرید',
  rsiOversold: 'RSI در محدوده اشباع فروش', supportBreak: 'شکست حمایت ۲۰روزه',
  resistanceBreak: 'شکست مقاومت ۲۰روزه', radarEarly: 'ورود به فرصت زودهنگام رادار',
  radarConfirmed: 'ورود به فرصت تأییدشده رادار', radarInvalidated: 'از بین رفتن وضعیت تأیید رادار', codalImportant: 'انتشار اطلاعیه مهم کدال'
};

function userIdFromRequest(req) {
  const id = Number(req.user?.id ?? req.user?.userId);
  return Number.isInteger(id) && id > 0 ? id : null;
}
function normalizeSymbol(value) {
  return String(value || '').normalize('NFKC').trim().toUpperCase()
    .replace(/[\u064A\u0649]/g, 'ی').replace(/\u0643/g, 'ک');
}
function parseJson(value, fallback) { try { return JSON.parse(value); } catch (_) { return fallback; } }
function normalizeConfig(input) {
  const result = {};
  for (const [symbolValue, raw] of Object.entries(input && typeof input === 'object' ? input : {})) {
    const symbol = normalizeSymbol(symbolValue);
    if (!symbol || !raw || typeof raw !== 'object') continue;
    const alerts = {};
    for (const key of ALERTS) {
      const current = raw.alerts?.[key] || {};
      const fallback = DEFAULTS[key];
      const threshold = Number(current.threshold ?? fallback.threshold);
      alerts[key] = {
        enabled: current.enabled === true,
        threshold: Number.isFinite(threshold) && threshold >= 0 ? threshold : fallback.threshold,
        active: current.active === true,
        lastValue: Number.isFinite(Number(current.lastValue)) ? Number(current.lastValue) : null,
        wasConfirmed: current.wasConfirmed === true
      };
    }
    result[symbol] = { alerts, lastRadarGroup: raw.lastRadarGroup === 'confirmed' || raw.lastRadarGroup === 'early' ? raw.lastRadarGroup : null, lastCodalKeys: Array.isArray(raw.lastCodalKeys) ? raw.lastCodalKeys.filter(x => typeof x === 'string').slice(-1000) : null };
  }
  return result;
}
async function readConfig(userId) {
  const row = await prisma.userPreference.findUnique({ where: { userId_key: { userId, key: PREF_KEY } } });
  return normalizeConfig(parseJson(row?.value, {}));
}
async function writeConfig(userId, config) {
  await prisma.userPreference.upsert({
    where: { userId_key: { userId, key: PREF_KEY } },
    create: { userId, key: PREF_KEY, value: JSON.stringify(config) },
    update: { value: JSON.stringify(config) }
  });
}
async function getPortfolioSymbols(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { marketSummary: true } });
  const root = parseJson(user?.marketSummary, {});
  const items = Array.isArray(root?.portfolio?.items) ? root.portfolio.items : [];
  const map = new Map();
  for (const item of items) {
    const symbol = normalizeSymbol(item?.symbol);
    const quantity = Number(item?.quantity);
    const entryPrice = Number(item?.buyPrice ?? item?.entryPrice);
    if (!symbol || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(entryPrice) || entryPrice <= 0) continue;
    const previous = map.get(symbol) || { symbol, name: String(item.name || symbol), quantity: 0, cost: 0 };
    previous.quantity += quantity;
    previous.cost += quantity * entryPrice;
    map.set(symbol, previous);
  }
  return map;
}
async function getSettings(userId) {
  const [config, portfolio] = await Promise.all([readConfig(userId), getPortfolioSymbols(userId)]);
  const result = {};
  for (const [symbol, holding] of portfolio) {
    const existing = config[symbol] || { alerts: {} };
    result[symbol] = {
      name: holding.name,
      alerts: Object.fromEntries([...ALERTS].map(key => {
        const saved = existing.alerts[key] || DEFAULTS[key];
        return [key, { enabled: saved.enabled === true, threshold: saved.threshold }];
      }))
    };
  }
  return result;
}
async function saveSymbolSettings(userId, symbolValue, input) {
  const symbol = normalizeSymbol(symbolValue);
  if (!symbol) throw new Error('نماد نامعتبر است.');
  const portfolio = await getPortfolioSymbols(userId);
  if (!portfolio.has(symbol)) throw new Error('این نماد در پایش سبد سهام شما وجود ندارد.');
  const config = await readConfig(userId);
  const previous = config[symbol] || { alerts: {} };
  const incoming = input?.alerts && typeof input.alerts === 'object' ? input.alerts : {};
  const alerts = {};
  for (const key of ALERTS) {
    const fallback = DEFAULTS[key];
    const current = incoming[key] || previous.alerts[key] || fallback;
    const threshold = Number(current.threshold ?? fallback.threshold);
    alerts[key] = {
      enabled: current.enabled === true,
      threshold: Number.isFinite(threshold) && threshold >= 0 ? threshold : fallback.threshold,
      active: current.enabled === true && previous.alerts[key]?.enabled === true ? previous.alerts[key].active === true : false,
      lastValue: current.enabled === true && previous.alerts[key]?.enabled === true ? previous.alerts[key].lastValue ?? null : null
    };
  }
  config[symbol] = { alerts, lastRadarGroup: previous.lastRadarGroup ?? null, lastCodalKeys: previous.lastCodalKeys ?? null };
  await writeConfig(userId, config);
  return (await getSettings(userId))[symbol];
}
function number(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}
function average(values) { return values.length ? values.reduce((a,b)=>a+b,0)/values.length : null; }
function ema(values, period) { if(values.length<period)return []; const k=2/(period+1); const result=[]; let current=average(values.slice(0,period)); result[period-1]=current; for(let i=period;i<values.length;i++){current=values[i]*k+current*(1-k);result[i]=current;} return result; }
function rsi(closes, period = 14) {
  if (closes.length <= period) return null;
  let gain=0, loss=0;
  for(let i=1;i<=period;i++){const d=closes[i]-closes[i-1];gain+=Math.max(0,d);loss+=Math.max(0,-d);}
  gain/=period; loss/=period;
  for(let i=period+1;i<closes.length;i++){const d=closes[i]-closes[i-1];gain=(gain*(period-1)+Math.max(0,d))/period;loss=(loss*(period-1)+Math.max(0,-d))/period;}
  if(loss===0)return gain>0?100:50;
  return 100-(100/(1+gain/loss));
}
function tehranSessionProgress(now) {
  const parts = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  const minutes=Number(p.hour)*60+Number(p.minute);
  return Math.max(0.08,Math.min(1,(minutes-9*60)/(12*60+30-9*60)));
}
function evaluateAlerts(holding, quote, history, volumeHistory, radarItem, now, radarFresh) {
  const price = number(quote.lastPrice, quote.lastTradedPrice);
  const change = number(quote.lastChangePercent, quote.changePercent);
  const realBuy = number(quote.realBuyVolume, quote.buyRealVolume);
  const realSell = number(quote.realSellVolume, quote.sellRealVolume);
  const netFlow = realBuy !== null && realSell !== null ? realBuy-realSell : null;
  const volume = number(quote.tradeVolume, quote.volume);
  const closes = history.map(x=>number(x.close)).filter(x=>x!==null && x>0);
  const highs = history.map(x=>number(x.high)).filter(x=>x!==null && x>0);
  const lows = history.map(x=>number(x.low)).filter(x=>x!==null && x>0);
  const sma20 = closes.length>=20 ? average(closes.slice(-20)) : null;
  const sma50 = closes.length>=50 ? average(closes.slice(-50)) : null;
  const rsi14 = rsi(closes,14);
  const ema12=ema(closes,12), ema26=ema(closes,26);
  const macdLine=closes.map((_,i)=>Number.isFinite(ema12[i])&&Number.isFinite(ema26[i])?ema12[i]-ema26[i]:null);
  const validMacd=macdLine.filter(x=>x!==null);
  const signalLine=ema(validMacd,9);
  const macdBullish=validMacd.length>=10&&signalLine.length>=10?validMacd[validMacd.length-1]>signalLine[signalLine.length-1]&&validMacd[validMacd.length-2]<=signalLine[signalLine.length-2]:null;
  const macdBearish=validMacd.length>=10&&signalLine.length>=10?validMacd[validMacd.length-1]<signalLine[signalLine.length-1]&&validMacd[validMacd.length-2]>=signalLine[signalLine.length-2]:null;
  const high20 = highs.length>=20 ? Math.max(...highs.slice(-20)) : null;
  const low20 = lows.length>=20 ? Math.min(...lows.slice(-20)) : null;
  const avgVolume = volumeHistory.length>=20 ? average(volumeHistory.slice(-20).map(x=>number(x.volume)).filter(x=>x!==null&&x>0)) : null;
  const volumeRatio = volume!==null && avgVolume>0 ? volume/(avgVolume*tehranSessionProgress(now)) : null;
  const entry = holding.cost/holding.quantity;
  const pnlPercent = price!==null && entry>0 ? ((price-entry)/entry)*100 : null;
  const radarGroup = radarItem?.group || null;
  return {
    targetPrice: price!==null && price>=1,
    stopLoss: price!==null && price<=1,
    profitPercent: pnlPercent,
    lossPercent: pnlPercent,
    dailyRise: change,
    dailyFall: change,
    realMoneyInflow: netFlow,
    realMoneyOutflow: netFlow,
    volumeSurge: volumeRatio,
    sma20Cross: price!==null&&sma20!==null ? price>sma20 : null,
    sma50Cross: price!==null&&sma50!==null ? price>sma50 : null,
    rsiOverbought: rsi14,
    rsiOversold: rsi14,
    macdBullish, macdBearish,
    supportBreak: price!==null&&low20!==null ? price<low20*0.997 : null,
    resistanceBreak: price!==null&&high20!==null ? price>high20*1.003 : null,
    radarEarly: radarFresh && radarGroup==='early',
    radarConfirmed: radarFresh && radarGroup==='confirmed',
    radarInvalidated: radarFresh && radarGroup !== 'confirmed',
    radarAvailable: radarFresh,
    context: { price, change, netFlow, volumeRatio, sma20, sma50, rsi14, low20, high20, pnlPercent }
  };
}
function isTriggered(key, state, values) {
  const threshold=Number(state.threshold||0);
  switch(key) {
    case 'targetPrice': return values.context.price!==null && threshold>0 && values.context.price>=threshold;
    case 'stopLoss': return values.context.price!==null && threshold>0 && values.context.price<=threshold;
    case 'profitPercent': return values.context.pnlPercent!==null && values.context.pnlPercent>=threshold;
    case 'lossPercent': return values.context.pnlPercent!==null && values.context.pnlPercent<=-threshold;
    case 'dailyRise': return values.dailyRise!==null && values.dailyRise>=threshold;
    case 'dailyFall': return values.dailyFall!==null && values.dailyFall<=-threshold;
    case 'realMoneyInflow': return values.realMoneyInflow!==null && values.realMoneyInflow>threshold;
    case 'realMoneyOutflow': return values.realMoneyOutflow!==null && values.realMoneyOutflow< -threshold;
    case 'volumeSurge': return values.volumeSurge!==null && values.volumeSurge>=Math.max(1,threshold);
    case 'sma20Cross': return values.sma20Cross===true;
    case 'sma50Cross': return values.sma50Cross===true;
    case 'rsiOverbought': return values.rsiOverbought!==null && values.rsiOverbought>=threshold;
    case 'rsiOversold': return values.rsiOversold!==null && values.rsiOversold<=threshold;
    case 'macdBullish': return values.macdBullish===true;
    case 'macdBearish': return values.macdBearish===true;
    case 'supportBreak': return values.supportBreak===true;
    case 'resistanceBreak': return values.resistanceBreak===true;
    case 'radarEarly': return values.radarEarly===true;
    case 'radarConfirmed': return values.radarConfirmed===true;
    case 'radarInvalidated': return state.wasConfirmed===true && values.radarInvalidated===true;
    default: return false;
  }
}
function formatValue(value) { return value===null||value===undefined?'داده ناموجود':Number(value).toLocaleString('fa-IR',{maximumFractionDigits:2}); }
async function createPortfolioAlertNotification(userId, title, message) {
  await prisma.notification.create({ data: { userId, title, message, type: 'portfolio-alert', isRead: false } });
  const io = global.io;
  if (io && typeof io.to === 'function') {
    try { io.to(`user:${userId}`).emit('notifications:updated', { userId, updatedAt: new Date().toISOString() }); } catch (_) {}
  }
}
async function evaluateAllUsers() {
  const snapshot=await snapshotService.getSnapshot();
  if(snapshot?.status!=='FOUND'||!Array.isArray(snapshot.symbols)||!snapshot.symbols.length)return {users:0,triggered:0};
  const snapshotTime = new Date(snapshot.snapshotUpdatedAt || 0).getTime();
  const snapshotTimeValid = Number.isFinite(snapshotTime) && snapshotTime <= Date.now() + 30000;
  // Do not reject the entire snapshot by age: closing prices and adjusted daily
  // history are still valid inputs for close-based and technical alerts.
  const liveSnapshotFresh = snapshotTimeValid && Date.now() - snapshotTime <= 180000;
  const quoteMap=new Map(snapshot.symbols.map(row=>[normalizeSymbol(row.symbol),row]));
  const users=await prisma.user.findMany({where:{marketSummary:{not:null}},select:{id:true,marketSummary:true}});
  const portfolioMaps=new Map();
  const activeSymbols=new Set();
  for(const user of users) {
    const root=parseJson(user.marketSummary,{});
    const items=Array.isArray(root?.portfolio?.items)?root.portfolio.items:[];
    const map=new Map();
    for(const item of items) {
      const symbol=normalizeSymbol(item?.symbol), quantity=Number(item?.quantity), entry=number(item?.buyPrice,item?.entryPrice);
      if(symbol&&quantity>0&&entry>0){const prev=map.get(symbol)||{symbol,name:item.name||symbol,quantity:0,cost:0};prev.quantity+=quantity;prev.cost+=quantity*entry;map.set(symbol,prev);activeSymbols.add(symbol);}
    }
    portfolioMaps.set(user.id,map);
  }
  const symbols=[...activeSymbols];
  if(!symbols.length)return {users:users.length,triggered:0};
  const from=new Date(Date.now()-120*86400000);
  const chunks=[];for(let i=0;i<symbols.length;i+=800)chunks.push(symbols.slice(i,i+800));
  const [adjustedChunks,volumeChunks,radarRow,preferenceRows]=await Promise.all([
    Promise.all(chunks.map(batch=>prisma.marketDailyAdjusted.findMany({where:{symbol:{in:batch},date:{gte:from}},orderBy:[{symbol:'asc'},{date:'asc'}],select:{symbol:true,date:true,high:true,low:true,close:true}}))),
    Promise.all(chunks.map(batch=>prisma.marketDaily.findMany({where:{symbol:{in:batch},date:{gte:from}},orderBy:[{symbol:'asc'},{date:'asc'}],select:{symbol:true,date:true,volume:true}}))),
    prisma.appConfig.findUnique({where:{key:'hidden-opportunities-radar:latest'},select:{value:true}}),
    prisma.userPreference.findMany({where:{key:PREF_KEY},select:{userId:true,value:true}})
  ]);
  const adjustedRows=adjustedChunks.flat(), volumeRows=volumeChunks.flat();
  const bySymbol=(rows)=>{const m=new Map();for(const row of rows){const key=normalizeSymbol(row.symbol);if(!m.has(key))m.set(key,[]);m.get(key).push(row);}return m;};
  const adjustedBy=bySymbol(adjustedRows), volumeBy=bySymbol(volumeRows);
  const radar=parseJson(radarRow?.value,{});
  const radarCalculatedAt = new Date(radar?.calculatedAt || 0).getTime();
  const radarFresh = Number.isFinite(radarCalculatedAt) && radarCalculatedAt <= Date.now() && Date.now() - radarCalculatedAt <= 10 * 60 * 1000;
  let codalSnapshot=null;
  try { codalSnapshot=await require('./codalSnapshot.service.cjs').getCodalSnapshotFromCache(); } catch(error) { console.warn('[PORTFOLIO-ALERTS] CODAL cache read skipped:',error.message); }
  const codalFetchedAt = new Date(codalSnapshot?.fetchedAt || 0).getTime();
  const codalFresh = Boolean(codalSnapshot?.snapshotId && Number.isFinite(codalFetchedAt) && codalFetchedAt <= Date.now() && Date.now() - codalFetchedAt <= 36 * 60 * 60 * 1000);
  const codalBySymbol=new Map();
  if(codalFresh&&Array.isArray(codalSnapshot.announcements)) {
    for(const item of codalSnapshot.announcements) {
      const symbol=normalizeSymbol(item.l18||item.symbol);
      const title=String(item.title||'');
      if(!symbol||!/(افشای اطلاعات بااهمیت|اطلاعات بااهمیت|توقف نماد|افزایش سرمایه|دعوت به مجمع)/i.test(title))continue;
      if(!codalBySymbol.has(symbol))codalBySymbol.set(symbol,[]);
      codalBySymbol.get(symbol).push(item);
    }
  }
  const radarBy=new Map([...(radar?.opportunities?.early||[]).map(x=>[normalizeSymbol(x.symbol),x]),...(radar?.opportunities?.confirmed||[]).map(x=>[normalizeSymbol(x.symbol),x])]);
  const prefs=new Map(preferenceRows.map(x=>[x.userId,normalizeConfig(parseJson(x.value,{}))]));
  let triggeredCount=0;
  for(const user of users) {
    const holdings=portfolioMaps.get(user.id);
    let config=prefs.get(user.id)||{};
    let changed=false;
    for(const [symbol,holding] of holdings) {
      const quote=quoteMap.get(symbol);
      if(!quote)continue;
      const quoteFresh=liveSnapshotFresh&&quote.isStale!==true;
      const closingPrice=number(quote.closingPrice,quote.closePrice,quote.pc);
      const closingChange=number(quote.closingChangePercent,quote.closeChangePercent,quote.pcp);
      // Fall back to the last valid close for price/return and technical checks.
      // Intraday-only fields are nulled and their alert states are left untouched.
      const effectiveQuote=quoteFresh?quote:{
        ...quote,
        lastPrice:closingPrice,
        lastTradedPrice:closingPrice,
        lastChangePercent:closingChange,
        changePercent:closingChange,
        realBuyVolume:null,
        buyRealVolume:null,
        realSellVolume:null,
        sellRealVolume:null,
        tradeVolume:null,
        volume:null
      };
      const saved=config[symbol]||{alerts:{},lastRadarGroup:null};
      const radarItem=radarBy.get(symbol)||null;
      const nextRadarGroup=radarFresh?(radarItem?.group==='confirmed'?'confirmed':radarItem?.group==='early'?'early':null):saved.lastRadarGroup;
      if(radarFresh&&saved.lastRadarGroup!==nextRadarGroup)changed=true;
      const values=evaluateAlerts(holding,effectiveQuote,adjustedBy.get(symbol)||[],volumeBy.get(symbol)||[],radarItem,new Date(),radarFresh);
      const codalState=saved.alerts.codalImportant||{...DEFAULTS.codalImportant};
      if(codalState.enabled&&codalFresh) {
        const announcements=codalBySymbol.get(symbol)||[];
        const seen=new Set(Array.isArray(saved.lastCodalKeys)?saved.lastCodalKeys:[]);
        const newItems=announcements.filter(item=>item._archiveKey&&!seen.has(item._archiveKey));
        if(!Array.isArray(saved.lastCodalKeys)){saved.lastCodalKeys=announcements.map(item=>item._archiveKey).filter(Boolean).slice(-1000);changed=true;}
        else if(newItems.length) {
          for(const item of newItems) {
            await createPortfolioAlertNotification(user.id,`اطلاعیه مهم کدال: ${symbol}`,`${symbol} — ${String(item.title||'اطلاعیه جدید')} · تاریخ انتشار: ${String(item.datePublish||item.dateSend||'نامشخص')}`);
            triggeredCount++;
          }
          saved.lastCodalKeys=[...saved.lastCodalKeys,...newItems.map(item=>item._archiveKey)].slice(-1000);
          changed=true;
        }
      }
      for(const key of ALERTS) {
        const state=saved.alerts[key]||{...DEFAULTS[key]};
        if(!state.enabled)continue;
        if(!quoteFresh && ['realMoneyInflow','realMoneyOutflow','volumeSurge'].includes(key)) continue;
        const matched=isTriggered(key,state,values);
        if(matched&&!state.active) {
          const label=LABELS[key];
          const details=values.context;
          const detailText=key==='targetPrice'||key==='stopLoss'?formatValue(details.price)+' ریال':
            key==='profitPercent'||key==='lossPercent'?formatValue(details.pnlPercent)+'٪':
            key==='dailyRise'||key==='dailyFall'?formatValue(details.change)+'٪':
            key==='realMoneyInflow'||key==='realMoneyOutflow'?formatValue(details.netFlow)+' سهم':
            key==='volumeSurge'?formatValue(details.volumeRatio)+' برابر':
            key==='rsiOverbought'||key==='rsiOversold'?formatValue(details.rsi14):'شرط هشدار برقرار شد';
          await createPortfolioAlertNotification(user.id,`هشدار ${symbol}: ${label}`,`نماد ${symbol} — ${label}. مقدار ثبت‌شده: ${detailText}.`);
          triggeredCount++;
        }
        if(state.active!==matched){state.active=matched;changed=true;}
        state.lastValue=values.context[key]??null;
        if(values.radarAvailable)state.wasConfirmed=values.radarConfirmed===true;
        saved.alerts[key]=state;
      }
      saved.lastRadarGroup=nextRadarGroup;
      config[symbol]=saved;
    }
    if(changed) {
      await prisma.userPreference.upsert({where:{userId_key:{userId:user.id,key:PREF_KEY}},create:{userId:user.id,key:PREF_KEY,value:JSON.stringify(config)},update:{value:JSON.stringify(config)}});
    }
  }
  return {users:users.length,triggered:triggeredCount};
}
async function startScheduler() {
  if(global.__roniyaPortfolioMonitorAlertsV1)return;
  global.__roniyaPortfolioMonitorAlertsV1=setInterval(()=>{evaluateAllUsers().catch(error=>console.error('[PORTFOLIO-ALERTS] evaluation failed:',error.message));},120000);
  if(global.__roniyaPortfolioMonitorAlertsV1.unref)global.__roniyaPortfolioMonitorAlertsV1.unref();
}
startScheduler();
module.exports={userIdFromRequest,getSettings,saveSymbolSettings,evaluateAllUsers,ALERTS,LABELS,DEFAULTS};
