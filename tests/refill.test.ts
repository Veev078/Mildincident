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
   assert.ok(!rows.some((x:any)=>x.refill&&x.beat==='archive'));
   assert.equal(rows.filter((x:any)=>x.refill).length,reserve.filter((x:any)=>x.edition===edition&&x.beat!=='archive').length);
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

import sharp from 'sharp';
import {photoPrint,samePhoto} from '../server/photo-print.ts';
test('recompression and small centred crops cannot resurface a pass',async()=>{
 const image=sharp(Buffer.from('<svg width="600" height="600"><rect width="600" height="600" fill="#222"/><circle cx="215" cy="310" r="166" fill="#bbb"/></svg>'));
 const a=await photoPrint(await image.clone().jpeg().toBuffer());
 const b=await photoPrint(await image.clone().resize(320).jpeg({quality:52}).toBuffer());
 const crop=await photoPrint(await image.clone().extract({left:30,top:30,width:540,height:540}).jpeg().toBuffer());
 const other=await photoPrint(await image.clone().flop().jpeg().toBuffer());
 assert.ok(samePhoto(a,b)&&samePhoto(crop,a));
 assert.equal(samePhoto(a,other),false);
 const [one,two]=reserve.filter((x:any)=>x.edition==='Global');
 const rows=await refill('Global',[{state:'pass',print:a}],[{...one,print:b},{...two,print:other}],4,async()=>[]);
 assert.deepEqual(rows.map(x=>x.id),[two.id]);
});

test('wide search separates creator aliases and discards cross-edition matches',async()=>{
 const [one,two]=reserve.filter((x:any)=>x.edition==='Brasil');
 const picks=await refill('Brasil',[],[{...one,artist:'José Silva'},{...two,artist:'Jose Silva from Salvador, Brasil'}],4,async()=>reserve.filter((x:any)=>x.edition==='Global'));
 assert.equal(picks.length,1);
 assert.equal(picks[0].edition,'Brasil');
});

test('all catalogue records have comparable photo signatures',()=>{
 const prints=read('prints');
 for(const x of [...read('catalog'),...reserve])assert.equal(Buffer.from(prints[x.id],'base64').length,400);
});

import {usefulLead} from '../server/refill.ts';
test('skip opaque filenames and irrelevant facilities during live research',()=>{
 assert.equal(usefulLead('DSC_0104','Havana public phone'),false);
 assert.equal(usefulLead('Modřany, Botevova, dopravní hřiště.jpg','Roller skating rinks'),false);
 assert.equal(usefulLead('Opening rolschaatsbaan Den Haag.jpg','Roller skating rinks'),true);
 assert.equal(usefulLead('Milton Nascimento - Singer Composer (5007546427).jpg','Milton Nascimento'),true);
});

import {scenes} from '../shared/scenes.ts';
test('directed refills use only the chosen reference and never pad an empty result',async()=>{
 for(const edition of ['Global','Brasil']){
  const [scene,empty]=scenes[edition];
  const results=await refill(edition,[],reserve,4,async(_,route)=>{
   assert.equal(route[2],scene.query);return [];
  },0,[],scene);
  assert.ok(results.length&&results.every(x=>scene.related.includes(x.topic)));
  assert.deepEqual(await refill(edition,[],reserve,4,async()=>[],0,[],empty),[]);
 }
 assert.equal(usefulLead('Coletiva de Imprensa sobre som','baile funk'),false);
 const archives=await refill('Global',[],reserve,4,async()=>[],0,['archive']);
 assert.ok(archives.some(x=>x.source.includes('artic.edu/')));
});
test('Scout keeps and skips guide wide searches without excluding an entire theme',async()=>{
 const [skip,,keep]=scenes.Global;
 const calls:string[]=[];
 await refill('Global',[],reserve,4,async(_,route)=>{calls.push(route[2]);return []},0,[],undefined,[{url:skip.url,keep:false},{url:keep.url,keep:true}]);
 assert.equal(calls[0],keep.query);
 assert.ok(!calls.includes(skip.query));
});
