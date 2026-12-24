import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {refill} from '../server/refill.ts';

const read=(name:string)=>JSON.parse(readFileSync('v3/'+name+'.json','utf8'));
const reserve=read('refills');
for(const edition of ['Brasil','Global']){
 test(edition+' search outage uses credited reserves once and respects passes',async()=>{
   const rows=read('catalog').filter((x:any)=>x.edition===edition);
   const ids=new Set(rows.map((x:any)=>x.id)),sources=new Set(rows.map((x:any)=>x.source));
   const down=async()=>{throw Error('offline')};
   for(let round=0;round<reserve.length;round++){
     const result=await refill(edition,rows,reserve,4,down);
     assert.ok(result.length<=4);
     assert.equal(new Set(result.map(x=>x.artist)).size,result.length);
     for(const x of result){
       assert.equal(x.edition,edition);
       assert.ok(x.brief.length+x.source.length<500&&x.artist&&x.license&&x.terms);
       assert.ok(!ids.has(x.id)&&!sources.has(x.source));
       rows.push({...x,state:'pass'});ids.add(x.id);sources.add(x.source);
     }
   }
   assert.equal((await refill(edition,rows,reserve,4,down)).length,0);
   assert.equal(rows.filter((x:any)=>x.refill).length,reserve.filter((x:any)=>x.edition===edition).length);
 });
}

test('a wide queue covers at least eight themes in three sets even with one favorite',async()=>{
 for(const edition of ['Brasil','Global']){
  const rows=read('catalog').filter((x:any)=>x.edition===edition);
  const seen=new Set<string>();
  for(let round=0;round<3;round++){
   const batch=await refill(edition,rows,reserve,4,async()=>[]);
   assert.equal(batch.length,4);
   assert.equal(new Set(batch.map(x=>x.beat)).size,4);
   for(const x of batch){seen.add(x.beat);rows.push({...x,state:x.beat==='style'?'lead':'pass'})}
  }
  assert.ok(seen.size>=8);
 }
});
