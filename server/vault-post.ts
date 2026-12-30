import {createHash} from 'node:crypto';
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {z} from 'zod';
import {ideaSchema,type Idea} from '../shared/domain.ts';
import {type Store,type AssetWrite} from './db.ts';
import {type LiveEditorial} from './providers/editorial.ts';
import {fixturePhoto,fixtureImage} from './providers/fixtures.ts';
import {PHOTO_BYTES_MAX} from './providers/http.ts';
import {imageWork,inspectImage,thumbnail,editorialResolution} from './images.ts';
import {imageRights} from './rights.ts';
import {AppError} from './errors.ts';

const input=z.object({ids:z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(6).refine(xs=>new Set(xs).size===xs.length),angle:z.string().trim().max(160).default('')}).strict();
const record=z.object({source:z.string().max(1500).regex(/^https:\/\/(www\.artic\.edu\/artworks\/\d+|commons\.wikimedia\.org\/wiki\/File:[^?#]+|www\.flickr\.com\/photos\/[\w@.-]+\/\d+\/?)$/),topic:z.string().min(1).max(180),name:z.string().min(1).max(500),hook:z.string().optional(),brief:z.string().optional()});
type Frame=z.infer<typeof record>;
function key(url:string){return decodeURIComponent(new URL(url).pathname).replaceAll('_',' ').replace(/\/$/,'')}
export async function original(live:LiveEditorial,x:Frame){
 const choices=await live.sources.originals(x.source,x.name,true);
 const p=choices.find(r=>r.imageUrl&&!r.pageContextOnly&&new URL(r.source).hostname===new URL(x.source).hostname&&key(r.source)===key(x.source));
 if(!p?.imageUrl)throw Error('Original unavailable');
 const response=await live.sources.http.get(p.imageUrl,PHOTO_BYTES_MAX,'image/jpeg,image/png,image/webp');
 // The subject of this editor-selected sequence is the specific catalogue file.
 // This verifies the file identity only. Its proposed story angle is still a question.
 const asset=await inspectImage(response.bytes,{...p,imageUrl:response.url,relevance:'exact',vision:false,
  matchNote:'Selected by the editor from this exact file record. Verify narrative details separately.'});
 if(!editorialResolution(asset.width,asset.height)||imageRights(asset.evidence,true).status!=='ready')throw Error('Check source or resolution');
 asset.preview=await thumbnail(asset.bytes!);
 return asset;
}
export async function buildVaultPost(store:Store,live:LiveEditorial,dir:string,edition:string,body:unknown){
 const {ids,angle}=input.parse(body);
 const br=edition==='Brasil',brand=br?'mildincident-brasil':'mildincident';
 const file=join(dir,edition+'.json');
 const snapshot=existsSync(file)?readFileSync(file,'utf8'):'';
 const items=snapshot?JSON.parse(snapshot).data.items:[];
 const frames=ids.map(id=>{
  const checked=record.safeParse(items.find((x:any)=>x.id===id&&x.edition===edition&&['keep','lead'].includes(x.state)));
  if(!checked.success)throw new AppError(409,'vault_selection','Choose current saved catalogue photos in this edition.');
  return checked.data;
 });
 const openingId='vault-'+createHash('sha256').update(JSON.stringify([brand,...ids])).digest('hex').slice(0,40);
 const previous=store.db.prepare('SELECT status,trashed_at FROM stories WHERE brand_id=? AND id=?').get(brand,openingId);
 if(previous){
  if(previous.trashed_at||previous.status!=='approved')throw new AppError(409,'vault_archive','This selection is already in Archive. Restore it there first.');
  return {id:openingId,brand};
 }
 const first=frames[0], unknown=br?'Não informado':'Unknown';
 const title=angle||(frames.length===1?first.hook:undefined)||frames.map(x=>x.topic).join(' / ').slice(0,160);
 const idea:Idea=ideaSchema.parse({title,subject:frames.map(x=>x.topic).join(' / ').slice(0,180),date:unknown,place:unknown,
  kind:frames.length===1?'artwork':'collection',aliases:[],context:[],
  angle:frames.map(x=>x.brief).filter(Boolean).join(' ').trim().slice(0,1000)||title,
  sources:frames.map(x=>({title:x.name.slice(0,215),url:x.source,evidence:x.name})),
  visuals:{strength:'strong',note:br?'Seleção manual do acervo.':'Editor-selected Vault sequence.',leads:frames.slice(0,5).map(x=>({url:x.source,note:x.topic}))}});
 const assets:AssetWrite[]=[];
 for(const [n,x] of frames.entries()){
  try{
   const asset=await imageWork.run('manual',async()=>store.fixture?
    inspectImage(await fixtureImage(n),{...fixturePhoto(idea,n%2),source:x.source,imageUrl:x.source,title:x.topic}):original(live,x));
   if(assets.some(a=>a.checksum===asset.checksum))throw Error('Duplicate');
   assets.push(asset);
  }catch{throw new AppError(422,'vault_original','Slide '+(n+1)+' ('+x.topic+') needs a different original. Check the source, size, permission or duplicate. Your selection is intact.')}
 }
 if(readFileSync(file,'utf8')!==snapshot)throw new AppError(409,'vault_changed','Vault changed. Reload to review the latest saves.');
 const preset=store.presets(brand)[0];
 const [story]=store.addIdeas(brand,{...preset,language:br?'pt-BR':'en'},title,[idea],openingId,new Map([[idea,assets]]),true);
 if(!story)throw new AppError(409,'vault_exists','This subject already exists or was removed. Check Archive or choose a different sequence.');
 return {id:story.id,brand};
}
