'use strict';
const express=require('express');
const rateLimit=require('express-rate-limit');
const router=express.Router();
const authenticate=require('../middlewares/auth.middleware.cjs');
const service=require('../services/roniaAssistant.service.cjs');
const tools=require('../services/roniaAssistant.tools.registry.cjs');
const history=require('../services/roniaAssistant.history.service.cjs');
const limiter=rateLimit({windowMs:60000,max:30,standardHeaders:true,legacyHeaders:false,message:{success:false,code:'ASSISTANT_RATE_LIMIT',message:'تعداد درخواست‌های دستیار بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.'}});
const userId=req=>Number(req.user&&(req.user.id??req.user.userId));
router.post('/query',authenticate,limiter,async(req,res)=>{
 const body=req.body;
 if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.message!=='string')return res.status(400).json({success:false,deterministic:true,code:'INVALID_ASSISTANT_INPUT',message:'متن درخواست باید به‌صورت رشته ارسال شود.'});
 const message=body.message.trim();
 if(!message||message.length>500)return res.status(400).json({success:false,deterministic:true,code:message?'ASSISTANT_INPUT_TOO_LONG':'ASSISTANT_INPUT_REQUIRED',message:message?'حداکثر طول درخواست ۵۰۰ نویسه است.':'متن درخواست خالی است.'});
 try{const result=await service.answer({message});return res.json({success:true,deterministic:true,engine:{name:'ronia-assistant-read-only-rules',version:'2.1.0',deterministic:true,externalMarketFallback:false},data:result});}
 catch(error){console.error('[RONIA-ASSISTANT] Query error:',error.message);return res.status(Number(error.statusCode)>=400?Number(error.statusCode):500).json({success:false,deterministic:true,message:error.message||'خطا در دستیار رونیا',code:error.code||'ASSISTANT_QUERY_ERROR'});}
});
router.get('/tools',authenticate,(req,res)=>res.json({success:true,deterministic:true,data:tools.TOOLS}));
router.post('/tools/:toolId/execute',authenticate,limiter,async(req,res)=>{
 try{
  const result=tools.executeTool(req.params.toolId,req.body||{});
  const entry={...result,id:`tool-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,inputs:req.body||{}};
  await history.appendHistory(userId(req),entry);
  return res.json({success:true,deterministic:true,engine:{name:'ronia-financial-tools',version:'1.0.0',externalMarketFallback:false},data:entry});
 }catch(error){return res.status(Number(error.statusCode)>=400?Number(error.statusCode):500).json({success:false,deterministic:true,code:error.code||'TOOL_EXECUTION_ERROR',message:error.message||'اجرای ابزار ناموفق بود.'});}
});
router.get('/history',authenticate,async(req,res)=>{try{return res.json({success:true,data:await history.getHistory(userId(req))});}catch(error){return res.status(500).json({success:false,message:'بازیابی تاریخچه ناموفق بود.'});}});
module.exports=router;
