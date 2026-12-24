import {createHash} from 'node:crypto';

type Pick = {id:string;topic:string;edition:string;beat:string;source:string;url:string;name:string;artist:string;terms:string;license:string;hook:string;brief:string;raw?:boolean};
type Vote = Partial<Pick> & {state:string};
const groups:Record<string,string[][]>={
 Brasil:[['Olodum','sound'],['Funk carioca','style'],['Edifício Copan','design'],['Skateboarding in Brazil','street'],['Gal Costa','sound'],['Orelhões','design'],['Chico Science','street'],['Caetano Veloso','style'],['Maracatu','sound'],['Manguebeat','street'],['Carmen Miranda','style'],['Frevo','sound']],
 Global:[['Lucha libre masks','style'],['Purikura','screen'],['Dekotora','design'],['Roller disco','street'],['Northern soul','sound'],['Ganguro','style'],['Vespa scooters','design'],['Harajuku','street'],['Boomboxes','sound'],['Kogal','style'],['Breakdancing','street'],['Turntables','sound']]
};
async function commons(edition:string,[topic,beat]:string[]):Promise<Pick[]> {
 const qs=new URLSearchParams({action:'query',generator:'categorymembers',gcmtitle:'Category:'+topic,gcmtype:'file',gcmlimit:'35',prop:'imageinfo',iiprop:'url|extmetadata|size',iiurlwidth:'800',format:'json'});
 const r=await fetch('https://commons.wikimedia.org/w/api.php?'+qs,{signal:AbortSignal.timeout(7500),redirect:'error',headers:{'User-Agent':'Mildincident/0.1 (https://github.com/Veev078/Mildincident)'}});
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
  if(!artist||artist.length>150||!/^CC (BY [234]\.0)$|^CC0$/.test(license)||!terms.startsWith('https://creativecommons.org/')||
   !source?.startsWith('https://commons.wikimedia.org/wiki/File:')||!/^https:\/\/(thumb|upload)\.wikimedia\.org\//.test(url)||
   /logo|diagram|poster|screenshot|signature|map of|grave|cemitério|CD player|AM-FM|product shot|packshot|isolated on white|white background|stock photo|technical drawing|floor plan/i.test(name))continue;
  const id=createHash('sha256').update(source).digest('hex');
  const br=edition==='Brasil';
  const hook=name.replace(/\.jpe?g$/i,'').replace(/_/g,' ').slice(0,68);
  const brief=br?'Verifique a relação da foto com '+topic+'. Identifique a cena e a autoria. Procure outro ângulo e uma fonte local.':'Check this photograph against '+topic+'. Identify the scene and photographer, then find a contrasting frame and a firsthand account.';
  rows.push({id,topic,edition,beat,source,url,name,artist,terms,license,hook,brief,raw:true});
 }
 return rows;
}
export async function refill(edition:string,votes:Vote[],reserve:Pick[],limit:number,search=commons,cursor=0){
 const seen=new Set(votes.flatMap(v=>[v.id,v.source]));
 const used=(x:Pick)=>seen.has(x.source)||seen.has(x.id);
 const result:Pick[]=[];
 const family=(topic:string)=>{
  const groups=[/copan/i,/skate/i,/harajuku/i,/roller disco/i,/lucha libre/i,/osaka|purikura/i,/taichung|vespa/i,/tokyo auto salon|dekotora/i,/funk carioca|mc dricka|mc japa/i,/olodum|olinda/i];
  return groups.find(g=>g.test(topic))?.source||topic;
 };
 const fresh=(x:Pick)=>!used(x)&&!result.some(y=>x.artist===y.artist||family(x.topic)===family(y.topic)||x.source===y.source);
 const score=(beat:string)=>{
   const reviewed=votes.filter(v=>v.beat===beat&&v.state!=='new');
   return (2+reviewed.filter(v=>['keep','lead'].includes(v.state)).length)/(4+reviewed.length);
 };
 const pool=reserve.filter(x=>x.edition===edition&&!used(x)).sort((a,b)=>score(b.beat)-score(a.beat));
 const add=()=>{const x=pool.find(x=>fresh(x)&&!result.some(y=>x.beat===y.beat))||pool.find(fresh);if(x)result.push(x);return !!x};
 while(result.length<Math.min(2,limit)&&add()){}
 const list=groups[edition];
 const offset=cursor%list.length;
 const queue=[...list.slice(offset),...list.slice(0,offset)];
 const recent=votes.slice(-8);
 queue.sort((a,b)=>Number(recent.some(x=>family(x.topic||"")===family(a[0])))-Number(recent.some(x=>family(x.topic||"")===family(b[0]))));
 const jobs=queue.filter(([topic])=>!result.some(x=>family(topic)===family(x.topic))).slice(0,2);
 const cached=await Promise.allSettled(limit>result.length?jobs.map(pair=>search(edition,pair)):[]);
 for(const job of cached){
   if(job.status==='rejected'||result.length>=limit)continue;
   const candidate=job.value.filter(x=>fresh(x)&&!reserve.some(r=>r.source===x.source)).sort((a,b)=>Number(recent.some(x=>x.artist===a.artist))-Number(recent.some(x=>x.artist===b.artist)))[0];
   if(candidate)result.push(candidate);
 }
 while(result.length<limit&&add()){}
 return result.map(x=>({...x,refill:true,state:'new',priority:-10,shoot:x.source,
  angles:[((edition==='Brasil'?{style:'Quem veste o artista?',design:'Como o desenho muda a rua?',street:'Quem escolhe o palco na cidade?',sound:'Quem dá o sinal para começar?'}:{style:'Who chose the uniform?',design:'What makes a working object personal?',screen:'Who gets the last edit?',street:'Who gets to use the street?',sound:'Where does the dance floor begin?'}) as Record<string,string>)[x.beat]||x.hook]}));
}
