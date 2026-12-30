// Read-only. Uses a new in-memory queue per edition, never the founder's Vault.
// Pass --live to include public Openverse, Flickr and Commons requests.
import {refill} from './refill.ts';
import catalog from '../v3/catalog.json' with {type:'json'};
import reserve from '../v3/refills.json' with {type:'json'};

const live=process.argv.includes('--live');
for(const edition of ['Global','Brasil']){
 const history:Parameters<typeof refill>[1]=catalog.filter(x=>x.edition===edition);
 const seen=new Set(history.map(x=>x.id));
 for(let round=1;round<=4;round++){
  const start=performance.now();
  const batch=await refill(edition,history,reserve,16,live?undefined:async()=>[],2*(round-1));
  const hosts:Record<string,number>={};
  for(const frame of batch){
   if(seen.has(frame.id)||frame.edition!==edition)throw Error('Duplicate or cross-edition result');
   seen.add(frame.id);
   const host=new URL(frame.source).hostname;
   hosts[host]=(hosts[host]||0)+1;
   history.push({...frame,state:'pass'});
  }
  console.log(JSON.stringify({edition,round,live,records:batch.length,web:batch.filter(x=>x.raw).length,
   creators:new Set(batch.map(x=>x.artist)).size,themes:new Set(batch.map(x=>x.beat)).size,
   hosts,ms:Math.round(performance.now()-start)}));
  if(!batch.length)break;
 }
}
