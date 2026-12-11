'use strict';
const MIN_CANDLES=50, MAX_AGE_DAYS=7;
const num=v=>v===null||v===undefined||v===''?null:(Number.isFinite(Number(v))?Number(v):null);
function json(v){try{const x=JSON.parse(v||'{}');return x&&typeof x==='object'&&!Array.isArray(x)?x:{};}catch(_){return {};}}
function marketOpen(now){const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Tehran',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(now).map(x=>[x.type,x.value]));const m=Number(p.hour)*60+Number(p.minute);return ['Sat','Sun','Mon','Tue','Wed'].includes(p.weekday)&&m>=540&&m<750;}
function fresh(row,now){if(!row||row.isStale)return false;const d=new Date(row.updatedAt||0),age=now-d.getTime();return Number.isFinite(d.getTime())&&age>=0&&age<=(marketOpen(now)?300000:MAX_AGE_DAYS*86400000);}
function candle(x){if(!x)return null;const open=num(x.open),high=num(x.high),low=num(x.low),close=num(x.close);if([open,high,low,close].some(v=>v===null||v<=0)||high<low||high<open||high<close||low>open||low>close)return null;return {date:x.date||null,open,high,low,close,volume:num(x.volume)||0,value:num(x.value)||0,trades:num(x.trades??x.count)||0};}
function createReadOnlyProvider({prisma,now=()=>new Date()}={}) {
 if(!prisma)throw new Error('Prisma is required');
 async function readSymbol(symbol){
  const name=String(symbol||'').trim();if(!name)throw Object.assign(new Error('نماد مشخص نشده است.'),{statusCode:400,code:'SYMBOL_REQUIRED'});
  const at=now();
  const [q,v]=await Promise.all([
   prisma.marketSymbolCurrent.findUnique({where:{symbol:name},select:{symbol:true,name:true,lastPrice:true,closePrice:true,changePercent:true,closeChangePercent:true,volume:true,value:true,tradeCount:true,realBuyVolume:true,realSellVolume:true,legalBuyVolume:true,legalSellVolume:true,updatedAt:true,source:true,isStale:true,dataJson:true}}),
   prisma.marketTechnicalCacheVersion.findFirst({where:{status:'ACTIVE'},orderBy:{publishedAt:'desc'},select:{id:true,marketDate:true,publishedAt:true,source:true}})
  ]);
  const warnings=[];let market=null;
  if(fresh(q,at)){
   const raw=json(q.dataJson),last=num(q.lastPrice)??num(raw.lastPrice??raw.lastTradedPrice),close=num(q.closePrice)??num(raw.closingPrice??raw.closePrice),avg=num(raw.averagePrice)??last??close;
   const rb=num(q.realBuyVolume)??num(raw.realBuyVolume),rs=num(q.realSellVolume)??num(raw.realSellVolume),lb=num(q.legalBuyVolume)??num(raw.legalBuyVolume),ls=num(q.legalSellVolume)??num(raw.legalSellVolume);
   const real=num(raw.realMoneyFlow)??(rb!==null&&rs!==null&&avg!==null?(rb-rs)*avg:null),legal=num(raw.legalMoneyFlow)??(lb!==null&&ls!==null&&avg!==null?(lb-ls)*avg:null);
   market={...raw,symbol:q.symbol,name:q.name||raw.name||q.symbol,lastPrice:last,closingPrice:close,changePercent:num(q.changePercent)??num(raw.lastChangePercent??raw.changePercent),closeChangePercent:num(q.closeChangePercent)??num(raw.closingChangePercent),tradedVolume:num(q.volume)??num(raw.tradeVolume??raw.volume),tradedValue:num(q.value)??num(raw.tradedValue??raw.value),tradeCount:num(q.tradeCount)??num(raw.tradeCount),pe:num(raw.pe),eps:num(raw.eps),realMoneyFlow:real,legalMoneyFlow:legal,netMoneyFlow:num(raw.netMoneyFlow)??(real!==null&&legal!==null?real+legal:real),updatedAt:q.updatedAt,source:q.source||'MarketSymbolCurrent'};
  }else warnings.push(q?'Snapshot قیمت قدیمی یا نامعتبر است و استفاده نشد.':'قیمت نماد در Snapshot بازار موجود نیست.');
  let history=[],cache=null;
  if(v){
   const c=await prisma.marketTechnicalCacheSymbol.findUnique({where:{versionId_symbol:{versionId:v.id,symbol:name}},select:{candleCount:true,payloadJson:true,calculatedAt:true}});
   if(c){const payload=json(c.payloadJson),date=new Date(v.marketDate),age=at-date.getTime(),ok=Number.isFinite(date.getTime())&&age>=0&&age<=MAX_AGE_DAYS*86400000;
    history=(Array.isArray(payload.analysisHistoryCandles)?payload.analysisHistoryCandles:[]).map(candle).filter(Boolean).reverse();
    cache={versionId:v.id,marketDate:v.marketDate,publishedAt:v.publishedAt,calculatedAt:c.calculatedAt,candleCount:history.length,historyStatus:payload.historyQuality?.status||null,fresh:ok};
    if(!ok){history=[];warnings.push('نسخه کش تکنیکال قدیمی است و در محاسبه استفاده نشد.');}else if(history.length<MIN_CANDLES)warnings.push('تاریخچه کش تکنیکال کمتر از ۵۰ کندل معتبر دارد.');
   }else warnings.push('نماد در نسخه فعال کش تکنیکال وجود ندارد.');
  }else warnings.push('نسخه فعال کش تکنیکال در دسترس نیست.');
  let adjusted=[];
  try{const rows=await prisma.marketDailyAdjusted.findMany({where:{symbol:name},orderBy:{date:'desc'},take:22,select:{date:true,close:true}});adjusted=rows.reverse().map(x=>({date:x.date,close:num(x.close)})).filter(x=>x.close!==null&&x.close>0);}catch(_){warnings.push('تاریخچه تعدیل‌شده فعلاً در دسترس نیست.');}
  return {symbol:name,market,history,adjustedHistory:adjusted,technicalCache:cache,warnings,sources:{market:market?'MarketSymbolCurrent':null,history:history.length?'MarketTechnicalCache':null,adjustedHistory:adjusted.length?'MarketDailyAdjusted':null},calculatedAt:at.toISOString()};
 }
 return {readSymbol};
}
let singleton;
function get(){if(!singleton){const p=require('../config/prisma.cjs');singleton=createReadOnlyProvider({prisma:p.prisma||p});}return singleton;}
module.exports={createReadOnlyProvider,readSymbol:s=>get().readSymbol(s)};
