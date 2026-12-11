'use strict';

const TOOLS = [
  { id: 'capital-increase', title: 'محاسبه‌گر افزایش سرمایه و حق‌تقدم', description: 'محاسبه سهام جدید، حق‌تقدم، آورده نقدی و بهای تمام‌شده پس از افزایش سرمایه.', fields: [
    { name: 'shares', label: 'تعداد سهام فعلی', type: 'number', required: true, min: 1 },
    { name: 'averageCost', label: 'میانگین بهای تمام‌شده هر سهم (ریال)', type: 'number', required: true, min: 0 },
    { name: 'percent', label: 'درصد افزایش سرمایه', type: 'number', required: true, min: 0.01, max: 10000 },
    { name: 'type', label: 'نوع افزایش سرمایه', type: 'select', required: true, options: [{value:'cash',label:'آورده نقدی'},{value:'retained',label:'سود انباشته'},{value:'revaluation',label:'تجدید ارزیابی'},{value:'mixed',label:'ترکیبی'}] },
    { name: 'subscriptionPrice', label: 'قیمت پذیره‌نویسی (ریال)', type: 'number', required: false, min: 0 },
    { name: 'cashPercent', label: 'درصد بخش آورده نقدی (در حالت ترکیبی)', type: 'number', required: false, min: 0, max: 100 }
  ]},
  { id: 'cash-dividend', title: 'محاسبه‌گر سود نقدی سهام', description: 'محاسبه سود ناخالص، کسورات ورودی و سود خالص؛ اطلاعیه مجمع به معنی پرداخت قطعی نیست.', fields: [
    { name: 'symbol', label: 'نماد', type: 'text', required: false },
    { name: 'shares', label: 'تعداد سهام مشمول', type: 'number', required: true, min: 1 },
    { name: 'dps', label: 'سود نقدی هر سهم (ریال)', type: 'number', required: true, min: 0 },
    { name: 'deductionPercent', label: 'درصد کسورات (در صورت اطلاع)', type: 'number', required: false, min: 0, max: 100 }
  ]},
  { id: 'portfolio-simulation', title: 'شبیه‌ساز چندمرحله‌ای معاملات نبض سبد', description: 'سناریوی مستقل با وجه نقد، کارمزد و تخصیص FIFO به Lot؛ سبد واقعی تغییر نمی‌کند.', fields: [
    { name: 'initialCash', label: 'وجه نقد اولیه (ریال)', type: 'number', required: true, min: 0 },
    { name: 'positionsJson', label: 'موقعیت‌های اولیه (JSON)', type: 'textarea', required: false, placeholder: '[{"symbol":"فملی","quantity":100,"averageCost":25000}]' },
    { name: 'tradesJson', label: 'معاملات متوالی (JSON)', type: 'textarea', required: true, placeholder: '[{"side":"buy","symbol":"فملی","quantity":10,"price":26000,"feeRatePct":0.3},{"side":"sell","symbol":"فملی","quantity":5,"price":27000,"feeRatePct":0.3}]' }
  ]},
  { id: 'financial-goal', title: 'برنامه‌ریز هدف مالی', description: 'برآورد سرمایه نهایی، واریز ماهانه لازم و اثر تورم در سناریوهای فرضی.', fields: [
    { name: 'initialCapital', label: 'سرمایه اولیه (ریال)', type: 'number', required: true, min: 0 },
    { name: 'targetAmount', label: 'هدف مالی (ریال)', type: 'number', required: true, min: 1 },
    { name: 'months', label: 'مدت (ماه)', type: 'number', required: true, min: 1, max: 1200 },
    { name: 'monthlyContribution', label: 'واریز ماهانه (ریال)', type: 'number', required: false, min: 0 },
    { name: 'annualReturnPct', label: 'بازده سالانه فرضی (درصد)', type: 'number', required: false, min: -99.99, max: 1000 },
    { name: 'inflationPct', label: 'تورم سالانه فرضی (درصد)', type: 'number', required: false, min: -99.99, max: 1000 }
  ]}
];

function finite(value, name, { required = true, min = -Infinity, max = Infinity } = {}) {
  if (value === undefined || value === null || value === '') {
    if (!required) return null;
    throw Object.assign(new Error(`ورودی «${name}» الزامی است.`), { code: 'INVALID_INPUT', statusCode: 400 });
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw Object.assign(new Error(`مقدار «${name}» معتبر نیست.`), { code: 'INVALID_INPUT', statusCode: 400 });
  return n;
}
function text(value, name, required = true) {
  const s = String(value ?? '').trim();
  if (required && !s) throw Object.assign(new Error(`ورودی «${name}» الزامی است.`), { code: 'INVALID_INPUT', statusCode: 400 });
  return s;
}
function parseArray(value, name, required = true) {
  if (value == null || value === '') { if (!required) return []; throw Object.assign(new Error(`ورودی «${name}» الزامی است.`), { code: 'INVALID_INPUT', statusCode: 400 }); }
  let parsed;
  try { parsed = typeof value === 'string' ? JSON.parse(value) : value; } catch (_) { throw Object.assign(new Error(`ساختار JSON در «${name}» معتبر نیست.`), { code: 'INVALID_INPUT', statusCode: 400 }); }
  if (!Array.isArray(parsed)) throw Object.assign(new Error(`«${name}» باید آرایه JSON باشد.`), { code: 'INVALID_INPUT', statusCode: 400 });
  return parsed;
}
function capitalIncrease(input) {
  const shares = finite(input.shares, 'تعداد سهام', { min: 1 });
  const averageCost = finite(input.averageCost, 'بهای تمام‌شده', { min: 0 });
  const percent = finite(input.percent, 'درصد افزایش سرمایه', { min: 0.01, max: 10000 });
  const type = text(input.type, 'نوع افزایش سرمایه');
  if (!['cash','retained','revaluation','mixed'].includes(type)) throw Object.assign(new Error('نوع افزایش سرمایه معتبر نیست.'), { code:'INVALID_INPUT', statusCode:400 });
  const cashPercent = type === 'cash' ? 100 : type === 'mixed' ? finite(input.cashPercent, 'درصد آورده نقدی', { min:0, max:100 }) : 0;
  const totalNew = shares * percent / 100;
  const rights = totalNew * cashPercent / 100;
  const nonCash = totalNew - rights;
  const subscriptionPrice = rights > 0 ? finite(input.subscriptionPrice, 'قیمت پذیره‌نویسی', { min:0 }) : 0;
  const contribution = rights * subscriptionPrice;
  const finalShares = shares + totalNew;
  const totalCost = shares * averageCost + contribution;
  return { status:'COMPLETED', inputs:{shares,averageCost,percent,type,cashPercent,subscriptionPrice}, result:{newShares:totalNew,rightsShares:rights,nonCashShares:nonCash,subscriptionCost:contribution,finalShares,estimatedAverageCost:finalShares ? totalCost/finalShares : null,originalCost:shares*averageCost,totalCostAfterSubscription:totalCost}, notes:['محاسبه بر مبنای درصد و ورودی‌های اعلام‌شده است؛ گرد کردن تعداد سهام و شرایط اطلاعیه رسمی باید جداگانه کنترل شود.','در افزایش سرمایه از محل آورده نقدی، عدم واریز وجه می‌تواند به فروش حق‌تقدم یا آثار دیگری طبق اطلاعیه منجر شود.'] };
}
function cashDividend(input) {
  const shares = finite(input.shares, 'تعداد سهام', { min:1 });
  const dps = finite(input.dps, 'سود نقدی هر سهم', { min:0 });
  const deductionPercent = finite(input.deductionPercent, 'درصد کسورات', { required:false, min:0, max:100 }) ?? 0;
  const gross = shares * dps, deductions = gross * deductionPercent / 100;
  return { status:'COMPLETED', inputs:{symbol:text(input.symbol,'نماد',false)||null,shares,dps,deductionPercent}, result:{grossDividend:gross,deductions,netDividend:gross-deductions}, notes:['کسورات فقط بر اساس درصدی است که کاربر وارد کرده؛ در صورت نامشخص بودن، صفر فرض شده و باید اصلاح شود.','اعلام DPS یا تصویب سود به‌تنهایی اثبات‌کننده واریز وجه نیست. وضعیت پرداخت باید جداگانه از اطلاعیه یا سامانه پرداخت بررسی شود.'] };
}
function portfolioSimulation(input) {
  const initialCash = finite(input.initialCash, 'وجه نقد اولیه', { min:0 });
  let cash = initialCash;
  const initial = parseArray(input.positionsJson, 'موقعیت‌های اولیه', false);
  const trades = parseArray(input.tradesJson, 'معاملات متوالی');
  if (!trades.length || trades.length > 200) throw Object.assign(new Error('تعداد معاملات باید بین ۱ تا ۲۰۰ باشد.'), { code:'INVALID_INPUT', statusCode:400 });
  const positions = new Map();
  for (const p of initial) {
    const symbol = text(p.symbol,'نماد موقعیت');
    const quantity = finite(p.quantity,'تعداد موقعیت',{min:0});
    const averageCost = finite(p.averageCost,'بهای تمام‌شده موقعیت',{min:0});
    positions.set(symbol,{symbol,lots:quantity?[{quantity,unitCost:averageCost}]:[],realizedPnL:0});
  }
  const ledger=[];
  for (let i=0;i<trades.length;i++) {
    const t=trades[i], side=text(t.side,'نوع معامله'), symbol=text(t.symbol,'نماد معامله');
    if (!['buy','sell'].includes(side)) throw Object.assign(new Error(`نوع معامله شماره ${i+1} باید buy یا sell باشد.`),{code:'INVALID_INPUT',statusCode:400});
    const quantity=finite(t.quantity,'تعداد معامله',{min:0.000001}), price=finite(t.price,'قیمت معامله',{min:0.000001}), feeRatePct=finite(t.feeRatePct,'درصد کارمزد',{required:false,min:0,max:100})??0;
    const gross=quantity*price, fee=gross*feeRatePct/100;
    const position=positions.get(symbol)||{symbol,lots:[],realizedPnL:0};
    if(side==='buy'){
      const total=gross+fee;
      if(total>cash+1e-8) throw Object.assign(new Error(`وجه نقد برای خرید شماره ${i+1} کافی نیست.`),{code:'INSUFFICIENT_CASH',statusCode:400});
      cash-=total;position.lots.push({quantity,unitCost:(gross+fee)/quantity});
      ledger.push({index:i+1,side,symbol,quantity,price,gross,fee,cashAfter:cash,realizedPnL:0});
    } else {
      const available=position.lots.reduce((s,l)=>s+l.quantity,0);
      if(quantity>available+1e-8) throw Object.assign(new Error(`تعداد قابل فروش نماد ${symbol} در معامله شماره ${i+1} کافی نیست.`),{code:'INSUFFICIENT_SHARES',statusCode:400});
      let remaining=quantity,allocatedCost=0;
      while(remaining>1e-8){const lot=position.lots[0],take=Math.min(remaining,lot.quantity);allocatedCost+=take*lot.unitCost;lot.quantity-=take;remaining-=take;if(lot.quantity<=1e-8)position.lots.shift();}
      const net=gross-fee, realized=net-allocatedCost;cash+=net;position.realizedPnL+=realized;
      ledger.push({index:i+1,side,symbol,quantity,price,gross,fee,allocatedCost,netProceeds:net,realizedPnL:realized,cashAfter:cash});
    }
    positions.set(symbol,position);
  }
  const rows=[...positions.values()].map(p=>({symbol:p.symbol,quantity:p.lots.reduce((s,l)=>s+l.quantity,0),costBasis:p.lots.reduce((s,l)=>s+l.quantity*l.unitCost,0),averageCost:(()=>{const q=p.lots.reduce((s,l)=>s+l.quantity,0);return q?p.lots.reduce((s,l)=>s+l.quantity*l.unitCost,0)/q:null;})(),realizedPnL:p.realizedPnL}));
  return {status:'COMPLETED',inputs:{initialCash,tradesCount:trades.length},result:{cashBalance:cash,positions:rows,totalRealizedPnL:rows.reduce((s,p)=>s+p.realizedPnL,0),ledger},notes:['تخصیص فروش با روش FIFO انجام شده است.','کارمزد هر معامله بر اساس feeRatePct همان ردیف محاسبه می‌شود؛ هیچ تعرفه‌ای به‌صورت پیش‌فرض حدس زده نشده است.','این سناریو مستقل است و هیچ تغییری در سبد واقعی یا سفارش کارگزاری ایجاد نمی‌کند.','سود تحقق‌نیافته بدون قیمت روز معتبر محاسبه نمی‌شود و در این خروجی درج نشده است.']};
}
function financialGoal(input) {
  const initialCapital=finite(input.initialCapital,'سرمایه اولیه',{min:0}), targetAmount=finite(input.targetAmount,'هدف مالی',{min:0.01}), months=finite(input.months,'مدت',{min:1,max:1200});
  const monthlyContribution=finite(input.monthlyContribution,'واریز ماهانه',{required:false,min:0})??0;
  const annualReturnPct=finite(input.annualReturnPct,'بازده سالانه',{required:false,min:-99.99,max:1000})??0;
  const inflationPct=finite(input.inflationPct,'تورم سالانه',{required:false,min:-99.99,max:1000})??0;
  const r=Math.pow(1+annualReturnPct/100,1/12)-1, infl=Math.pow(1+inflationPct/100,1/12)-1;
  const factor=Math.pow(1+r,months), annuity=Math.abs(r)<1e-12?months:(factor-1)/r;
  const projected=initialCapital*factor+monthlyContribution*annuity;
  const requiredMonthly=Math.max(0,(targetAmount-initialCapital*factor)/annuity);
  const realValue=projected/Math.pow(1+infl,months);
  return {status:'COMPLETED',inputs:{initialCapital,targetAmount,months,monthlyContribution,annualReturnPct,inflationPct},result:{projectedValue:projected,requiredMonthlyContribution:requiredMonthly,remainingGap:Math.max(0,targetAmount-projected),targetReached:projected>=targetAmount,realValueAfterInflation:realValue,monthlyReturnPct:r*100},notes:['بازده و تورم صرفاً فرض سناریو هستند و تضمین یا پیش‌بینی بازار نیستند.','واریزها در پایان هر ماه فرض شده‌اند.','اگر نرخ بازده صفر باشد، محاسبه با فرمول خطی انجام می‌شود.']};
}
function executeTool(toolId,input={}) {
  const tool=TOOLS.find(t=>t.id===toolId);
  if(!tool) throw Object.assign(new Error('ابزار درخواستی شناخته نشد.'),{code:'UNKNOWN_TOOL',statusCode:404});
  if(!input||typeof input!=='object'||Array.isArray(input)) throw Object.assign(new Error('ورودی ابزار باید یک شیء باشد.'),{code:'INVALID_INPUT',statusCode:400});
  const calculators={'capital-increase':capitalIncrease,'cash-dividend':cashDividend,'portfolio-simulation':portfolioSimulation,'financial-goal':financialGoal};
  const output=calculators[toolId](input);
  return {toolId,title:tool.title,...output,calculatedAt:new Date().toISOString(),dataSources:['ورودی‌های کاربر','موتور محاسبات قطعی رونیا'],warnings:[]};
}
module.exports={TOOLS,executeTool,capitalIncrease,cashDividend,portfolioSimulation,financialGoal};
