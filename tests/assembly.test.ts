import test from 'node:test';
import assert from 'node:assert/strict';
import {assemble,taste} from '../server/assembly.ts';
import picks from '../v3/refills.json' with {type:'json'};
for(const edition of ['Global','Brasil']){
 test(edition+' connections respect edition, leads, creator, passes and raw search status',()=>{
  const pair=picks.filter(x=>x.edition===edition&&x.source.includes('artic.edu')).map(x=>({...x,state:'keep'}));
  const [a,b]=pair;
  assert.deepEqual(assemble(edition,[a,{...b,state:'lead'}])?.ids,[b.id,a.id]);
  for(const x of [{...b,state:'pass'},{...b,raw:true},{...b,artist:a.artist},{...b,edition:'elsewhere'}])
   assert.equal(assemble(edition,[a,x]),undefined);
  assert.ok(taste(edition,[a])(b.topic)>0);
  assert.ok(taste(edition,[{...a,state:'pass'}])(b.topic)<0);
  assert.equal(taste(edition,[{...a,raw:true}])(b.topic),0);
 });
}
