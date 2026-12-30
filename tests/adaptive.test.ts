import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {model,production} from '../server/adaptive.ts';
import type {Store} from '../server/db.ts';
import {assemble,companions} from '../server/assembly.ts';
import {refill} from '../server/refill.ts';
import reserve from '../v3/refills.json' with {type:'json'};
import catalog from '../v3/catalog.json' with {type:'json'};

test('Studio signals follow current cover, edits, publication and deletion',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE stories(id,media,caption,brand_id,status,trashed_at,updated_at);
 CREATE TABLE workspace_meta(key,value);
 CREATE TABLE assets(id,story_id,evidence);
 INSERT INTO stories VALUES ('s','{"slides":[{"id":"a"},{"id":"b"}]}','','mildincident','approved',NULL,1);
 INSERT INTO assets VALUES ('a','s','{"source":"first"}'),('b','s','{"source":"second"}')`);
 const store={db} as Store;
 assert.equal(production(store,'Brasil').size,0);
 assert.equal(production(store,'Global').get('first'),1.5);
 db.exec(`UPDATE stories SET caption='Edited',media='{"slides":[{"id":"b"}]}'`);
 assert.deepEqual([...production(store,'Global')],[['second',1.75]]);
 db.exec(`INSERT INTO workspace_meta VALUES ('taste-reaction/mildincident/s','{"reaction":"like"}')`);
 assert.equal(production(store,'Global').get('second'),2.25);
 db.exec(`UPDATE workspace_meta SET value='{"reaction":"pass"}'`);
 assert.equal(production(store,'Global').get('second'),-1);
 db.exec('UPDATE stories SET trashed_at=2');
 assert.equal(production(store,'Global').size,0);
 db.close();
});

test('tone similarity transfers across sources with shrinkage and edition isolation',()=>{
 const sample={edition:'Global',source:'https://example.org/a',state:'lead',tone:45};
 const near={...sample,source:'https://different.org/b',tone:50};
 const score=(edition:string,state:string)=>model(edition,[{...sample,state}],x=>Buffer.alloc(400,x.tone).toString('base64'),new Map());
 const lead=score('Global','lead');
 assert.ok(lead(near)>lead({...near,tone:220})&&lead(near)<.05);
 assert.equal(score('Brasil','lead')(near),0);
 assert.ok(score('Global','pass')(near)<0);
});

for(const [edition,topics] of [
 ['Global',['Taiwan · Night market','Dabbawalas','Australia Dairy Company']],
 ['Brasil',['Edifício Itália','Brasília · 2006','Niterói']]
] as const){
 test(edition+' bounded outage, fresh reserve and coherent companion set',async()=>{
  let calls=0;
  const rows=catalog.filter(x=>x.edition===edition);
  const outage=async()=>{calls++;throw Error('unavailable')};
  const batch=await refill(edition,rows,reserve,16,outage);
  assert.equal(batch.length,16);
  assert.ok(calls<=16&&calls>3);
  assert.equal(new Set(batch.map(x=>x.artist)).size,16);
  assert.ok(new Set(batch.map(x=>x.beat)).size>=8);
  const next=await refill(edition,[...rows,...batch],reserve,16,outage);
  assert.ok(next.every(x=>!batch.some(y=>y.source===x.source)));
  const frames=topics.map(topic=>({...reserve.find(x=>x.topic===topic)!,state:'keep'}));
  const [first]=frames;
  const scene=companions(edition,first);
  const more=await refill(edition,[first],reserve,6,outage,0,[],scene);
  assert.ok(more.length&&more.every(x=>scene.related.includes(x.topic)));
  assert.equal(assemble(edition,frames.slice(0,2))?.format,'Comparison in development');
  assert.equal(assemble(edition,frames)?.format,'Visual study');
  assert.deepEqual(assemble(edition,frames)?.ids,frames.map(x=>x.id));
 });
}
