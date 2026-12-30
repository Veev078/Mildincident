import type {Store} from './db.ts';

// Recompute against current selections, so removing or reordering a slide
// changes the signal without duplicating events or retaining deleted data.
export function production(store:Store,edition:string){
 const brand=edition==='Brasil'?'mildincident-brasil':'mildincident';
 const rows=store.db.prepare(`
   WITH recent AS (
    SELECT id,media,caption,(SELECT json_extract(value,'$.reaction') FROM workspace_meta
      WHERE key='taste-reaction/' || stories.brand_id || '/' || stories.id) reaction
    FROM stories WHERE brand_id=? AND status='approved'
    AND trashed_at IS NULL ORDER BY updated_at DESC LIMIT 80
   )
   SELECT json_extract(a.evidence,'$.source') source,
     max(CASE WHEN s.reaction='pass' THEN -1 ELSE
      1 + (slide.key=0)*0.5 + (length(trim(coalesce(s.caption,'')))>0)*0.25
      + CASE WHEN s.reaction='like' THEN 0.5 ELSE 0 END END) strength
   FROM recent s, json_each(s.media,'$.slides') slide
   JOIN assets a ON a.story_id=s.id AND a.id=json_extract(slide.value,'$.id')
   GROUP BY source`).all(brand);
 return new Map(rows.map(r=>[String(r.source),Number(r.strength)]));
}

type Sample={source?:string;state?:string;edition?:string};
// Coarse tonal distribution, centre/surround separation and edge density.
// These are retrieval features, never evidence of subject, place or rights.
export function composition(print?:string){
 if(print?.length!==536)return;
 const pixels=Buffer.from(print,'base64');
 if(pixels.length!==400)return;
 let centre=0,total=0,edges=0;
 pixels.forEach((p,i)=>{
  total+=p;
  if(i%20>=5&&i%20<15&&i>=100&&i<300)centre+=p;
  if(i%20)edges+=Math.abs(p-pixels[i-1]);
  if(i>=20)edges+=Math.abs(p-pixels[i-20]);
 });
 return [total/400/255,(centre/100-(total-centre)/300)/255,edges/760/100];
}
export function model<T extends Sample>(edition:string,history:T[],signature:(x:T)=>string|undefined,used:Map<string,number>){
 const provider=(x:T)=>String(x.source).split('/')[2];
 const samples=history.filter(x=>x.edition===edition&&['lead','keep','pass'].includes(x.state||""))
  .slice(-120).map(x=>({host:provider(x),vector:composition(signature(x)),
   reward:(x.state==='pass'?-1:x.state==='lead'?1.5:1)+ (used.get(x.source||'')||0)}));
 const cache=new Map<T,number>();
 return (x:T)=>{
  if(cache.has(x))return cache.get(x)!;
  const vector=composition(signature(x));
  let visual=0,mass=0,source=0,n=0;
  for(const s of samples){
   if(s.host===provider(x)){source+=s.reward;n++}
   if(!vector||!s.vector)continue;
   const distance=vector.reduce((d,v,i)=>d+(v-s.vector![i])**2,0);
   const weight=Math.exp(-24*distance);
   visual+=s.reward*weight;mass+=weight;
  }
  const score=Math.max(-.35,Math.min(.35,.18*visual/(6+mass)+.16*source/(8+n)));
  cache.set(x,score);return score;
 };
}
