'use strict';
const express=require('express');
const router=express.Router();
const auth=require('../middlewares/auth.middleware.cjs');
const service=require('../services/portfolioMonitorAlerts.service.cjs');
router.use(auth);
router.get('/',async(req,res)=>{
  try{const userId=service.userIdFromRequest(req);if(!userId)return res.status(401).json({success:false,message:'احراز هویت لازم است.'});return res.json({success:true,data:await service.getSettings(userId)});}
  catch(error){console.error('[PORTFOLIO-ALERTS] GET failed:',error);return res.status(500).json({success:false,message:'دریافت تنظیمات هشدارها ناموفق بود.'});}
});
router.put('/:symbol',async(req,res)=>{
  try{const userId=service.userIdFromRequest(req);if(!userId)return res.status(401).json({success:false,message:'احراز هویت لازم است.'});const data=await service.saveSymbolSettings(userId,req.params.symbol,req.body||{});return res.json({success:true,data});}
  catch(error){return res.status(400).json({success:false,message:error.message||'ذخیره تنظیمات هشدار ناموفق بود.'});}
});
module.exports=router;
