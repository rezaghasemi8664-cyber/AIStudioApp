// backend/controllers/auth.controller.cjs - authentication, registration and password recovery
'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const prismaModule = require('../config/prisma.cjs');
const prisma = prismaModule.prisma || prismaModule.default || prismaModule;
const { validateEmail, sendPasswordEmail, normalizeEmail } = require('../services/email.service.cjs');
const smsService = require('../services/sms/sms.service.cjs');
const { encryptPassword, decryptPassword } = require('../services/passwordVault.service.cjs');
const subscriptionService = require('../services/subscription.service.cjs');
const marketingAttribution = require('../services/marketingAttribution.service.cjs');
const telegramReferralLinksService = require('../services/telegramReferralLinks.service.cjs');
const passkeyService = require('../services/passkey.service.cjs');
const siteAnalytics = require('../services/siteAnalytics.service.cjs');
const { enforceSession } = require('../services/sessionSecurity.service.cjs');
const { getSecurityPolicy } = require('../middlewares/securityPolicy.middleware.cjs');

let env = {};
try { env = require('../config/env.cjs'); } catch (_) {}

function secret(type) {
  if (type === 'access') return env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET || env.JWT_SECRET || process.env.JWT_SECRET || 'fallback-access-secret';
  if (type === 'refresh') return env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET || env.JWT_SECRET || process.env.JWT_SECRET || 'fallback-refresh-secret';
  return process.env.JWT_SECRET || 'fallback-secret';
}
function expiry(type) { if (type === 'access') return env.JWT_ACCESS_EXPIRY || process.env.JWT_ACCESS_EXPIRY || '24h'; return env.JWT_REFRESH_EXPIRY || process.env.JWT_REFRESH_EXPIRY || '7d'; }
function getCookieOptions(req) { const host=String(req.headers.host||'').toLowerCase(),local=host.includes('localhost')||host.startsWith('127.0.0.1'),https=req.secure===true||String(req.headers['x-forwarded-proto']||'').toLowerCase()==='https'; const secure=!local&&https; return {httpOnly:true,secure,sameSite:secure?'none':'lax',path:'/'}; }
function setCookies(req,res,a,r) { const o=getCookieOptions(req); res.cookie('accessToken',a,{...o,maxAge:86400000});res.cookie('token',a,{...o,maxAge:86400000});res.cookie('refreshToken',r,{...o,maxAge:604800000}); }
function setLoginSessionCookie(req,res) { const o=getCookieOptions(req); const sessionId=crypto.randomBytes(24).toString('hex'); res.cookie('roniyaLoginSessionId',sessionId,{...o,httpOnly:true,maxAge:7*24*60*60*1000}); return sessionId; }
function recordAuthenticatedSiteVisit(req,res,user) {
  const sessionId=setLoginSessionCookie(req,res);
  try {
    const result=siteAnalytics.recordVisit({visitorId:req.cookies?.roniyaVisitorId,sessionId,user:{id:user.id,userId:user.id,username:user.username,email:user.email}});
    if(result.visitorId) res.cookie('roniyaVisitorId',result.visitorId,{...getCookieOptions(req),maxAge:365*24*60*60*1000});
  } catch(error) {
    console.error('[SITE_ANALYTICS] authenticated login tracking failed:',error?.message||'UNKNOWN');
  }
}
function clearCookies(req,res){const o=getCookieOptions(req);res.clearCookie('accessToken',o);res.clearCookie('token',o);res.clearCookie('refreshToken',o);res.clearCookie('roniyaLoginSessionId',o);}
function parseId(v){if(v===undefined||v===null||String(v).trim()==='')return null;return /^\d+$/.test(String(v).trim())?Number(v):String(v).trim();}
function remainingDays(start,end,months){let finish=end?new Date(end):null;if(!finish&&start&&months>0){finish=new Date(start);finish.setMonth(finish.getMonth()+months);}if(!finish||isNaN(finish.getTime()))return 0;return Math.max(0,Math.ceil((finish.getTime()-Date.now())/86400000));}function subscriptionDurationDays(start,end,months){const s=start?new Date(start):null,e=end?new Date(end):null;if(s&&!isNaN(s.getTime())&&e&&!isNaN(e.getTime()))return Math.max(0,Math.ceil((e.getTime()-s.getTime())/86400000));if(s&&!isNaN(s.getTime())&&months>0){const legacyEnd=new Date(s);legacyEnd.setMonth(legacyEnd.getMonth()+months);return Math.max(0,Math.ceil((legacyEnd.getTime()-s.getTime())/86400000));}return 0;}
const USER_SELECT={id:true,username:true,email:true,passwordHash:true,passwordEncrypted:true,passwordChangedAt:true,name:true,firstName:true,lastName:true,phone:true,mobile:true,nationalId:true,bio:true,avatar:true,isActive:true,isDeleted:true,roleId:true,subscriptionStart:true,subscriptionEnd:true,subscriptionMonths:true,subscriptionType:true,analysisLimit:true,analysisLimit24h:true,analysisUsed24h:true,lastAnalysisReset:true,lastLoginAt:true,loginCount:true,referralCode:true,createdAt:true,updatedAt:true,Role:{select:{id:true,name:true,title:true}}};
const PUBLIC_SELECT={...USER_SELECT,passwordHash:false,passwordEncrypted:false,passwordChangedAt:false};
async function getEffectiveSubscription(userId){
  const now=new Date();
  try{
    return await prisma.subscription.findFirst({
      where:{userId,status:'ACTIVE',startsAt:{lte:now},expiresAt:{gt:now}},
      orderBy:{expiresAt:'desc'},
      select:{startsAt:true,expiresAt:true,type:true}
    });
  }catch(_){ return null; }
}
function mergeEffectiveSubscription(u,sub){
  if(!sub)return u;
  return {...u,subscriptionStart:sub.startsAt,subscriptionEnd:sub.expiresAt,subscriptionMonths:0,subscriptionType:sub.type||u.subscriptionType};
}

function formatUser(u){const role=u.Role||u.role,fn=u.firstName||'',ln=u.lastName||'',days=remainingDays(u.subscriptionStart,u.subscriptionEnd,u.subscriptionMonths),isAdmin=role?.name==='ADMIN'||role?.name==='SUPERADMIN'||u.roleId===2;return{id:u.id,username:u.username,email:u.email||'',name:u.name||[fn,ln].filter(Boolean).join(' '),firstName:fn,lastName:ln,phone:u.phone||u.mobile||'',mobile:u.mobile||u.phone||'',nationalId:u.nationalId||'',bio:u.bio||'',avatar:u.avatar||'',isActive:u.isActive,isDeleted:u.isDeleted||false,role:role?.name||'USER',roleName:role?.name||'USER',roleTitle:role?.title||role?.name||'USER',roleId:u.roleId,isAdmin,subscriptionStart:u.subscriptionStart||null,subscriptionEnd:u.subscriptionEnd||null,subscriptionDays:subscriptionDurationDays(u.subscriptionStart,u.subscriptionEnd,u.subscriptionMonths),subscriptionMonths:u.subscriptionMonths||0,subscriptionType:u.subscriptionType||'free',analysisLimit:isAdmin?0:(u.analysisLimit24h||u.analysisLimit||0),analysisLimit24h:isAdmin?0:(u.analysisLimit24h||u.analysisLimit||0),remainingDays:days,isSubscriptionActive:isAdmin||days>0,lastLoginAt:u.lastLoginAt||null,createdAt:u.createdAt,updatedAt:u.updatedAt};}
function tokens(u, sessionContext = {}) {
  const role = u.Role || u.role;
  const sid = sessionContext.sid || crypto.randomUUID();
  const sessionStartedAt = Number(sessionContext.sessionStartedAt) || Date.now();
  const claims = {
    userId: u.id, sub: u.id, username: u.username, email: u.email || null,
    role: role?.name || 'USER',
    isAdmin: role?.name === 'ADMIN' || role?.name === 'SUPERADMIN' || u.roleId === 2,
    sid, sessionStartedAt,
  };
  return {
    sid, sessionStartedAt,
    accessToken: jwt.sign(claims, secret('access'), { expiresIn: expiry('access') }),
    refreshToken: jwt.sign({ userId: u.id, sub: u.id, type: 'refresh', sid, sessionStartedAt }, secret('refresh'), { expiresIn: expiry('refresh') }),
  };
}
function required(v){return typeof v==='string'&&v.trim()!=='';}
function getMarketingAttributionFromRequest(req) {
  const raw = req.cookies?.roniyaMarketingAttribution;
  if (typeof raw !== 'string') return null;
  const [source, medium, campaign, content] = raw.split('|');
  return marketingAttribution.normalizeAttribution({ source, medium, campaign, content });
}
async function login(req,res){try{const id=normalizeEmail(req.body?.email||req.body?.username),password=String(req.body?.password||'');if(!required(id)||!password)return res.status(400).json({success:false,message:'ایمیل و کلمه عبور الزامی است'});const u=await prisma.user.findFirst({where:{OR:[{email:id},{username:id}],isDeleted:false},select:USER_SELECT});if(!u)return res.status(401).json({success:false,message:'ایمیل یا کلمه عبور اشتباه است'});if(!u.isActive)return res.status(403).json({success:false,message:'حساب کاربری غیرفعال است'});if(!(await bcrypt.compare(password,u.passwordHash)))return res.status(401).json({success:false,message:'ایمیل یا کلمه عبور اشتباه است'});const maintenanceRow=await prisma.globalSetting.findUnique({where:{key:'maintenance.policy'}}).catch(()=>null);if(maintenanceRow&&maintenanceRow.category==='maintenance'){let policy={};try{policy=JSON.parse(maintenanceRow.value)||{};}catch(_){}const roleName=String(u.Role?.name||'').toUpperCase();const isAdmin=roleName==='ADMIN'||roleName==='SUPERADMIN'||u.roleId===2;if(policy.enabled===true&&!(policy.allowAdmins!==false&&isAdmin))return res.status(503).json({success:false,code:'MAINTENANCE_MODE',maintenance:true,message:String(policy.message||'سامانه موقتاً در حال نگهداری است.').slice(0,500)});}try{await telegramReferralLinksService.ensureTelegramReferralLink(u.id);}catch(telegramLinkError){console.error('[TELEGRAM_REFERRAL] login link provisioning retry failed',{userId:u.id,code:String(telegramLinkError?.code||'UNKNOWN').slice(0,80)});}const effective=await getEffectiveSubscription(u.id);const effectiveUser=mergeEffectiveSubscription(u,effective);const t=tokens(u);const session=await enforceSession(t.sid,u.id,t.sessionStartedAt);if(!session.valid)return res.status(503).json({success:false,message:'ایجاد نشست امن ناموفق بود. لطفاً دوباره وارد شوید.',code:session.code});setCookies(req,res,t.accessToken,t.refreshToken);recordAuthenticatedSiteVisit(req,res,u);await prisma.user.update({where:{id:u.id},data:{lastLoginAt:new Date(),loginCount:{increment:1}}}).catch(()=>{});try{marketingAttribution.recordAuthenticatedVisit({userId:u.id});}catch(attributionError){console.error('[MARKETING_ATTRIBUTION] authenticated visit tracking failed',attributionError.message);}return res.json({success:true,message:'ورود موفق',data:{user:formatUser({...effectiveUser,lastLoginAt:new Date()}),token:t.accessToken,accessToken:t.accessToken,refreshToken:t.refreshToken}});}catch(e){console.error('[AUTH] login',e);return res.status(500).json({success:false,message:'خطای سرور'});}}
function generatePassword(policy = {}) {
  const groups = [];
  if (policy.requireUppercase) groups.push('ABCDEFGHJKLMNPQRSTUVWXYZ');
  if (policy.requireLowercase) groups.push('abcdefghijkmnopqrstuvwxyz');
  if (policy.requireNumber) groups.push('23456789');
  if (policy.requireSpecial) groups.push('!@#$%&*+-_?');
  const alphabet = [
    'ABCDEFGHJKLMNPQRSTUVWXYZ',
    'abcdefghijkmnopqrstuvwxyz',
    '23456789',
    '!@#$%&*+-_?',
  ].join('');
  const length = Math.max(6, Number(policy.passwordMinLength) || 8, groups.length);
  const characters = groups.map((group) => group[crypto.randomInt(group.length)]);
  while (characters.length < length) characters.push(alphabet[crypto.randomInt(alphabet.length)]);
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const swapIndex = crypto.randomInt(index + 1);
    [characters[index], characters[swapIndex]] = [characters[swapIndex], characters[index]];
  }
  return characters.join('');
}

function generateReferralCode() {
  // Faraz SMS pattern tuDDKUSEaf accepts exactly 8 English digits.
  let code = '';
  for (let index = 0; index < 8; index += 1) code += String(crypto.randomInt(0, 10));
  return code;
}
async function generateUniqueReferralCode() {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generateReferralCode();
    const existing = await prisma.user.findUnique({ where: { referralCode: code }, select: { id: true } });
    if (!existing) return code;
  }
  throw new Error('ساخت کد معرف یکتا ناموفق بود');
}
async function grantReferralReward(inviteId, newUserId) {
  return prisma.$transaction(async (tx) => {
    const invite = await tx.referralInvite.findUnique({ where: { id: inviteId } });
    if (!invite || invite.status !== 'SENT') throw new Error('کد معرف قبلاً استفاده شده یا معتبر نیست');
    const now = new Date();
    const inviter = await tx.user.findUnique({
      where: { id: invite.inviterId },
      select: { id: true, subscriptionStart: true, subscriptionEnd: true, subscriptionMonths: true, subscriptionType: true },
    });
    if (!inviter) throw new Error('کاربر معرف یافت نشد');
    const active = await tx.subscription.findFirst({
      where: { userId: inviter.id, status: 'ACTIVE', startsAt: { lte: now }, expiresAt: { gt: now } },
      orderBy: { expiresAt: 'desc' },
    });
    const legacyEnd = inviter.subscriptionEnd ? new Date(inviter.subscriptionEnd) : null;
    const candidates = [active?.expiresAt, legacyEnd].filter((date) => date && date > now);
    const baseEnd = candidates.reduce((latest, date) => !latest || date > latest ? date : latest, null) || now;
    const expiresAt = new Date(baseEnd.getTime() + 5 * 86400000);
    const startsAt = active?.startsAt || (legacyEnd && legacyEnd > now && inviter.subscriptionStart ? inviter.subscriptionStart : now);

    if (active) {
      await tx.subscription.update({ where: { id: active.id }, data: { expiresAt } });
    } else {
      await tx.subscription.create({
        data: { userId: inviter.id, planId: null, type: 'ADMIN', status: 'ACTIVE', startsAt, expiresAt },
      });
    }

    await tx.user.update({
      where: { id: inviter.id },
      data: {
        subscriptionStart: startsAt,
        subscriptionEnd: expiresAt,
        subscriptionMonths: 0,
        subscriptionType: active?.type || inviter.subscriptionType || 'ADMIN',
      },
    });

    const claimed = await tx.referralInvite.updateMany({
      where: { id: invite.id, status: 'SENT', redeemedByUserId: null },
      data: { status: 'REDEEMED', redeemedByUserId: Number(newUserId), redeemedAt: now },
    });
    if (claimed.count !== 1) throw new Error('این دعوت قبلاً استفاده شده است');

    await tx.notification.create({
      data: {
        userId: inviter.id,
        title: 'هدیه اشتراک رایگان',
        message: 'کاربر گرامی شما ۵ روز هدیه اشتراک رایگان از طریق ثبت نام با کد معرف شما دریافت نموده اید',
        type: 'success',
      },
    });
    return { expiresAt };
  });
}

async function register(req,res){
  let createdId = null;
  let telegramReferralLinkCreated = false;
  try {
    const maintenanceRow = await prisma.globalSetting.findUnique({ where: { key: 'maintenance.policy' } }).catch(() => null);
    if (maintenanceRow && maintenanceRow.category === 'maintenance') {
      let policy = {};
      try { policy = JSON.parse(maintenanceRow.value) || {}; } catch (_) {}
      if (policy.enabled === true) return res.status(503).json({ success: false, code: 'MAINTENANCE_MODE', maintenance: true, message: String(policy.message || 'سامانه موقتاً در حال نگهداری است.').slice(0, 500) });
    }

    const email = normalizeEmail(req.body?.email);
    const name = String(req.body?.name || [req.body?.firstName, req.body?.lastName].filter(Boolean).join(' ')).trim();
    const rawPhone = String(req.body?.phone || req.body?.mobile || '').trim();
    const referralCodeInput = String(req.body?.referralCode || '').trim().toUpperCase();
    if (!required(email)) return res.status(400).json({ success: false, message: 'ایمیل الزامی است' });
    if (!required(rawPhone)) return res.status(400).json({ success: false, message: 'شماره موبایل الزامی است' });

    let phone;
    try { phone = smsService.normalizeMobile(rawPhone); } catch (_) { phone = null; }
    if (!phone) return res.status(400).json({ success: false, message: 'شماره موبایل معتبر نیست' });

    const valid = await validateEmail(email);
    if (!valid.valid) return res.status(400).json({ success: false, message: 'ایمیل واردشده معتبر نیست' });

    const existing = await prisma.user.findFirst({
      where: { OR: [{ email }, { username: email }, { phone }, { mobile: phone }] },
      select: { id: true, email: true, username: true, phone: true, mobile: true, isDeleted: true },
    });
    if (existing) return res.status(409).json({ success: false, message: 'ایمیل یا شماره موبایل قبلا ثبت شده است' });

    let referralInvite = null;
    if (referralCodeInput) {
      referralInvite = await prisma.referralInvite.findFirst({
        where: { referralCode: referralCodeInput, inviteeMobile: phone, status: 'SENT', redeemedByUserId: null },
      });
      if (!referralInvite) return res.status(400).json({ success: false, message: 'کد معرف برای این شماره موبایل معتبر نیست یا قبلاً استفاده شده است' });
      const inviter = await prisma.user.findUnique({ where: { id: referralInvite.inviterId }, select: { id: true, mobile: true, phone: true } });
      const inviterPhones = [inviter?.mobile, inviter?.phone].filter(Boolean);
      if (inviterPhones.some((value) => { try { return smsService.normalizeMobile(value) === phone; } catch (_) { return false; } })) {
        return res.status(400).json({ success: false, message: 'استفاده از کد معرف برای شماره موبایل خودتان مجاز نیست' });
      }
    }

    const role = await prisma.role.findFirst({ where: { name: 'USER' } });
    const password = generatePassword(await getSecurityPolicy());
    const passwordHash = await bcrypt.hash(password, 12);
    const passwordEncrypted = encryptPassword(password);
    const start = new Date();
    const referralCode = await generateUniqueReferralCode();
    const u = await prisma.user.create({
      data: {
        username: email, email, passwordHash, passwordEncrypted, name: name || email,
        phone, mobile: phone, referralCode, roleId: role?.id || 1,
        isActive: true, isDeleted: false, subscriptionStart: null, subscriptionEnd: null,
        subscriptionMonths: 0, subscriptionType: 'free',
      },
      select: USER_SELECT,
    });
    createdId = u.id;

    const trial = await subscriptionService.createTrialForUser(createdId, start);
    const trialStart = trial?.startsAt || null;
    const trialEnd = trial?.expiresAt || null;
    const trialUser = trial ? await prisma.user.update({
      where: { id: createdId },
      data: { subscriptionStart: trialStart, subscriptionEnd: trialEnd, subscriptionMonths: 0, subscriptionType: 'free' },
      select: USER_SELECT,
    }) : u;

    try {
      await smsService.sendInitialPassword({ userId: createdId, mobile: phone, password });
    } catch (smsError) {
      await prisma.user.delete({ where: { id: createdId } }).catch(() => {});
      console.error('[AUTH] registration initial-password SMS failed', smsError);
      return res.status(502).json({ success: false, message: 'ارسال رمز اولیه از طریق پیامک انجام نشد. لطفاً تنظیمات سرویس پیامک را بررسی کرده و دوباره تلاش کنید' });
    }

    // Provision the Telegram invite immediately for every successful registration.
    // Telegram outages must not roll back an account after its initial password SMS was sent.
    try {
      await telegramReferralLinksService.ensureTelegramReferralLink(createdId);
      telegramReferralLinkCreated = true;
    } catch (telegramLinkError) {
      console.error('[TELEGRAM_REFERRAL] registration link provisioning failed', {
        userId: createdId,
        code: String(telegramLinkError?.code || 'UNKNOWN').slice(0, 80),
      });
    }

    if (referralInvite) {
      try {
        await grantReferralReward(referralInvite.id, createdId);
      } catch (rewardError) {
        await prisma.user.delete({ where: { id: createdId } }).catch(() => {});
        console.error('[AUTH] referral reward transaction failed', rewardError);
        return res.status(500).json({ success: false, message: 'ثبت هدیه کد معرف انجام نشد؛ لطفاً دوباره تلاش کنید' });
      }
    }

    try { marketingAttribution.recordRegistration({ userId: createdId, input: marketingAttribution.normalizeAttribution(req.body?.attribution) || getMarketingAttributionFromRequest(req) }); }
    catch (attributionError) { console.error('[MARKETING_ATTRIBUTION] registration tracking failed', attributionError.message); }

    // Increment the admin-configured public registration baseline atomically.
    // Missing configuration is intentionally a no-op; registration must never fail because of this counter.
    try {
      await prisma.$executeRaw`UPDATE [dbo].[GlobalSetting]
        SET [value] = CONVERT(NVARCHAR(MAX), TRY_CONVERT(BIGINT, [value]) + 1),
            [updatedAt] = SYSDATETIME(),
            [version] = [version] + 1
        WHERE [key] = N'roniya.public-user-count'
          AND TRY_CONVERT(BIGINT, [value]) IS NOT NULL`;
    } catch (counterError) {
      console.error('[AUTH] public registration counter increment failed', counterError?.message || 'UNKNOWN');
    }

    return res.status(201).json({
      success: true,
      message: referralInvite ? 'ثبت‌نام با موفقیت انجام شد و هدیه کد معرف ثبت گردید. رمز اولیه پیامک شد' : 'ثبت‌نام با موفقیت انجام شد. رمز اولیه از طریق پیامک ارسال گردید',
      data: { user: formatUser(trialUser), smsSent: true, referralRewardDays: referralInvite ? 5 : 0, telegramReferralLinkCreated },
    });
  } catch (e) {
    console.error('[AUTH] register', e);
    if (e.code === 'P2002') return res.status(409).json({ success: false, message: 'ایمیل، شماره موبایل یا کد معرف قبلا ثبت شده است' });
    return res.status(500).json({ success: false, message: 'خطای سرور در ثبت نام' });
  }
}
async function getPublicUserCount(req,res){
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, max-age=0, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const setting = await prisma.globalSetting.findUnique({ where: { key: 'roniya.public-user-count' }, select: { category: true, value: true } });
    const parsed = setting && setting.category === 'marketing' ? Number(setting.value) : 0;
    const userCount = Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
    return res.json({ success: true, data: { userCount, configured: Boolean(setting && setting.category === 'marketing') } });
  } catch (error) {
    console.error('[AUTH] public user count read failed', error?.message || 'UNKNOWN');
    return res.status(500).json({ success: false, message: 'دریافت تعداد کاربران ناموفق بود.' });
  }
}
async function verify(req,res){try{const auth=req.headers.authorization||'',tok=auth.startsWith('Bearer ')?auth.slice(7):req.cookies?.accessToken||req.cookies?.token;if(!tok)return res.status(401).json({success:false,valid:false,message:'توکن ارائه نشده'});const d=jwt.verify(tok,secret('access')),u=await prisma.user.findUnique({where:{id:parseId(d.userId||d.sub)},select:PUBLIC_SELECT});if(!u||!u.isActive||u.isDeleted)return res.status(401).json({success:false,valid:false,message:'کاربر یافت نشد یا غیرفعال است'});const effective=await getEffectiveSubscription(u.id);return res.json({success:true,valid:true,data:{user:formatUser(mergeEffectiveSubscription(u,effective))}});}catch(e){return res.status(401).json({success:false,valid:false,message:'توکن نامعتبر'});}}
async function me(req,res){try{const id=parseId(req.user?.userId||req.user?.id||req.user?.sub);if(!id)return res.status(401).json({success:false,message:'شناسه کاربر نامعتبر'});const u=await prisma.user.findUnique({where:{id},select:PUBLIC_SELECT});if(!u)return res.status(404).json({success:false,message:'کاربر یافت نشد'});const effective=await getEffectiveSubscription(u.id);return res.json({success:true,data:{user:formatUser(mergeEffectiveSubscription(u,effective))}});}catch(e){return res.status(500).json({success:false,message:'خطای سرور'});}}
async function updateProfile(req,res){try{const id=parseId(req.user?.userId||req.user?.id||req.user?.sub);if(!id)return res.status(401).json({success:false,message:'شناسه کاربر نامعتبر است'});const b=req.body||{},d={};for(const k of ['firstName','lastName','phone','mobile','nationalId','bio','avatar'])if(b[k]!==undefined)d[k]=(typeof b[k]==='string'?b[k].trim():b[k])||null;if(b.name!==undefined)d.name=String(b.name||'').trim()||null;else if(b.firstName!==undefined||b.lastName!==undefined)d.name=[b.firstName,b.lastName].filter(Boolean).join(' ').trim()||null;if(b.email!==undefined)d.email=normalizeEmail(b.email)||null;if(!Object.keys(d).length)return res.status(400).json({success:false,message:'داده‌ای برای به‌روزرسانی ارسال نشده'});const u=await prisma.user.update({where:{id},data:d,select:PUBLIC_SELECT});return res.json({success:true,message:'پروفایل به‌روزرسانی شد',data:{user:formatUser(u)}});}catch(e){return res.status(e.code==='P2002'?409:500).json({success:false,message:e.code==='P2002'?'ایمیل تکراری است':'خطا در به‌روزرسانی پروفایل'});}}
async function changePassword(req,res){try{const id=parseId(req.user?.userId||req.user?.id||req.user?.sub),current=String(req.body?.currentPassword||''),next=String(req.body?.newPassword||'');if(!id)return res.status(401).json({success:false,message:'شناسه کاربر نامعتبر است'});if(current.length<1||next.length<6)return res.status(400).json({success:false,message:'رمز عبور فعلی و کلمه عبور جدید الزامی است و کلمه عبور جدید باید حداقل ۶ کاراکتر باشد'});const u=await prisma.user.findUnique({where:{id},select:{id:true,passwordHash:true}});if(!u||!(await bcrypt.compare(current,u.passwordHash)))return res.status(401).json({success:false,message:'کلمه عبور فعلی اشتباه است'});const hash=await bcrypt.hash(next,12);await prisma.user.update({where:{id},data:{passwordHash:hash,passwordEncrypted:encryptPassword(next),passwordChangedAt:new Date(),updatedAt:new Date()}});await prisma.session.deleteMany({where:{userId:id}}).catch(()=>{});clearCookies(req,res);return res.json({success:true,forceLogout:true,message:'کلمه عبور با موفقیت تغییر کرد'});}catch(e){console.error('[AUTH] changePassword',e);return res.status(500).json({success:false,message:'خطا در تغییر کلمه عبور'});}}
async function getSubscription(req,res){try{const id=parseId(req.user?.userId||req.user?.id||req.user?.sub),u=await prisma.user.findUnique({where:{id},select:{subscriptionStart:true,subscriptionEnd:true,subscriptionMonths:true,subscriptionType:true,analysisLimit:true,analysisLimit24h:true}});if(!u)return res.status(404).json({success:false,message:'کاربر یافت نشد'});const effective=await getEffectiveSubscription(id);const source=mergeEffectiveSubscription(u,effective);const days=remainingDays(source.subscriptionStart,source.subscriptionEnd,source.subscriptionMonths);return res.json({success:true,data:{subscriptionStart:source.subscriptionStart,subscriptionEnd:source.subscriptionEnd,subscriptionDays:subscriptionDurationDays(source.subscriptionStart,source.subscriptionEnd,source.subscriptionMonths),subscriptionMonths:source.subscriptionMonths||0,subscriptionType:source.subscriptionType||'free',analysisLimit:u.analysisLimit24h||u.analysisLimit||0,analysisLimit24h:u.analysisLimit24h||u.analysisLimit||0,remainingDays:days,isActive:days>0,isSubscriptionActive:days>0}});}catch(e){return res.status(500).json({success:false,message:'خطا در دریافت اطلاعات اشتراک'});}}
async function recoverPassword(req,res){try{const email=normalizeEmail(req.body?.email);if(!required(email))return res.status(400).json({success:false,message:'ایمیل الزامی است'});const u=await prisma.user.findFirst({where:{OR:[{email},{username:email}],isDeleted:false},select:{id:true,email:true,username:true,passwordEncrypted:true,passwordHash:true}});if(!u)return res.status(404).json({success:false,message:'شما قبلا با این ایمیل ثبت نام انجام نداده اید'});let password=null;try{password=decryptPassword(u.passwordEncrypted);}catch(_){}if(!password){password=generatePassword(await getSecurityPolicy());await prisma.user.update({where:{id:u.id},data:{passwordHash:await bcrypt.hash(password,12),passwordEncrypted:encryptPassword(password),updatedAt:new Date()}});}await sendPasswordEmail(email,password,'بازیابی کلمه عبور - تحلیلگر هوشمند بورس رونیا');return res.json({success:true,message:'کلمه عبور به ایمیل شما ارسال گردید لطفا جهت مشاهده کلمه عبور ایمیل خود را بررسی نمایید',data:{emailSent:true}});}catch(e){console.error('[AUTH] recoverPassword',e);return res.status(502).json({success:false,message:'ارسال ایمیل انجام نشد. لطفا دوباره تلاش کنید'});}}
async function resetPassword(req,res){return res.status(400).json({success:false,message:'برای بازیابی کلمه عبور از گزینه بازیابی از طریق پیامک استفاده کنید'});}
async function refreshToken(req, res) {
  try {
    const token = req.body?.refreshToken || req.cookies?.refreshToken;
    if (!token) {
      return res.status(401).json({ success: false, message: 'توکن ارائه نشده', code: 'REFRESH_TOKEN_MISSING' });
    }

    const decoded = jwt.verify(token, secret('refresh'));
    if (decoded?.type !== 'refresh') {
      return res.status(401).json({ success: false, message: 'نوع توکن نامعتبر است', code: 'INVALID_REFRESH_TOKEN_TYPE' });
    }

    const user = await prisma.user.findUnique({
      where: { id: parseId(decoded.userId || decoded.sub) },
      select: USER_SELECT,
    });

    if (!user || !user.isActive || user.isDeleted) {
      return res.status(401).json({ success: false, message: 'حساب کاربری غیرفعال یا نامعتبر است', code: 'REFRESH_USER_DISABLED' });
    }

    if (user.passwordChangedAt && decoded.iat && user.passwordChangedAt.getTime() > Number(decoded.iat) * 1000) {
      return res.status(401).json({ success: false, message: 'کلمه عبور تغییر کرده است. لطفاً مجدداً وارد شوید.', code: 'REFRESH_PASSWORD_CHANGED' });
    }

    // Refresh stays bound to the original login session and cannot extend its age.
    if (!decoded.sid || !decoded.sessionStartedAt) {
      return res.status(401).json({ success: false, message: 'نشست قبلی قابل تمدید نیست. لطفاً با رمز عبور وارد شوید.', code: 'SESSION_REAUTH_REQUIRED' });
    }
    const session = await enforceSession(decoded.sid, user.id, decoded.sessionStartedAt, { requireExisting: true });
    if (!session.valid) {
      return res.status(401).json({ success: false, message: 'نشست شما منقضی یا لغو شده است. لطفاً مجدداً وارد شوید.', code: session.code });
    }

    const effectiveSubscription = await getEffectiveSubscription(user.id);
    const effectiveUser = mergeEffectiveSubscription(user, effectiveSubscription);
    const nextTokens = tokens(user, { sid: decoded.sid, sessionStartedAt: decoded.sessionStartedAt });
    setCookies(req, res, nextTokens.accessToken, nextTokens.refreshToken);

    return res.json({
      success: true,
      data: {
        user: formatUser(effectiveUser),
        token: nextTokens.accessToken,
        accessToken: nextTokens.accessToken,
        refreshToken: nextTokens.refreshToken,
      },
    });
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'توکن نامعتبر یا منقضی',
      code: error?.name === 'TokenExpiredError' ? 'REFRESH_TOKEN_EXPIRED' : 'REFRESH_TOKEN_INVALID',
    });
  }
}

async function passkeyRegistrationOptions(req,res){try{const currentPassword=String(req.body?.currentPassword||'');if(!currentPassword)return res.status(400).json({success:false,message:'برای ثبت دستگاه، رمز عبور فعلی را وارد کنید.'});const user=await prisma.user.findUnique({where:{id:Number(req.user.userId)},select:{passwordHash:true}});if(!user||!(await bcrypt.compare(currentPassword,user.passwordHash)))return res.status(401).json({success:false,message:'رمز عبور فعلی صحیح نیست.'});const data=await passkeyService.registrationOptions(req,req.user.userId);return res.json({success:true,data});}catch(error){return res.status(error.status||500).json({success:false,message:error.message||'ساخت درخواست ثبت دستگاه ناموفق بود.'});}}
async function passkeyRegistrationVerify(req,res){try{const data=await passkeyService.verifyRegistration(req,req.user.userId,req.body?.response,req.body?.challengeId,req.body?.deviceName);return res.json({success:true,data,message:'دستگاه با موفقیت ثبت شد.'});}catch(error){return res.status(error.status||500).json({success:false,message:error.message||'ثبت دستگاه ناموفق بود.'});}}
async function passkeyListDevices(req,res){try{return res.json({success:true,data:await passkeyService.listDevices(req.user.userId)});}catch(error){return res.status(500).json({success:false,message:'دریافت دستگاه‌های ثبت‌شده ناموفق بود.'});}}
async function passkeyEnable(req,res){try{return res.json({success:true,data:await passkeyService.enable(req.user.userId),message:'ورود بیومتریک فعال شد.'});}catch(error){return res.status(error.status||500).json({success:false,message:error.message||'فعال‌سازی ورود بیومتریک ناموفق بود.'});}}
async function passkeyDisable(req,res){try{return res.json({success:true,data:await passkeyService.disable(req.user.userId),message:'ورود بیومتریک غیرفعال شد.'});}catch(error){return res.status(500).json({success:false,message:'غیرفعال‌سازی ورود بیومتریک ناموفق بود.'});}}
async function passkeyRemoveDevice(req,res){try{return res.json({success:true,data:await passkeyService.removeDevice(req.user.userId,req.params.id),message:'دستگاه حذف شد.'});}catch(error){return res.status(error.status||500).json({success:false,message:error.message||'حذف دستگاه ناموفق بود.'});}}
async function passkeyRemoveAllDevices(req,res){try{return res.json({success:true,data:await passkeyService.removeAllDevices(req.user.userId),message:'همه دستگاه‌ها حذف شدند.'});}catch(error){return res.status(500).json({success:false,message:'حذف دستگاه‌ها ناموفق بود.'});}}
async function passkeyAuthenticationOptions(req,res){try{const data=await passkeyService.authenticationOptions(req,req.body?.identifier);return res.json({success:true,data});}catch(error){return res.status(error.status||500).json({success:false,message:error.message||'ورود بیومتریک در دسترس نیست.'});}}
async function passkeyAuthenticationVerify(req,res){try{
  const user=await passkeyService.verifyAuthentication(req,req.body?.challengeId,req.body?.response,PUBLIC_SELECT);
  const maintenanceRow=await prisma.globalSetting.findUnique({where:{key:'maintenance.policy'}}).catch(()=>null);
  if(maintenanceRow&&maintenanceRow.category==='maintenance'){let policy={};try{policy=JSON.parse(maintenanceRow.value)||{};}catch(_){}const roleName=String(user.Role?.name||'').toUpperCase();const isAdmin=roleName==='ADMIN'||roleName==='SUPERADMIN'||user.roleId===2;if(policy.enabled===true&&!(policy.allowAdmins!==false&&isAdmin))return res.status(503).json({success:false,code:'MAINTENANCE_MODE',maintenance:true,message:String(policy.message||'سامانه موقتاً در حال نگهداری است.').slice(0,500)});}
  try{await telegramReferralLinksService.ensureTelegramReferralLink(user.id);}catch(error){console.error('[TELEGRAM_REFERRAL] passkey login provisioning failed',{userId:user.id,code:String(error?.code||'UNKNOWN').slice(0,80)});}
  try{marketingAttribution.recordAuthenticatedVisit({userId:user.id});}catch(error){console.error('[MARKETING_ATTRIBUTION] passkey authenticated visit tracking failed',error.message);}
  const effective=await getEffectiveSubscription(user.id);const effectiveUser=mergeEffectiveSubscription(user,effective);const t=tokens(user);const session=await enforceSession(t.sid,user.id,t.sessionStartedAt);if(!session.valid)return res.status(503).json({success:false,message:'ایجاد نشست امن ناموفق بود.',code:session.code});setCookies(req,res,t.accessToken,t.refreshToken);recordAuthenticatedSiteVisit(req,res,user);
  await prisma.user.update({where:{id:user.id},data:{lastLoginAt:new Date(),loginCount:{increment:1}}}).catch(()=>{});
  return res.json({success:true,message:'ورود موفق',data:{user:formatUser({...effectiveUser,lastLoginAt:new Date()}),token:t.accessToken,accessToken:t.accessToken,refreshToken:t.refreshToken}});
}catch(error){console.error('[AUTH] passkey login failed',error?.code||error?.name||'ERROR');return res.status(error.status||500).json({success:false,message:error.message||'ورود بیومتریک ناموفق بود.'});}}
async function logout(req,res){try{siteAnalytics.removePresence({sessionId:req.cookies?.roniyaLoginSessionId,userId:req.user?.userId||req.user?.id});}catch(error){console.error('[SITE_ANALYTICS] logout presence cleanup failed:',error?.message||'UNKNOWN');}clearCookies(req,res);return res.json({success:true,message:'خروج موفق'});}
module.exports={login,register,getPublicUserCount,verify,refreshToken,logout,me,updateProfile,changePassword,getSubscription,recoverPassword,resetPassword,passkeyRegistrationOptions,passkeyRegistrationVerify,passkeyListDevices,passkeyEnable,passkeyDisable,passkeyRemoveDevice,passkeyRemoveAllDevices,passkeyAuthenticationOptions,passkeyAuthenticationVerify,refresh:refreshToken,getMe:me,getProfile:me};
