'use strict';
const express=require('express');
const router=express.Router();
const service=require('../services/dailyFilters.service.cjs');
router.get('/universe',async function(req,res){try{const result=await service.getScreenerUniverse();res.status(result.success?200:503).json(result);}catch(e){console.error('[DAILY-FILTERS-UNIVERSE]',e);res.status(503).json({success:false,status:'UNAVAILABLE',message:e.message||'کش مرکزی نمادها در دسترس نیست.',rows:[]});}});
router.get('/',async function(req,res){try{const force=String(req.query.force||'')==='1';res.json(await service.getFilters(force));}catch(e){console.error('[DAILY-FILTERS]',e);if(!res.headersSent&&!res.writableEnded)res.status(503).json({success:false,message:e.message||'سرویس فیلترهای روزانه در دسترس نیست.'});}});
module.exports=router;
