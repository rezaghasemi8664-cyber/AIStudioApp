'use strict';
const prismaModule=require('../config/prisma.cjs');
const defaultPrisma=prismaModule.prisma||prismaModule;
const KEY='roniaAssistant.history.v1';
const MAX=50;
function uid(value){const id=Number(value);if(!Number.isInteger(id)||id<=0)throw Object.assign(new Error('شناسه کاربر معتبر نیست.'),{statusCode:401,code:'AUTH_REQUIRED'});return id;}
function createHistoryService({prisma=defaultPrisma}={}) {
 async function getHistory(userId){const id=uid(userId);const row=await prisma.userPreference.findUnique({where:{userId_key:{userId:id,key:KEY}},select:{value:true}});if(!row?.value)return[];try{const data=JSON.parse(row.value);return Array.isArray(data)?data.slice(0,MAX):[];}catch(_){return[];}}
 async function appendHistory(userId,entry){const id=uid(userId),items=await getHistory(id);const safe={id:entry.id,toolId:entry.toolId,title:entry.title,status:entry.status,inputs:entry.inputs,result:entry.result,notes:entry.notes,calculatedAt:entry.calculatedAt,dataSources:entry.dataSources,warnings:entry.warnings};items.unshift(safe);const value=JSON.stringify(items.slice(0,MAX));await prisma.userPreference.upsert({where:{userId_key:{userId:id,key:KEY}},create:{userId:id,key:KEY,value},update:{value,updatedAt:new Date()}});return safe;}
 return {getHistory,appendHistory};
}
const service=createHistoryService();
module.exports={...service,createHistoryService};
