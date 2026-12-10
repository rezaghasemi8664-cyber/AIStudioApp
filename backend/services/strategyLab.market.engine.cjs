'use strict';

const prismaModule = require('../config/prisma.cjs');
const prisma = prismaModule.prisma || prismaModule;
const allSymbols = require('./allSymbolsSnapshot.service.cjs');

const TYPES = new Set([
  'sma-crossover','adx-dmi','macd','rsi','roc-momentum',
  'donchian-breakout','bollinger-squeeze','bollinger-mean-reversion',
  'stochastic-mean-reversion','volume-confirmed-trend','atr-trailing-stop','custom'
]);
const n = v => Number.isFinite(Number(v)) ? Number(v) : null;
const avg = a => a.length ? a.reduce((s,v)=>s+v,0)/a.length : null;
function ema(a,p){const out=Array(a.length).fill(null), k=2/(p+1);let seed=null;for(let i=0;i<a.length;i++){if(i+1<p)continue;if(seed===null)seed=avg(a.slice(0,p));else seed= a[i]*k+seed*(1-k);out[i]=seed;}return out;}
function sma(a,p){return a.map((_,i)=>i+1<p?null:avg(a.slice(i-p+1,i+1)));}
function rollingMax(a,p,i){return i+1<p?null:Math.max(...a.slice(i-p+1,i+1));}
function rollingMin(a,p,i){return i+1<p?null:Math.min(...a.slice(i-p+1,i+1));}
function indicators(c){
 const close=c.map(x=>x.close), high=c.map(x=>x.high), low=c.map(x=>x.low), volume=c.map(x=>x.volume||0);
 const s20=sma(close,20),s50=sma(close,50),e10=ema(close,10),e30=ema(close,30);
 const ema12=ema(close,12),ema26=ema(close,26),macd=close.map((_,i)=>ema12[i]===null||ema26[i]===null?null:ema12[i]-ema26[i]);
 const signal=Array(close.length).fill(null), macdStart=macd.findIndex(x=>x!==null);
 if(macdStart>=0&&macdStart+8<macd.length){let sig=avg(macd.slice(macdStart,macdStart+9));signal[macdStart+8]=sig;for(let i=macdStart+9;i<macd.length;i++){sig=macd[i]*(2/10)+sig*(1-2/10);signal[i]=sig;}}
 const rsi=Array(close.length).fill(null);let gain=0,loss=0;
 for(let i=1;i<close.length;i++){const d=close[i]-close[i-1];if(i<=14){gain+=Math.max(0,d);loss+=Math.max(0,-d);if(i===14)rsi[i]=loss===0?100:100-100/(1+gain/14/(loss/14));}else{gain=(gain*13+Math.max(0,d))/14;loss=(loss*13+Math.max(0,-d))/14;rsi[i]=loss===0?100:100-100/(1+gain/loss);}}
 const roc=close.map((v,i)=>i<12?null:(v/close[i-12]-1)*100);
 const tr=close.map((v,i)=>i===0?high[i]-low[i]:Math.max(high[i]-low[i],Math.abs(high[i]-close[i-1]),Math.abs(low[i]-close[i-1])));
 const atr=sma(tr,14);
 const plus=Array(close.length).fill(0),minus=Array(close.length).fill(0);
 for(let i=1;i<close.length;i++){const up=high[i]-high[i-1],dn=low[i-1]-low[i];plus[i]=up>dn&&up>0?up:0;minus[i]=dn>up&&dn>0?dn:0;}
 const pdi=close.map((_,i)=>atr[i]?100*(sma(plus,14)[i]||0)/atr[i]:null),mdi=close.map((_,i)=>atr[i]?100*(sma(minus,14)[i]||0)/atr[i]:null);
 const dx=close.map((_,i)=>pdi[i]===null||mdi[i]===null||pdi[i]+mdi[i]===0?null:100*Math.abs(pdi[i]-mdi[i])/(pdi[i]+mdi[i]));
 const adx=close.map((_,i)=>{const a=dx.slice(Math.max(0,i-13),i+1).filter(x=>x!==null);return a.length===14?avg(a):null;});
 const mid=sma(close,20), sd=close.map((_,i)=>i<19?null:Math.sqrt(avg(close.slice(i-19,i+1).map(x=>(x-(mid[i]||0))**2))));
 const upper=mid.map((v,i)=>v===null?null:v+2*(sd[i]||0)),lower=mid.map((v,i)=>v===null?null:v-2*(sd[i]||0));
 const width=mid.map((v,i)=>v?((upper[i]-lower[i])/v)*100:null);
 const stK=close.map((v,i)=>{const lo=rollingMin(low,14,i),hi=rollingMax(high,14,i);return lo===null||hi===lo?null:100*(v-lo)/(hi-lo);});
 const stD=sma(stK.map(x=>x===null?0:x),3).map((x,i)=>stK[i]===null?null:x);
 const volAvg=sma(volume,20);
 return {close,high,low,volume,s20,s50,e10,e30,macd,signal,rsi,roc,atr,pdi,mdi,adx,mid,upper,lower,width,stK,stD,volAvg};
}
function customCondition(rule,ind,i){
 const key=String(rule.indicator||'rsi'),v=ind[key]?.[i],threshold=n(rule.value);
 if(v===null||v===undefined||threshold===null)return false;
 const prev=ind[key]?.[i-1];
 switch(rule.operator){case '<':return v<threshold;case '<=':return v<=threshold;case '>':return v>threshold;case '>=':return v>=threshold;case 'crossAbove':return prev!==null&&prev<=threshold&&v>threshold;case 'crossBelow':return prev!==null&&prev>=threshold&&v<threshold;default:return false;}
}
function signals(type,ind,cfg,i){
 const p=cfg.params||{},v=ind.close[i],prev=ind.close[i-1],r=ind.rsi[i],r0=ind.rsi[i-1];
 const s=Number(p.shortPeriod)||10,l=Number(p.longPeriod)||30;
 const entryMethod=(p.entryMode||'AND')==='OR'?'some':'every';
 const exitMethod=(p.exitMode||'AND')==='OR'?'some':'every';
 switch(type){
 case 'sma-crossover': {const a=(p.averageType||'SMA')==='EMA'?ema(ind.close,s):sma(ind.close,s),b=(p.averageType||'SMA')==='EMA'?ema(ind.close,l):sma(ind.close,l);return {buy:a[i-1]<=b[i-1]&&a[i]>b[i],sell:a[i-1]>=b[i-1]&&a[i]<b[i]};}
 case 'adx-dmi': return {buy:ind.adx[i]>=20&&ind.pdi[i]>ind.mdi[i],sell:ind.pdi[i]<ind.mdi[i]||ind.adx[i]<16};
 case 'macd': return {buy:ind.macd[i-1]<=ind.signal[i-1]&&ind.macd[i]>ind.signal[i],sell:ind.macd[i-1]>=ind.signal[i-1]&&ind.macd[i]<ind.signal[i]};
 case 'rsi': return {buy:r0<=30&&r>30,sell:r>=70};
 case 'roc-momentum': return {buy:ind.roc[i-1]<=0&&ind.roc[i]>0,sell:ind.roc[i]<0};
 case 'donchian-breakout': return {buy:v>rollingMax(ind.high,20,i-1),sell:v<rollingMin(ind.low,10,i-1)};
 case 'bollinger-squeeze': {const minW=Math.min(...ind.width.slice(Math.max(0,i-60),i).filter(x=>x!==null));return {buy:ind.width[i-1]!==null&&ind.width[i-1]<=minW*1.15&&v>ind.upper[i],sell:v<ind.mid[i]};}
 case 'bollinger-mean-reversion': return {buy:prev>=ind.lower[i-1]&&v<ind.lower[i],sell:v>=ind.mid[i]};
 case 'stochastic-mean-reversion': return {buy:ind.stK[i-1]<=ind.stD[i-1]&&ind.stK[i]>ind.stD[i]&&ind.stK[i]<20,sell:ind.stK[i]>80||ind.stK[i]<ind.stD[i]};
 case 'volume-confirmed-trend': return {buy:ind.s20[i]>ind.s50[i]&&v>ind.s20[i]&&ind.volume[i]>1.5*(ind.volAvg[i]||0),sell:v<ind.s20[i]};
 case 'atr-trailing-stop': return {buy:prev<=ind.s20[i-1]&&v>ind.s20[i],sell:v<ind.s20[i]};
 case 'custom': {const en=Array.isArray(p.entryRules)?p.entryRules:[],ex=Array.isArray(p.exitRules)?p.exitRules:[];return {buy:en.length>0&&en[entryMethod](x=>customCondition(x,ind,i)),sell:ex.length>0&&ex[exitMethod](x=>customCondition(x,ind,i))};}
 default:return {buy:false,sell:false};
 }
}
function backtest(c,type,cfg){
 const ind=indicators(c),fee= Math.max(0,Math.min(.1,n(cfg.feePercent)??.001)),initial=Math.max(100000,n(cfg.initialCapital)||100000000);
 let cash=initial,qty=0,entry=0,peakClose=0,stop=null,maxDD=0,peak=initial,trades=0,wins=0,losses=0,grossWin=0,grossLoss=0;
 
 for(let i=1;i<c.length;i++){
   const sig=signals(type,ind,cfg,i-1),price= c[i].open>0?c[i].open:c[i].close;
   if(qty>0&&type==='atr-trailing-stop'){
     peakClose=Math.max(peakClose,c[i-1].close);const a=ind.atr[i-1];if(a)stop=Math.max(stop||0,peakClose-3*a);
     if(stop&&c[i].low<=stop){const exit=c[i].open<stop?c[i].open:stop;const gross=qty*exit,fees=gross*fee,pnl=gross-entry*qty-fees;cash+=gross-fees;qty=0;trades++;if(pnl>0){wins++;grossWin+=pnl}else{losses++;grossLoss+=Math.abs(pnl)}stop=null;}
   } else if(qty>0&&sig.sell){const gross=qty*price,fees=gross*fee,pnl=gross-entry*qty-fees;cash+=gross-fees;qty=0;trades++;if(pnl>0){wins++;grossWin+=pnl}else{losses++;grossLoss+=Math.abs(pnl)}}
   else if(qty===0&&sig.buy){const q=Math.floor(cash/(price*(1+fee)));if(q>0){const gross=q*price,fees=gross*fee;cash-=gross+fees;qty=q;entry=price;peakClose=c[i-1].close;stop=type==='atr-trailing-stop'&&ind.atr[i-1]?price-3*ind.atr[i-1]:null;}}
   const equity=cash+qty*c[i].close;peak=Math.max(peak,equity);if(peak>0)maxDD=Math.min(maxDD,(equity/peak-1)*100); 
 }
 const finalValue=cash+qty*c[c.length-1].close,ret=(finalValue/initial-1)*100;
 return {returnPercent:ret,maxDrawdown:maxDD,tradeCount:trades,winRate:trades?wins/trades*100:null,profitFactor:grossLoss?grossWin/grossLoss:null,finalValue,initialCapital:initial,openPosition:qty>0};
}
async function loadMarketUniverse(historyDays=400){
 const snap=await allSymbols.getSnapshot();
 if(snap.status!=='FOUND'||!Array.isArray(snap.symbols)||!snap.symbols.length)throw Object.assign(new Error('اسنپ‌شات معتبر کل بازار در دسترس نیست؛ محاسبه متوقف شد.'),{statusCode:503,code:'STRATEGY_MARKET_SNAPSHOT_UNAVAILABLE'});
 const symbols=[...new Set(snap.symbols.map(x=>String(x.symbol||'').trim()).filter(Boolean))];
 const cutoff=new Date(Date.now()-historyDays*86400000);
 const map=new Map();
 const volumeMap=new Map();
 for(let start=0;start<symbols.length;start+=80){
  const batch=symbols.slice(start,start+80);
  const rows=await prisma.marketDailyAdjusted.findMany({where:{symbol:{in:batch},date:{gte:cutoff}},select:{symbol:true,date:true,open:true,high:true,low:true,close:true},orderBy:[{symbol:'asc'},{date:'asc'}]});
  const volumes=await prisma.marketDaily.findMany({where:{symbol:{in:batch},date:{gte:cutoff}},select:{symbol:true,date:true,volume:true}});
  for(const v of volumes){const key=v.symbol+'|'+v.date.toISOString().slice(0,10);volumeMap.set(key,Number(v.volume)||0);}
  for(const r of rows){if(!map.has(r.symbol))map.set(r.symbol,[]);const date=r.date.toISOString().slice(0,10);map.get(r.symbol).push({date,open:Number(r.open),high:Number(r.high),low:Number(r.low),close:Number(r.close),volume:volumeMap.get(r.symbol+'|'+date)||0});}
 }
 return {symbols,snapshotUpdatedAt:snap.snapshotUpdatedAt||null,snapshotDate:snap.snapshotDate||null,histories:map};
}
async function compareMarketStrategies(strategies,opts={}){
 const {symbols,snapshotUpdatedAt,snapshotDate,histories}=await loadMarketUniverse();
 const results=[];
 for(const strategy of strategies){
  const bySymbol=[];let skipped=0;
  for(const symbol of symbols){
   const candles=(histories.get(symbol)||[]).filter(c=>c.open>0&&c.high>0&&c.low>0&&c.close>0);
   if(candles.length<60){skipped++;continue;}
   try{const r=backtest(candles,strategy.strategy,strategy);bySymbol.push({symbol,...r});}catch(_){skipped++;}
  }
  const returns=bySymbol.map(x=>x.returnPercent).filter(Number.isFinite);
  const avgReturn=returns.length?avg(returns):null;
  const avgDD=bySymbol.length?avg(bySymbol.map(x=>x.maxDrawdown)):null;
  const totalTrades=bySymbol.reduce((s,x)=>s+x.tradeCount,0);
  const closed=bySymbol.filter(x=>x.winRate!==null);
  const winRate=closed.length?avg(closed.map(x=>x.winRate)):null;
  results.push({id:strategy.id,name:strategy.name,strategy:strategy.strategy,success:bySymbol.length>0,eligibleSymbols:bySymbol.length,skippedSymbols:skipped,marketAverageReturnPercent:avgReturn,marketAverageMaxDrawdown:avgDD,marketAverageWinRate:winRate,totalTrades,topSymbols:[...bySymbol].sort((a,b)=>b.returnPercent-a.returnPercent).slice(0,10),bottomSymbols:[...bySymbol].sort((a,b)=>a.returnPercent-b.returnPercent).slice(0,10)});
 }
 return {scope:'ALL_MARKET',marketDate:snapshotDate,snapshotUpdatedAt,symbolCount:symbols.length,historySource:'MarketDailyAdjusted (database only)',dataStatus:'CACHED',strategies:results,note:'بازده بازار میانگین ساده بازده نمادهای دارای حداقل ۶۰ کندل است؛ این عدد بازده یک سبد سرمایه‌گذاری واقعی با وزن‌دهی و محدودیت نقدشوندگی نیست.'};
}
module.exports={TYPES,compareMarketStrategies};
