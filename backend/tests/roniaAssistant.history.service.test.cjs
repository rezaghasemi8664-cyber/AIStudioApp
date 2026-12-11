'use strict';
const {createHistoryService}=require('../services/roniaAssistant.history.service.cjs');

function fakePrisma(){
  const store=new Map();
  return {
    store,
    userPreference:{
      findUnique:jest.fn(async args=>{const key=args.where.userId_key.userId;const value=store.get(key);return value?{value}:null;}),
      upsert:jest.fn(async args=>{const key=args.where.userId_key.userId;const value=args.update.value;store.set(key,value);return{value};})
    }
  };
}
describe('Ronia Assistant persistent history service',()=>{
  test('persists and retrieves entries independently per user',async()=>{
    const prisma=fakePrisma(),history=createHistoryService({prisma});
    await history.appendHistory(7,{id:'a',toolId:'cash-dividend',title:'سود نقدی',status:'COMPLETED',inputs:{shares:10},result:{netDividend:100},calculatedAt:'2026-12-11T00:00:00Z'});
    await history.appendHistory(8,{id:'b',toolId:'financial-goal',title:'هدف مالی',status:'COMPLETED',inputs:{months:12},result:{projectedValue:500},calculatedAt:'2026-12-11T00:00:00Z'});
    expect((await history.getHistory(7)).map(x=>x.id)).toEqual(['a']);
    expect((await history.getHistory(8)).map(x=>x.id)).toEqual(['b']);
  });
  test('retains only the latest 50 executions',async()=>{
    const history=createHistoryService({prisma:fakePrisma()});
    for(let i=0;i<55;i++) await history.appendHistory(2,{id:String(i),toolId:'cash-dividend',title:'سود نقدی',status:'COMPLETED',inputs:{},result:{},calculatedAt:new Date(i).toISOString()});
    const rows=await history.getHistory(2);
    expect(rows).toHaveLength(50);
    expect(rows[0].id).toBe('54');
    expect(rows[49].id).toBe('5');
  });
  test('rejects invalid user identifiers',async()=>{
    const history=createHistoryService({prisma:fakePrisma()});
    await expect(history.getHistory(0)).rejects.toMatchObject({code:'AUTH_REQUIRED'});
  });
});
