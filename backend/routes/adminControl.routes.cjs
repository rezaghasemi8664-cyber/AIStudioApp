'use strict';

const express = require('express');
const router = express.Router();
const prismaModule = require('../config/prisma.cjs');
const prisma = prismaModule.prisma || prismaModule;
const authMiddleware = require('../middlewares/auth.middleware.cjs');

const MODULES = [
  'dashboard','users','subscriptions','analysis','market','scalping','ai','prompts','history','notifications',
  'monitoring','reports','security','settings','maintenance','updates','backup','payments','roles','audit','sessions','api','infrastructure'
];
const MODULE_TITLES = {
  dashboard:'داشبورد مدیریتی', users:'مدیریت کاربران', subscriptions:'اشتراک‌ها و اعتبار', analysis:'مدیریت تحلیل‌ها', market:'مدیریت بازار',
  scalping:'نوسان‌گیری', ai:'هوش مصنوعی', prompts:'پرامپت‌ها', history:'تاریخچه تحلیل‌ها', notifications:'اطلاع‌رسانی', monitoring:'مانیتورینگ سیستم',
  reports:'گزارش‌ها', security:'امنیت و دسترسی', settings:'تنظیمات سامانه', maintenance:'حالت تعمیرات', updates:'بروزرسانی و استقرار',
  backup:'پشتیبان‌گیری و بازیابی', payments:'پرداخت‌ها و تراکنش‌ها', roles:'نقش‌ها و مجوزها', audit:'گزارش Audit Log', sessions:'نشست‌ها', api:'سرویس‌ها و APIها', infrastructure:'سلامت زیرساخت'
};
function uid(req) { return Number(req.user && (req.user.id || req.user.userId)); }
function fail(res,status,message,details){return res.status(status).json({success:false,message,...(details?{details}:{})});}
function validateModule(value){return typeof value==='string'&&MODULES.includes(value);}
async function ensureTables(){
 await prisma.$executeRawUnsafe(`
 IF OBJECT_ID(N'dbo.AdminControlRecord',N'U') IS NULL BEGIN CREATE TABLE dbo.AdminControlRecord(id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,moduleKey NVARCHAR(50) NOT NULL UNIQUE,title NVARCHAR(200) NOT NULL,enabled BIT NOT NULL CONSTRAINT DF_AdminControlRecord_enabled DEFAULT 1,configJson NVARCHAR(MAX) NULL,version INT NOT NULL CONSTRAINT DF_AdminControlRecord_version DEFAULT 1,updatedBy INT NULL,createdAt DATETIME2 NOT NULL CONSTRAINT DF_AdminControlRecord_createdAt DEFAULT SYSDATETIME(),updatedAt DATETIME2 NOT NULL CONSTRAINT DF_AdminControlRecord_updatedAt DEFAULT SYSDATETIME()); END;
 IF OBJECT_ID(N'dbo.AdminAuditLog',N'U') IS NULL BEGIN CREATE TABLE dbo.AdminAuditLog(id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,adminUserId INT NULL,action NVARCHAR(100) NOT NULL,moduleKey NVARCHAR(50) NULL,targetId NVARCHAR(100) NULL,method NVARCHAR(10) NULL,path NVARCHAR(500) NULL,statusCode INT NULL,ipAddress NVARCHAR(100) NULL,userAgent NVARCHAR(500) NULL,detailsJson NVARCHAR(MAX) NULL,createdAt DATETIME2 NOT NULL CONSTRAINT DF_AdminAuditLog_createdAt DEFAULT SYSDATETIME()); CREATE INDEX IX_AdminAuditLog_createdAt ON dbo.AdminAuditLog(createdAt); CREATE INDEX IX_AdminAuditLog_moduleKey ON dbo.AdminAuditLog(moduleKey); END;`);
 for(const key of MODULES) await prisma.$executeRawUnsafe(`IF NOT EXISTS(SELECT 1 FROM dbo.AdminControlRecord WHERE moduleKey=@p1) INSERT INTO dbo.AdminControlRecord(moduleKey,title,enabled,configJson,version) VALUES(@p1,@p2,1,@p3,1);`,key,MODULE_TITLES[key],JSON.stringify({description:MODULE_TITLES[key],updatedFrom:'admin-control'}));
}
async function writeAudit(req,action,moduleKey,targetId,statusCode,details){try{await ensureTables();await prisma.$executeRawUnsafe(`INSERT INTO dbo.AdminAuditLog(adminUserId,action,moduleKey,targetId,method,path,statusCode,ipAddress,userAgent,detailsJson) VALUES(@p1,@p2,@p3,@p4,@p5,@p6,@p7,@p8,@p9,@p10)`,uid(req)||null,action,moduleKey||null,targetId==null?null:String(targetId),req.method,req.originalUrl,statusCode||null,req.ip||null,String(req.get('user-agent')||'').slice(0,500),details?JSON.stringify(details):null);}catch(e){console.error('[ADMIN-AUDIT]',e.message);}}
async function requireAdmin(req,res,next){const id=uid(req);if(!id)return fail(res,401,'احراز هویت الزامی است.');try{const user=await prisma.user.findUnique({where:{id},include:{Role:{include:{permissions:{include:{permission:true}}}}}});if(!user||!user.Role)return fail(res,403,'دسترسی مدیریت مجاز نیست.');const role=String(user.Role.name||'').toLowerCase();if(role!=='admin'&&role!=='superadmin'&&user.roleId!==1)return fail(res,403,'این عملیات فقط برای ادمین مجاز است.');req.adminUser=user;req.adminPermissions=(user.Role.permissions||[]).map(x=>x.permission&&x.permission.key).filter(Boolean);next();}catch(e){console.error('[ADMIN-CONTROL] auth:',e.message);return fail(res,500,'خطا در بررسی دسترسی ادمین.');}}
router.use(authMiddleware,requireAdmin);
router.get('/modules',async(req,res)=>{try{await ensureTables();const rows=await prisma.$queryRawUnsafe(`SELECT id,moduleKey,title,enabled,configJson,version,updatedBy,createdAt,updatedAt FROM dbo.AdminControlRecord ORDER BY id`);return res.json({success:true,data:rows.map(r=>({...r,config:r.configJson?JSON.parse(r.configJson):{}}))});}catch(e){console.error('[ADMIN-CONTROL] modules:',e.message);return fail(res,500,'خطا در دریافت تنظیمات پنل مدیریت.');}});
router.get('/modules/:moduleKey',async(req,res)=>{const key=req.params.moduleKey;if(!validateModule(key))return fail(res,400,'ماژول مدیریت نامعتبر است.');try{await ensureTables();const rows=await prisma.$queryRawUnsafe(`SELECT TOP 1 id,moduleKey,title,enabled,configJson,version,updatedBy,createdAt,updatedAt FROM dbo.AdminControlRecord WHERE moduleKey=@p1`,key);if(!rows.length)return fail(res,404,'ماژول یافت نشد.');const r=rows[0];return res.json({success:true,data:{...r,config:r.configJson?JSON.parse(r.configJson):{}}});}catch(e){console.error('[ADMIN-CONTROL] get:',e.message);return fail(res,500,'خطا در دریافت ماژول.');}});
router.put('/modules/:moduleKey',async(req,res)=>{const key=req.params.moduleKey,body=req.body||{};if(!validateModule(key))return fail(res,400,'ماژول مدیریت نامعتبر است.');if(typeof body.enabled!=='boolean')return fail(res,400,'فیلد فعال/غیرفعال باید از نوع boolean باشد.');if(body.config!==undefined&&(body.config===null||typeof body.config!=='object'||Array.isArray(body.config)))return fail(res,400,'تنظیمات ماژول باید یک شیء JSON معتبر باشد.');try{await ensureTables();const old=await prisma.$queryRawUnsafe(`SELECT TOP 1 enabled,configJson,version FROM dbo.AdminControlRecord WHERE moduleKey=@p1`,key);if(!old.length)return fail(res,404,'ماژول یافت نشد.');const config=body.config===undefined?(old[0].configJson?JSON.parse(old[0].configJson):{}):body.config;await prisma.$executeRawUnsafe(`UPDATE dbo.AdminControlRecord SET enabled=@p1,configJson=@p2,version=version+1,updatedBy=@p3,updatedAt=SYSDATETIME() WHERE moduleKey=@p4`,body.enabled,JSON.stringify(config),uid(req),key);await writeAudit(req,'UPDATE_MODULE',key,null,200,{enabled:body.enabled,config});return res.json({success:true,message:'تنظیمات ماژول با موفقیت ذخیره شد.',data:{moduleKey:key,enabled:body.enabled,config}});}catch(e){console.error('[ADMIN-CONTROL] update:',e.message);await writeAudit(req,'UPDATE_MODULE',key,null,500,{error:e.message});return fail(res,500,'ذخیره تنظیمات ماژول ناموفق بود.');}});
router.get('/audit',async(req,res)=>{try{await ensureTables();const limit=Math.min(Math.max(Number(req.query.limit)||50,1),200);const offset=Math.max(Number(req.query.offset)||0,0);const moduleKey=String(req.query.moduleKey||'').trim();const action=String(req.query.action||'').trim();const status=String(req.query.status||'').trim();const adminUserId=Number(req.query.adminUserId)||0;const from=req.query.from?new Date(String(req.query.from)):null;const to=req.query.to?new Date(String(req.query.to)):null;const params=[];const where=[`a.createdAt >= DATEADD(day, -7, SYSDATETIME())`];if(moduleKey){params.push(moduleKey);where.push(`a.moduleKey=@p${params.length}`);}if(action){params.push(`%${action}%`);where.push(`a.action LIKE @p${params.length}`);}if(status){const n=Number(status);if(Number.isFinite(n)){params.push(n);where.push(`a.statusCode=@p${params.length}`);}}if(adminUserId){params.push(adminUserId);where.push(`a.adminUserId=@p${params.length}`);}if(from&&!Number.isNaN(from.getTime())){params.push(from);where.push(`a.createdAt>=@p${params.length}`);}if(to&&!Number.isNaN(to.getTime())){params.push(to);where.push(`a.createdAt<=@p${params.length}`);}params.push(offset,limit);const oidx=params.length-1,lidx=params.length;const sql=`SELECT a.id,a.adminUserId,u.username,u.email,a.action,a.moduleKey,a.targetId,a.method,a.path,a.statusCode,a.ipAddress,a.detailsJson,a.createdAt FROM dbo.AdminAuditLog a LEFT JOIN dbo.[User] u ON u.id=a.adminUserId ${where.length?`WHERE ${where.join(' AND ')}`:''} ORDER BY a.id DESC OFFSET @p${oidx} ROWS FETCH NEXT @p${lidx} ROWS ONLY`;const rows=await prisma.$queryRawUnsafe(sql,...params);const countParams=params.slice(0,-2);const statsSql=`SELECT COUNT_BIG(*) AS total,SUM(CASE WHEN a.statusCode>=200 AND a.statusCode<400 THEN 1 ELSE 0 END) AS successful,SUM(CASE WHEN a.statusCode>=400 THEN 1 ELSE 0 END) AS failed,SUM(CASE WHEN a.createdAt>=DATEADD(hour,-24,SYSDATETIME()) THEN 1 ELSE 0 END) AS last24h FROM dbo.AdminAuditLog a ${where.length?`WHERE ${where.join(' AND ')}`:''}`;const statsRows=await prisma.$queryRawUnsafe(statsSql,...countParams);const stats=statsRows[0]||{};return res.json({success:true,data:rows.map(r=>{let details=null;if(r.detailsJson){try{details=JSON.parse(r.detailsJson);}catch(parseError){details={raw:String(r.detailsJson).slice(0,2000),parseError:true};}}return {...r,id:r.id==null?null:String(r.id),createdAt:r.createdAt?new Date(new Date(r.createdAt).getTime()-210*60*1000).toISOString():null,details};}),pagination:{limit,offset,total:Number(stats.total||0)},stats:{total:Number(stats.total||0),successful:Number(stats.successful||0),failed:Number(stats.failed||0),last24h:Number(stats.last24h||0)}});}catch(e){console.error('[ADMIN-CONTROL] audit:',e.message);return fail(res,500,'خطا در دریافت Audit Log.');}});
router.get('/summary',async(req,res)=>{try{await ensureTables();const [users,active,analyses,apiKeys,notifications,sessions,audits]=await Promise.all([prisma.user.count({where:{isDeleted:false}}),prisma.user.count({where:{isDeleted:false,isActive:true}}),prisma.analysisHistory.count(),prisma.apiKey.count({where:{isRevoked:false}}),prisma.notification.count(),prisma.session.count(),prisma.$queryRawUnsafe(`SELECT COUNT_BIG(*) AS total FROM dbo.AdminAuditLog`)]);return res.json({success:true,data:{users,activeUsers:active,analyses,apiKeys,notifications,sessions,auditEvents:Number(audits[0].total||0),moduleCount:MODULES.length}});}catch(e){console.error('[ADMIN-CONTROL] summary:',e.message);return fail(res,500,'خطا در دریافت آمار مدیریتی.');}});
async function getReportUserStatusCounts(){
 const now=new Date();
 const users=await prisma.user.findMany({where:{isDeleted:false},select:{id:true,isActive:true,subscriptionStart:true,subscriptionEnd:true,subscriptionMonths:true}});
 const enabledUsers=users.filter(u=>u.isActive),enabledIds=enabledUsers.map(u=>u.id);
 const activeRows=enabledIds.length?await prisma.subscription.findMany({where:{userId:{in:enabledIds},status:'ACTIVE',startsAt:{lte:now},expiresAt:{gt:now}},select:{userId:true}}):[];
 const activeIds=new Set(activeRows.map(x=>Number(x.userId)));
 const isLegacySubscriptionActive=(u)=>{
  const start=u.subscriptionStart?new Date(u.subscriptionStart):null;
  if(u.subscriptionEnd){const end=new Date(u.subscriptionEnd);return !Number.isNaN(end.getTime())&&end>now&&(!start||Number.isNaN(start.getTime())||start<=now);}
  if(start&&!Number.isNaN(start.getTime())&&Number(u.subscriptionMonths)>0){const end=new Date(start);end.setMonth(end.getMonth()+Number(u.subscriptionMonths));return start<=now&&end>now;}
  return false;
 };
 const active=enabledUsers.filter(u=>activeIds.has(Number(u.id))||isLegacySubscriptionActive(u)).length;
 return {total:users.length,active,inactive:Math.max(0,users.length-active),accountEnabled:enabledUsers.length,accountDisabled:Math.max(0,users.length-enabledUsers.length)};
}
const PAYMENT_STATUS_CTE=`
 SELECT currency,
  CASE WHEN UPPER(status) IN (N'VERIFIED',N'PAID',N'SUCCESS',N'SUCCEEDED',N'SUCCESSFUL',N'COMPLETED') THEN N'paid'
       WHEN UPPER(status) IN (N'PENDING',N'REDIRECTED',N'VERIFYING',N'CREATED') THEN N'pending'
       WHEN UPPER(status) IN (N'FAILED',N'CANCELLED',N'CANCELED',N'REJECTED') THEN N'failed'
       WHEN UPPER(status) IN (N'REFUNDED',N'REVERSED') THEN N'refunded'
       ELSE LOWER(status) END AS normalizedStatus,
  amount,COALESCE(paidAt,createdAt) AS paymentDate
 FROM dbo.PaymentTransaction
 UNION ALL
 SELECT currency,
  CASE WHEN UPPER(status) IN (N'VERIFIED',N'PAID',N'SUCCESS',N'SUCCEEDED',N'SUCCESSFUL',N'COMPLETED') THEN N'paid'
       WHEN UPPER(status) IN (N'PENDING',N'REDIRECTED',N'VERIFYING',N'CREATED') THEN N'pending'
       WHEN UPPER(status) IN (N'FAILED',N'CANCELLED',N'CANCELED',N'REJECTED') THEN N'failed'
       WHEN UPPER(status) IN (N'REFUNDED',N'REVERSED') THEN N'refunded'
       ELSE LOWER(status) END AS normalizedStatus,
  amount,COALESCE(paidAt,createdAt) AS paymentDate
 FROM dbo.AdminPaymentTransaction
`;
router.get('/reports/summary',async(req,res)=>{try{
 await ensureTables();
 const [users,analyses,notifications,sessions,apiKeys,marketHistory,marketDaily,marketSummary,auditEvents]=await Promise.all([
  getReportUserStatusCounts(),prisma.analysisHistory.count(),prisma.notification.count(),prisma.session.count(),
  prisma.apiKey.count({where:{isRevoked:false}}),prisma.marketHistory.count(),prisma.marketDaily.count(),
  prisma.marketSummary.count(),prisma.$queryRawUnsafe(`SELECT COUNT_BIG(*) AS total FROM dbo.AdminAuditLog`)
 ]);
 const rows=await prisma.$queryRawUnsafe(`
  WITH AllPayments AS (${PAYMENT_STATUS_CTE})
  SELECT COUNT_BIG(*) AS transactionCount,
   COALESCE(SUM(CASE WHEN normalizedStatus=N'paid' THEN 1 ELSE 0 END),0) AS paidCount,
   COALESCE(SUM(CASE WHEN normalizedStatus=N'pending' THEN 1 ELSE 0 END),0) AS pendingCount,
   COALESCE(SUM(CASE WHEN normalizedStatus=N'paid' AND UPPER(COALESCE(currency,N'IRR'))=N'IRR' THEN amount WHEN normalizedStatus=N'paid' AND UPPER(currency) IN (N'IRT',N'TOMAN',N'TOMANS',N'TMN') THEN amount*10 ELSE 0 END),0) AS paidIrr,
   COALESCE(SUM(CASE WHEN normalizedStatus=N'paid' AND UPPER(COALESCE(currency,N'IRR'))=N'IRR' THEN amount/10 WHEN normalizedStatus=N'paid' AND UPPER(currency) IN (N'IRT',N'TOMAN',N'TOMANS',N'TMN') THEN amount ELSE 0 END),0) AS paidIrt
  FROM AllPayments
 `);
 const p=rows[0]||{};
 const payments={transactionCount:Number(p.transactionCount||0),paidCount:Number(p.paidCount||0),pendingCount:Number(p.pendingCount||0),paidIrr:Number(p.paidIrr||0),paidIrt:Number(p.paidIrt||0)};
 return res.json({success:true,data:{generatedAt:new Date().toISOString(),users,analyses:{total:analyses},notifications:{total:notifications},sessions:{total:sessions},apiKeys:{active:apiKeys},market:{history:marketHistory,daily:marketDaily,summaries:marketSummary},audit:{events:Number(auditEvents[0]?.total||0)},payments}});
}catch(e){console.error('[ADMIN-CONTROL] reports:',e.message);return fail(res,500,'خطا در تولید گزارش مدیریتی.',{error:e.message});}});
router.get('/reports/trends',async(req,res)=>{try{
 const rawDays=Number(req.query.days),days=rawDays===30?30:7;
 const start=new Date();start.setHours(0,0,0,0);start.setDate(start.getDate()-(days-1));
 const end=new Date(start);end.setDate(end.getDate()+days);
 const [users,analyses,sessions,payments]=await Promise.all([
  prisma.$queryRawUnsafe(`SELECT CAST(createdAt AS date) AS day,COUNT_BIG(*) AS value FROM dbo.[User] WHERE isDeleted=0 AND createdAt>=@p1 AND createdAt<@p2 GROUP BY CAST(createdAt AS date) ORDER BY day`,start,end),
  prisma.$queryRawUnsafe(`SELECT CAST(createdAt AS date) AS day,COUNT_BIG(*) AS value FROM dbo.AnalysisHistory WHERE createdAt>=@p1 AND createdAt<@p2 GROUP BY CAST(createdAt AS date) ORDER BY day`,start,end),
  prisma.$queryRawUnsafe(`SELECT CAST(createdAt AS date) AS day,COUNT_BIG(*) AS value FROM dbo.Session WHERE createdAt>=@p1 AND createdAt<@p2 GROUP BY CAST(createdAt AS date) ORDER BY day`,start,end),
  prisma.$queryRawUnsafe(`
   WITH AllPayments AS (${PAYMENT_STATUS_CTE})
   SELECT CAST(paymentDate AS date) AS day,
    COALESCE(SUM(CASE WHEN UPPER(COALESCE(currency,N'IRR'))=N'IRR' THEN amount WHEN UPPER(currency) IN (N'IRT',N'TOMAN',N'TOMANS',N'TMN') THEN amount*10 ELSE 0 END),0) AS paidIrr,
    COALESCE(SUM(CASE WHEN UPPER(COALESCE(currency,N'IRR'))=N'IRR' THEN amount/10 WHEN UPPER(currency) IN (N'IRT',N'TOMAN',N'TOMANS',N'TMN') THEN amount ELSE 0 END),0) AS paidIrt,
    COUNT_BIG(*) AS paidCount
   FROM AllPayments
   WHERE normalizedStatus=N'paid' AND paymentDate>=@p1 AND paymentDate<@p2
   GROUP BY CAST(paymentDate AS date) ORDER BY day
  `,start,end)
 ]);
 const key=d=>{const x=new Date(d);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;};
 const empty=Array.from({length:days},(_,i)=>{const d=new Date(start);d.setDate(start.getDate()+i);return {day:key(d),label:d.toLocaleDateString('fa-IR',{month:'2-digit',day:'2-digit'}),users:0,analyses:0,sessions:0,paidIrr:0,paidIrt:0,paidIrrCount:0,paidIrtCount:0};});
 const map=new Map(empty.map(x=>[x.day,x]));
 for(const row of users){const x=map.get(key(row.day));if(x)x.users=Number(row.value||0);}
 for(const row of analyses){const x=map.get(key(row.day));if(x)x.analyses=Number(row.value||0);}
 for(const row of sessions){const x=map.get(key(row.day));if(x)x.sessions=Number(row.value||0);}
 for(const row of payments){const x=map.get(key(row.day));if(x){x.paidIrr=Number(row.paidIrr||0);x.paidIrt=Number(row.paidIrt||0);x.paidIrrCount=Number(row.paidCount||0);x.paidIrtCount=Number(row.paidCount||0);}}
 return res.json({success:true,data:{days,start:start.toISOString(),end:end.toISOString(),series:empty}});
}catch(e){console.error('[ADMIN-CONTROL] report trends:',e.message);return fail(res,500,'خطا در دریافت روند گزارش مدیریتی.',{error:e.message});}});
router.get('/reports/insights',async(req,res)=>{try{const rawDays=Number(req.query.days);const days=rawDays===30?30:7;const end=new Date();end.setHours(0,0,0,0);end.setDate(end.getDate()+1);const start=new Date(end);start.setDate(start.getDate()-days);const previousStart=new Date(start);previousStart.setDate(previousStart.getDate()-days);const [currentUsers,currentAnalyses,currentSessions,previousUsers,previousAnalyses,previousSessions,topUsers,topSymbols]=await Promise.all([
 prisma.user.count({where:{isDeleted:false,createdAt:{gte:start,lt:end}}}),
 prisma.analysisHistory.count({where:{createdAt:{gte:start,lt:end}}}),
 prisma.session.count({where:{createdAt:{gte:start,lt:end}}}),
 prisma.user.count({where:{isDeleted:false,createdAt:{gte:previousStart,lt:start}}}),
 prisma.analysisHistory.count({where:{createdAt:{gte:previousStart,lt:start}}}),
 prisma.session.count({where:{createdAt:{gte:previousStart,lt:start}}}),
 prisma.$queryRawUnsafe(`SELECT TOP 5 h.userId,COALESCE(u.username,N'کاربر حذف‌شده') AS username,COUNT_BIG(*) AS analysisCount FROM dbo.AnalysisHistory h LEFT JOIN dbo.[User] u ON u.id=h.userId WHERE h.createdAt>=@p1 AND h.createdAt<@p2 GROUP BY h.userId,u.username ORDER BY COUNT_BIG(*) DESC`,start,end),
 prisma.$queryRawUnsafe(`SELECT TOP 10 COALESCE(NULLIF(LTRIM(RTRIM(stock)),N''),N'بدون نماد') AS symbol,COUNT_BIG(*) AS analysisCount FROM dbo.AnalysisHistory WHERE createdAt>=@p1 AND createdAt<@p2 GROUP BY COALESCE(NULLIF(LTRIM(RTRIM(stock)),N''),N'بدون نماد') ORDER BY COUNT_BIG(*) DESC`,start,end)
 ]);const growth=(current,previous)=>previous===0?(current>0?100:0):((current-previous)/previous)*100;return res.json({success:true,data:{days,start:start.toISOString(),end:end.toISOString(),growth:{users:growth(currentUsers,previousUsers),analyses:growth(currentAnalyses,previousAnalyses),sessions:growth(currentSessions,previousSessions)},totals:{users:currentUsers,analyses:currentAnalyses,sessions:currentSessions},previous:{users:previousUsers,analyses:previousAnalyses,sessions:previousSessions},topUsers:topUsers.map(x=>({userId:Number(x.userId),username:String(x.username||''),analysisCount:Number(x.analysisCount||0)})),topSymbols:topSymbols.map(x=>({symbol:String(x.symbol||''),analysisCount:Number(x.analysisCount||0)}))}});}catch(e){console.error('[ADMIN-CONTROL] report insights:',e.message);return fail(res,500,'خطا در دریافت بینش گزارش مدیریتی.');}});
module.exports=router;
