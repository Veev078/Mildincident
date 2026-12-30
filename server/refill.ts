import {scenes,type Scene} from '../shared/scenes.ts';
import {model} from './adaptive.ts';
import {editorialAngles,taste} from './assembly.ts';
import {photoPrint,samePhoto} from './photo-print.ts';
import prints from '../v3/prints.json' with {type:'json'};
import sharp from 'sharp';
import {createHash} from 'node:crypto';

type Pick = {id:string;topic:string;edition:string;beat:string;source:string;url:string;name:string;artist:string;terms:string;license:string;hook:string;brief:string;raw?:boolean;print?:string;refill?:boolean};
type Vote = Partial<Pick> & {state:string};
const groups:Record<string,string[][]>={
 Brasil:[
 ['Lan houses','screen','lan house periferia São Paulo'],['Batalha de rimas','sound','batalha de rima praça Brasil'],
 ['Feiras livres','food','feira livre São Paulo pastel'],['Moda de rua','style','moda de rua Salvador Bahia'],
 ["Tropicália", "sound", "Tropicália palco"],
 ["Feira de São Cristóvão", "food", "Feira São Cristóvão barracas"],
 ["Serra Pelada", "archive", "Serra Pelada garimpo"],
 ["Teatro Oficina", "screen", "Teatro Oficina Bixiga"],
 ["Edifício Itália", "space", "Edifício Itália vista"],
 ["Bate-bola", "style", "bate bola subúrbio carioca"],
 ["Frescobol", "play", "frescobol praia"],
 ["Calçadão de Copacabana", "design", "calçadão Burle Marx"],
 ["Barcos regionais", "street", "Manaus porto redes barcos"],
 ["Pororoca", "nature", "pororoca Amapá"],
 ["Milton Nascimento", "sound", "Clube da Esquina Milton Nascimento"],
 ["Tapioca", "food", "tapioca feira Pernambuco"],
 ["Cinema Novo", "screen", "Glauber Rocha filmagem"],
 ["Congada", "style", "Congada Minas Gerais"],
 ["Feira de Santana", "street", "Feira de Santana centro feira"],
 ['Lençóis Maranhenses National Park','nature','Lençóis Maranhenses'],['Cine São Luiz (Recife)','screen','cinema Recife'],['Bumba meu boi','style','Bumba meu boi Maranhão'],['Jangadas','street','jangada Ceará'],
 ['Cangaço','archive','Lampião cangaço'],['Elevador Lacerda','space','Salvador Bahia'],['Acarajé','food','acarajé Bahia'],['Futevôlei','play','futevolei Ipanema'],['Manguebeat','sound','Recife manguebeat'],['Cordel literature','design','literatura de cordel'],
 ['Ayrton Senna','play','Ayrton Senna'],['Praia de Ipanema','nature','Ipanema'],['Lina Bo Bardi','space','SESC Pompeia'],['Carmen Miranda','screen','Carmen Miranda'],['Mercado Ver-o-Peso','food','mercado Belém Pará'],
 ['Tarsila do Amaral','design','modernismo brasileiro'],['Pelourinho','street','Pelourinho Salvador'],['Chico Science','sound','Chico Science'],['Rio de Janeiro in the 1950s','archive','Rio de Janeiro 1950'],['Frevo','style','frevo Olinda'],
 ['Museu de Arte Contemporânea de Niterói','space','Niterói Niemeyer'],['Pão de queijo','food','Minas Gerais pão de queijo'],['Pantanal','nature','Pantanal Brasil'],['Capoeira','play','capoeira Bahia'],['Paraty','street','Paraty Rio'],['Cinemas in São Paulo','screen','Cine Belas Artes São Paulo'],
 ['Gal Costa','sound','Gal Costa'],['Orelhões','design','orelhão Brasil'],['Maracatu','style','maracatu Recife'],['Construction of Brasília','archive','Brasília construção']
 ],
 Global:[
 ['Internet cafés','screen','internet cafe Seoul PC bang'],['Zines','design','punk zine fair'],
 ['Gothic fashion','style','Whitby goth weekend'],['Laundromats','street','night laundromat'],
 ["Kissaten", "food", "Tokyo kissaten coffee"],
 ["Roller skating rinks", "play", "roller rink night"],
 ["Arcade cabinets", "design", "arcade cabinet neon"],
 ["Sound systems", "sound", "Kingston dub sound system"],
 ["Synchronised swimming", "nature", "synchronised swimming underwater"],
 ["Mods (subculture)", "style", "Brighton mods scooters"],
 ["Laundromats", "space", "laundromat night"],
 ["Public telephones", "street", "Havana public phone"],
 ["Méliès films", "screen", "Méliès film still"],
 ["New York City in the 1970s", "archive", "New York subway 1970s"],
 ["Bosozoku", "style", "bosozoku jackets"],
 ["Film projectors", "screen", "projection booth cinema"],
 ["Mahjong", "play", "mahjong Hong Kong alley"],
 ["Listening booths", "sound", "record shop listening booth"],
 ["Night markets in Taiwan", "food", "Taipei night market stalls"],
 ['Jeepneys','street','Manila jeepney'],['The General (1926 film)','screen','Buster Keaton'],['Sumo wrestlers','play','sumo Tokyo'],['Soviet bus stops','space','bus stop Georgia'],['Sapeurs','style','sapeurs Congo'],['Cha chaan teng','food','Hong Kong cafe'],
 ['Kowloon Walled City','archive','Kowloon Walled City'],['Diving platforms','nature','Adriatic diving'],['Pachinko parlors','design','pachinko Tokyo'],['Tango dancers','sound','Buenos Aires tango'],
 ['Flight attendants','style','airline uniform vintage'],['Dabbawalas','food','Mumbai dabbawala'],['Coney Island','play','Coney Island'],['Love hotels','space','Osaka neon'],['Ryuichi Sakamoto','sound','Ryuichi Sakamoto'],['Photo booths','design','Berlin photobooth'],
 ['Metropolis (1927 film)','screen','Fritz Lang Metropolis'],['Kites in Afghanistan','nature','Kabul kites'],['Tuk tuks','street','Bangkok street'],['World fairs','archive','Expo 67 Montreal'],
 ['Purikura','screen','purikura'],['Ferries in Istanbul','street','Istanbul ferry'],['Salt pans','nature','Salar de Uyuni'],['Northern soul','sound','Northern soul dance'],['Lucha libre masks','play','lucha libre México'],
 ['Monobloc chairs','design','plastic chairs street'],['Harajuku','style','Harajuku street style'],['Diners','food','American diners'],['Rooftop swimming pools','space','rooftop pool Singapore'],['Drive-in theaters','archive','drive in cinema']
 ]
};
// Raw hits need enough descriptive evidence to be useful in review.
export function usefulLead(name:string,topic:string){
 const title=name.replace(/\.jpe?g$/i,'').trim();
 if(!title||/^(?:(?:dscf?|img|pxl|pict|photo|image|untitled)[-_ ]*)?[\d_ -]+$/i.test(title))return false;
 if(/signing .*ceremony|press conference|coletiva de imprensa|baile funk mix|campanha eleitoral|com militantes|traffic playground|dopravní hřiště/i.test(title))return false;
 if(topic==='Roller skating rinks'&&!/roller|skating|rolschaats|patina|rollschuh/i.test(title))return false;
 return true;
}
async function commons(edition:string,[topic,beat]:string[],deadline?:AbortSignal):Promise<Pick[]> {
 const qs=new URLSearchParams({action:'query',generator:'categorymembers',gcmtitle:'Category:'+topic,gcmtype:'file',gcmlimit:'35',prop:'imageinfo',iiprop:'url|extmetadata|size',iiurlwidth:'800',format:'json'});
 const r=await fetch('https://commons.wikimedia.org/w/api.php?'+qs,{signal:AbortSignal.any([AbortSignal.timeout(7500),...(deadline?[deadline]:[])]),redirect:'error',headers:{'User-Agent':'Mildincident/0.1 (https://github.com/Veev078/Mildincident)'}});
 if(!r.ok||!r.body)throw Error();
 const chunks:Buffer[]=[];
 let size=0;
 for await(const chunk of r.body){
   if((size+=chunk.length)>2000000)throw Error();
   chunks.push(Buffer.from(chunk));
 }
 const data=JSON.parse(Buffer.concat(chunks).toString());
 if(data.error)throw Error();
 const rows:Pick[]=[];
 for(const page of Object.values<any>(data.query?.pages||{})){
  const i=page.imageinfo?.[0];
  if(!i||!(Math.min(i.width,i.height)>=900)||!/[.]jpe?g$/i.test(String(i.url).split('?')[0])||Math.max(i.width/i.height,i.height/i.width)>2.2)continue;
  const val=(key:string)=>String(i.extmetadata?.[key]?.value||'').replace(/<[^>]*>/g,'').trim();
  const license=val('LicenseShortName'), artist=val('Artist'),terms=val('LicenseUrl').replace(/^http:/,'https:');
  const source=i.descriptionurl,url=i.thumburl,name=String(page.title).slice(5);
  if(!usefulLead(name,topic)||!artist||artist.length>150||!/^CC (BY [234]\.0)$|^CC0$/.test(license)||!terms.startsWith('https://creativecommons.org/')||
   !source?.startsWith('https://commons.wikimedia.org/wiki/File:')||!/^https:\/\/(thumb|upload)\.wikimedia\.org\//.test(url)||
   /mode uit engeland|walk of fame|pose with|above wing|evento de campanha|ko[rl]eaanse weesjes|logo|diagram|poster|screenshot|signature|map of|grave|cemitério|CD player|AM-FM|product shot|packshot|isolated on white|white background|stock photo|technical drawing|floor plan/i.test(name))continue;
  const id=createHash('sha256').update(source).digest('hex');
  const br=edition==='Brasil';
  const hook=name.replace(/\.jpe?g$/i,'').replace(/_/g,' ').slice(0,68);
  const brief=br?'Verifique a relação da foto com '+topic+'. Identifique a cena e a autoria. Procure outro ângulo e uma fonte local.':'Check this photograph against '+topic+'. Identify the scene and photographer, then find a contrasting frame and a firsthand account.';
  rows.push({id,topic,edition,beat,source,url,name,artist,terms,license,hook,brief,raw:true});
 }
 return rows;
}
let openverseRetryAt=0;
async function readPublic(url:string,limit:number,signal:AbortSignal){
 const response=await fetch(url,{signal,redirect:'error',headers:{'User-Agent':'Mildincident/0.1 (https://github.com/Veev078/Mildincident)'}});
 if(response.status===429&&url.startsWith('https://api.openverse.org/')){
  openverseRetryAt=Date.now()+1000*Math.max(120,Number(response.headers.get('retry-after'))||0);
 }
 if(!response.ok||!response.body)throw Error('Source unavailable');
 const chunks:Buffer[]=[];
 let size=0;
 for await(const chunk of response.body){
  if((size+=chunk.length)>limit)throw Error('Response too large');
  chunks.push(Buffer.from(chunk));
 }
 return Buffer.concat(chunks);
}

// Resolve the original Flickr page. Search metadata alone cannot authorize a preview.
async function flickr(edition:string,[topic,beat,query]:string[],signal:AbortSignal,excluded:Set<string>):Promise<Pick[]>{
 if(Date.now()<openverseRetryAt)return [];
 const q=new URLSearchParams({q:query,license:'by',source:'flickr',page_size:'15'});
 const results=JSON.parse((await readPublic('https://api.openverse.org/v1/images/?'+q,500000,signal)).toString()).results;
 const rows=results.filter((x:any)=>x.license==='by'&&typeof x.foreign_landing_url==='string'&&!excluded.has(linkKey(x.foreign_landing_url))&&usefulLead(String(x.title||''),topic)&&!x.mature&&x.creator&&x.creator.length<130&&
  /^https:\/\/www\.flickr\.com\/photos\/[\w@.-]+\/\d+\/?$/.test(x.foreign_landing_url)&&
  !/logo|diagram|screenshot|poster|packshot|product shot|white background/i.test(x.title||''));
 const checks=await Promise.allSettled(rows.slice(0,2).map(async(x:any)=>{
  const source=String(x.foreign_landing_url);
  const key=source.split('/').filter(Boolean).pop();
  const html=(await readPublic(source,2400000,signal)).toString();
  const url=html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  if(!url||!/^https:\/\/live\.staticflickr\.com\/\d+\/\d+_[a-z0-9_]+\.jpg$/.test(url)||!url.split('/').pop()?.startsWith(key+'_')||
    !/href="https:\/\/creativecommons\.org\/licenses\/by\/2\.0\/[^"]*"[^>]*rel="license\b/.test(html))throw Error('Unconfirmed record');
  const name=String(x.title||query).slice(0,100);
  return {edition,topic:query,beat,url,source,name,artist:x.creator,license:'CC BY 2.0',terms:'https://creativecommons.org/licenses/by/2.0/',
   id:createHash('sha256').update(source).digest('hex'),raw:true,hook:name.slice(0,68),
   brief:edition==='Brasil'?'Confira a relação com '+query+'. Localize a cena e procure a sequência do fotógrafo.':'Verify the connection to '+query+'. Identify the setting and trace the photographer’s sequence.'};
 }));
 return checks.flatMap(r=>r.status==='fulfilled'?[r.value]:[]);
}

// Screen out blank or unusable thumbnails without retaining image bytes.
async function inspect(x:Pick,signal:AbortSignal){
 if(!/^https:\/\/(?:(?:thumb|upload)\.wikimedia\.org|live\.staticflickr\.com)\//.test(x.url))return null;
 const bytes=await readPublic(x.url,3000000,signal);
 const img=sharp(bytes,{limitInputPixels:12000000});
 const meta=await img.metadata();
 if(meta.format!=='jpeg'||Math.min(meta.width,meta.height)<400||Math.max(meta.width/meta.height,meta.height/meta.width)>2.2)return null;
 const pixels=await img.resize(48,48,{fit:'fill'}).greyscale().raw().toBuffer();
 let sum=0,sq=0,extreme=0;
 for(const p of pixels){sum+=p;sq+=p*p;if(p<6||p>249)extreme++}
 const contrast=Math.sqrt(sq/pixels.length-(sum/pixels.length)**2);
 if(contrast<15||extreme>pixels.length*.76)return null;
 return {...x,print:await photoPrint(bytes)};
}
const family=(topic='')=>{
 const keys=[/mermaid parade/i,/cat woman|harajuku|tokyo street fashion/i,/baile funk|funk carioca/i,/olinda|olodum/i, /marajó|bumba meu boi/i, /belém|círio|ver-o-peso/i, /recife|manguebeat|cine são luiz/i,/havana/i,/kyoto|pachinko/i,/rizal|jeepney/i,/rooftop/i,/kites/i,/niterói/i,/buenos aires|tango/i,/jangadas|paracuru|beira-mar/i,/copan/i,/skate/i,/harajuku/i,/roller disco/i,/lucha libre/i,/osaka|purikura/i,/taichung|vespa/i,/tokyo auto salon|dekotora/i,/funk carioca|mc dricka|mc japa|funk no museu/i,/ipanema/i,/cangaço/i,/sumo/i,/dabbawala/i,/carmen miranda/i,/sapeur/i,/sakamoto/i];
 return keys.find(g=>g.test(topic))?.source||topic.toLowerCase();
};
const signature=(x:Partial<Pick>)=>(typeof x.print==="string"&&x.print)||(prints as Record<string,string>)[x.id||''];
const creator=(x:string)=>String(x).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/ from .+$/,'').replace(/[^\p{L}\p{N}]/gu,'')||x;
const linkKey=(url='')=>String(url).replace(/\/$/,'').replace(/^https:\/\/www\.flickr\.com\/photos\/[^/]+\//,'flickr:');
// Cache successful public search metadata only. Review decisions, original
// verification and download checks always run against current state.
const cache=new Map<string,{until:number;rows:Pick[]}>();
async function cached(key:string,load:()=>Promise<Pick[]>){
 const hit=cache.get(key);
 if(hit&&hit.until>Date.now())return hit.rows;
 const rows=await load();
 if(rows.length){
  if(cache.size>=32)cache.delete(cache.keys().next().value!);
  cache.set(key,{until:Date.now()+300000,rows});
 }
 return rows;
}

export async function refill(edition:string,votes:Vote[],reserve:Pick[],limit:number,search=commons,cursor=0,mix:string[]=[],scene?:Scene,signals:{url:string;keep:boolean}[]=[],used=new Map<string,number>()){
 votes=votes.filter(v=>!v.edition||v.edition===edition);
 limit=Math.min(20,limit);
 const past=[...new Set(votes.map(signature).filter(Boolean))];
 const memo=new Map<string,boolean>();
 function seenPhoto(x:Pick){
  const key=signature(x);
  if(!key)return false;
  if(!memo.has(key))memo.set(key,past.some(p=>samePhoto(p,key)));
  return memo.get(key)!;
 }
 const seen=new Set(votes.flatMap(v=>[v.id,linkKey(v.source),v.print]).filter(Boolean));
 const result:Pick[]=[];
 const accepts=(beat:string)=>scene?true:mix.length?mix.includes(beat):beat!=='archive';
 const fresh=(x:Pick)=>accepts(x.beat)&&!seen.has(x.id)&&!seen.has(linkKey(x.source))&&!seenPhoto(x)&&
   !result.some(y=>creator(x.artist)===creator(y.artist)||family(x.topic)===family(y.topic)||linkKey(x.source)===linkKey(y.source)||samePhoto(signature(x),signature(y)));
 const history=votes.filter(v=>v.refill||v.state&&v.state!=='new');
 const learned=model<Partial<Vote>>(edition,history,signature,used);
 const preference=taste(edition,history);
 const recent=history.slice(-12);
 const familiar=(x:Pick)=>recent.some(v=>family(v.topic)===family(x.topic)||v.artist&&creator(v.artist)===creator(x.artist));
 // Distinguish a photo worth building around from a simple save. Give
 // unseen beats a neutral prior and avoid overfitting to a small sample.
 const affinity=(beat:string)=>{
   const reviewed=history.filter(v=>v.beat===beat&&v.state!=='new').slice(-24);
   const leads=reviewed.filter(v=>v.state==='lead').length;
   return (2+2*leads+reviewed.filter(v=>v.state==='keep').length)/(4+reviewed.length+leads);
 };
 const counts=(beat:string)=>recent.filter(x=>x.beat===beat).length;
 const weight=(beat:string,topic:string,artist?:string)=>{
   return affinity(beat)+preference(topic)-.31*counts(beat)-4*Number(recent.some(v=>family(v.topic)===family(topic)))-
    2*Number(artist&&recent.some(v=>v.artist===artist)||false)-3*Number(result.some(v=>v.beat===beat));
 };
 const pool=reserve.filter(x=>x.edition===edition&&(!scene||scene.related.includes(x.topic)));
 const rankPhoto=(x:Pick)=>learned(x)+weight(x.beat,x.topic,x.artist)+(x.source.includes('flickr.com/')&&!x.raw?0.18:0);
 const add=(choices:Pick[])=>{
  const next=choices.filter(fresh).sort((a,b)=>rankPhoto(b)-rankPhoto(a))[0];
  if(!next||result.length>=limit)return false;
  result.push(next);return true;
 };
 const seeds=pool.filter(x=>!familiar(x));
 add(seeds);
 const routes=groups[edition].filter(([,beat])=>accepts(beat));
 const pos=(cursor+history.length)%Math.max(1,routes.length);
 const queue=[...routes.slice(pos),...routes.slice(0,pos)].filter(([topic,,q])=>!result.some(x=>[family(topic),family(q)].includes(family(x.topic))));
 // A kept reference gets an extra turn. Skips never suppress its entire genre.
 const ratings=new Map(signals.filter(Boolean).map(v=>[v.url,v.keep]));
 const open=scenes[edition].filter(s=>accepts(s.beat)&&ratings.get(s.url)!==false);
 const leads=[...open.filter(s=>ratings.get(s.url)),...open.filter(s=>!ratings.get(s.url)),...open.filter(s=>ratings.get(s.url))];
 const lead=scene||(leads.length?leads[Math.floor(cursor/2)%leads.length]:undefined);
 const jobs:string[][]=lead?[[lead.query,lead.beat,lead.query]]:[];
 if(scene?.id==='anchor'){
  for(const topic of scene.related.slice(0,2))jobs.push([topic,scene.beat,topic.replaceAll(' · ',' ')]);
 }
 while(!scene&&queue.length&&jobs.length<Math.min(16,Math.max(3,limit))){
  // Reserve one route for the least explored side of this edition.
  const rank=([topic,beat]:string[])=>weight(beat,topic)-5*Number(jobs.some(j=>j[1]===beat))
   -(jobs.length%3===2?Math.min(3,history.filter(v=>v.beat===beat).length)*.65:0);
  queue.sort((a,b)=>rank(b)-rank(a));
  jobs.push(queue.shift()!);
 }
 const signal=AbortSignal.timeout(13000);
 const excluded=new Set([...seen,...reserve.map(x=>linkKey(x.source))].filter((x):x is string=>!!x));
 // Three concurrent routes, one shared deadline, no unbounded fan-out.
 const candidates:Pick[]=[];
 // Spend a second route on Flickr when its reviewed results outperform
 // Commons. Keep at least one route for exploration in each full wave.
 const preferFlickr=learned({source:'https://www.flickr.com/'})>
  learned({source:'https://commons.wikimedia.org/'});
 const failures=[0,0];
 for(let i=0;i<jobs.length&&!signal.aborted;i+=3){
  const live=await Promise.allSettled(jobs.slice(i,i+3).map(async(pair,index)=>{
   const useFlickr=!!scene||index===0||index===1&&preferFlickr;
   const provider=Number(useFlickr);
   if(failures[provider]>=3)return;
   try{
   const entries=search!==commons?await search(edition,pair):
    await cached(JSON.stringify([edition,useFlickr,pair]),()=>useFlickr?
     flickr(edition,pair,signal,excluded):commons(edition,pair,signal));
   const terms=pair[2].normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().match(/[a-z0-9]{4,}/g)||[];
   const relevant=(x:Pick)=>!scene||!x.raw||!terms.length||terms.some(t=>
    x.name.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().includes(t));
   const options=entries.filter(x=>x.edition===edition&&relevant(x)&&fresh(x)&&!pool.some(r=>linkKey(x.source)===linkKey(r.source)));
   const start=cursor%Math.max(1,options.length);
   for(const x of [...options.slice(start),...options.slice(0,start)].slice(0,3)){
    if(search!==commons)return x;
    if(signal.aborted)break;
    try{
     const ok=await inspect(x,signal);
     if(ok&&fresh(ok)&&!pool.some(r=>samePhoto(ok.print,signature(r))))return ok;
    }catch{ /* Try the next distinct original. */ }
   }
   }catch{failures[provider]++}
  }));
  for(const r of live)if(r.status==='fulfilled'&&r.value)candidates.push(r.value);
  if(candidates.length>=limit)break;
 }
 const novel=candidates.filter(x=>!familiar(x));
 if(lead)add(novel.filter(x=>x.topic===lead.query));
 if(result.length<2&&novel.length)add(novel);
 if(result.length<2&&!result.some(x=>x.source.includes('flickr.com')))add(seeds.filter(x=>x.source.includes('flickr.com')));
 if(result.length<2)add(seeds);
 const all=[...novel,...seeds];
 while(result.length<limit&&(add(all)||add([...candidates,...pool]))){}
 return result.map(x=>({...x,refill:true,state:'new',priority:-10,shoot:x.source,angles:editorialAngles({...x,state:'new'})}));
}
