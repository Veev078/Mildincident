import {production} from './adaptive.ts';
import type {Store} from './db.ts';
import {assemble,companions} from './assembly.ts';
import { validMix } from '../shared/photo-mix.ts';
import {scenes} from '../shared/scenes.ts';
import { refill } from './refill.ts';
import express, {type Express} from 'express';
import {existsSync, readFileSync, writeFileSync, renameSync, mkdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {authentication} from './auth.ts';

// Single Render instance. Only read aggregate selection signals from Studio.
export function registerVault(app: Express, auth: ReturnType<typeof authentication>, databasePath:string,fixture:boolean,store:Store) {
  const dir=fixture?databasePath+'.vault':join(dirname(databasePath),'visual-vault-v1');
  const file=(name:string)=>readFileSync(join('v3',name),'utf8');
  app.get('/vault-login.js',(_req,res)=>res.type('js').send(file('login.js')));
  app.get('/vault',(req,res)=>{
    auth.authenticate(req,res,error=>{
      if(error){res.type('html').send(file('login.html'));return}
      const page=file('index.html').split('<script>')[0];
      res.set('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob: https://thumb.wikimedia.org https://upload.wikimedia.org https://live.staticflickr.com https://www.artic.edu; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
      res.type('html').send(page.replace(/<meta http-equiv="Content-Security-Policy".*>/,'')+'<script src="/api/vault/client.js"></script></html>');
    });
  });
  app.get('/api/vault/client.js',(_req,res)=>{
    const js=file('index.html').split('<script>')[1].split('</script>')[0];
    res.type('js').send(js.replace('/*PACK*/[]',()=>file('catalog.json').trim()).replace('/*FEEDS*/{}',()=>file('sources.json').trim()));
  });
  const pendingSearch=new Set<string>();
  const cursor=new Map<string,number>();
  app.post('/api/vault/refill/:edition',async(req,res)=>{
    const edition=req.params.edition;
    if(!['Global','Brasil'].includes(edition)){res.sendStatus(404);return}
    let scene=scenes[edition].find(s=>s.id===req.body?.scene);
    if(req.body?.scene!==undefined&&!scene){res.status(400).json({message:'Choose a reference for this publication.'});return}
    if(pendingSearch.has(edition)){res.status(409).json({message:'A photo search is already running.'});return}
    pendingSearch.add(edition);
    try{
      const path=join(dir,edition+'.json');
      const read=()=>existsSync(path)?readFileSync(path,'utf8'):null;
      const before=read();
      const catalog=JSON.parse(file('catalog.json')).filter((i:any)=>i.edition===edition);
      const data=before?JSON.parse(before).data:{items:catalog,events:[],drafts:[],refs:[],prior:[],signals:[]};
      const known=new Set(data.items.concat(data.prior).map((i:any)=>i?.id));
      for(const i of catalog)if(i.addition&&!known.has(i.id)&&data.items.length<60)data.items.push(i);
      const reserve=JSON.parse(file('refills.json'));
      if(req.body?.anchor!==undefined){
        const anchor=[...catalog,...reserve].find(x=>x.edition===edition&&x.id===req.body.anchor&&x.hook);
        if(!anchor||!data.items.some((x:any)=>x.id===anchor.id&&['lead','keep'].includes(x.state))){
          res.status(409).json({message:'Choose a saved catalogue photo from this edition.'});return
        }
        scene=companions(edition,anchor);
      }
      const room=200-data.items.length;
      if(room<=0){res.status(409).json({message:'Vault is full. Clear passed previews in Vault to make space.'});return}
      const start=cursor.get(edition)??2*Math.ceil(data.items.filter((i:any)=>i.refill).length/4);
      cursor.set(edition,start+2);
      const fresh=await refill(edition,[...catalog,...data.prior.filter(Boolean),...data.items],reserve,Math.min(room,scene?6:16),fixture?async()=>[]:undefined,start,validMix(req.body?.mix),scene,data.signals,production(store,edition));
      if(!fresh.length){res.json({ids:[],searched:0});return}
      if(read()!==before){res.status(409).json({message:'Vault changed during search. Try again to keep your latest edits.'});return}
      data.items.push(...fresh);
      const next=JSON.stringify({revision:randomUUID(),data});
      if(Buffer.byteLength(next)>5100000){res.status(409).json({message:'Clear passed previews in Vault before adding more.'});return}
      mkdirSync(dir,{recursive:true,mode:0o700});
      if(before){writeFileSync(path+'.bak.tmp',before,{mode:0o600});renameSync(path+'.bak.tmp',path+'.bak')}
      writeFileSync(path+'.tmp',next,{mode:0o600});renameSync(path+'.tmp',path);
      res.json({ids:fresh.map(x=>x.id),searched:fresh.filter(x=>x.raw).length});
    }finally{pendingSearch.delete(edition)}
  });
  // Only send the editorial preview strip, never uploaded files or personal notes.
  app.get('/api/vault/overview/:edition',(req,res)=>{
    const edition=req.params.edition;
    if(edition!=='Global' && edition!=='Brasil'){res.sendStatus(404);return}
    const path=join(dir,edition+'.json');
    type Frame={id:string;state:string;topic:string;url:string;edition:string;artist:string;
      source:string;hook?:string;brief:string;beat:string;priority:number;addition?:boolean;refill?:boolean;raw?:boolean};
    const catalog:Frame[]=JSON.parse(file('catalog.json')).filter((x:Frame)=>x.edition===edition);
    const saved=existsSync(path)?JSON.parse(readFileSync(path,'utf8')).data:null;
    const items:Frame[] = saved?.items??catalog;
    for(const i of items)if(i.refill&&typeof i.url==='string'&&((/^https:\/\/(thumb|upload)\.wikimedia\.org\//.test(i.url)&&i.source?.startsWith('https://commons.wikimedia.org/wiki/File:'))||(/^https:\/\/www\.artic\.edu\/iiif\/2\/[a-f\d-]{36}\/full\/843,\/0\/default\.jpg$/.test(i.url)&&i.source?.startsWith('https://www.artic.edu/artworks/'))||(i.url.startsWith('https://live.staticflickr.com/')&&i.source?.startsWith('https://www.flickr.com/photos/'))))catalog.push(i);
    const states=new Map(items.map(i=>[i.id,i.state]));
    const known=new Set(catalog.map(i=>i.id));
    const history=new Set<string>(saved?.prior?.map((i:Frame)=>i.id));
    // Only commissioned frames can lead. Keep a saved original available for research.
    const additionsAllowed=catalog.filter(i=>i.hook&&i.addition&&!states.has(i.id)&&!history.has(i.id)).slice(0,Math.max(0,60-items.length));
    const eligible=catalog.filter(i=>i.hook&&states.has(i.id)).concat(additionsAllowed);
    const votes=new Map<string,number>();
    for(const i of eligible){
      const state=states.get(i.id);
      const value=state==='lead'?2:state==='keep'?1:state==='pass'?-0.25:0;
      votes.set(i.beat,(votes.get(i.beat)||0)+value);
    }
    const score=(i:Frame)=>(i.refill&&states.get(i.id)!=="new"?12:i.priority)+(i.source?.includes("artic.edu/")&&states.get(i.id)==="new"?50:0)-Math.min(2,votes.get(i.beat)||0);
    const pool=eligible.filter(i=>states.get(i.id)!=='pass').sort((a,b)=>score(a)-score(b));
    const picks:Frame[]=[];
    while(pool.length){
      const index=pool.findIndex(i=>!picks.slice(-3).some(other=>other.beat===i.beat||other.artist===i.artist));
      picks.push(pool.splice(index<0?0:index,1)[0]);
    }
    const pending=items.filter(i=>i.state==='new'&&!known.has(i.id)).length;
    const existing=eligible.filter(i=>states.get(i.id)==='new').length;
    const additions=Math.min(Math.max(0,60-items.length),eligible.filter(i=>!states.has(i.id)).length);
    res.json({pairing:assemble(edition,picks.map(i=>({...i,state:states.get(i.id)??"new"}))),remaining:pending+existing+additions,kept:items.filter(i=>['keep','lead'].includes(i.state)).length,
      drafts:saved?.drafts.length??0,photos:picks.filter(i=>states.has(i.id)||items.length<60)
       .map(({id,topic,url,artist,source,hook,brief,beat,raw})=>({id,topic,url,artist,source,hook,brief,beat,raw,saved:['keep','lead'].includes(states.get(id)||'')}))});
  });
  app.route('/api/vault/:edition').all((req,res,next)=>{
    if(!['Brasil','Global'].includes(req.params.edition)){res.sendStatus(404);return}
    res.locals.file=join(dir,req.params.edition+'.json');
    next();
  }).get((_req,res)=>{
    const path=res.locals.file;
    res.type('json').send(existsSync(path)?readFileSync(path):'{"revision":"0","data":null}');
  }).put(express.raw({type:'application/octet-stream',limit:'5mb',inflate:false}),(req,res)=>{
    if(!Buffer.isBuffer(req.body)){res.sendStatus(415);return}
    let data;
    try{data=JSON.parse(req.body.toString())}catch{res.sendStatus(400);return}
    if(!data || !['items','events','prior','signals','refs','drafts'].every(k=>Array.isArray(data[k])) ||
      data.items.length>200 || data.items.filter((x:any)=>!x?.refill).length>60 || data.items.some((i:any)=>!i||typeof i.id!=='string'||i.edition!==req.params.edition||
      !['new','lead','keep','pass'].includes(i.state)|| (i.src!==undefined && (typeof i.src!=='string'||i.src.length>900000||!i.src.startsWith('data:image/jpeg;base64,'))))){
      res.sendStatus(400);return
    }
    const path=res.locals.file;
    const current=existsSync(path)?readFileSync(path,'utf8'):null;
    if(req.get('if-match')!==(current?JSON.parse(current).revision:'0')){res.sendStatus(409);return}
    mkdirSync(dir,{recursive:true,mode:0o700});
    const revision=randomUUID();
    if(current){writeFileSync(path+'.bak.tmp',current,{mode:0o600});renameSync(path+'.bak.tmp',path+'.bak')}
    writeFileSync(path+'.tmp',JSON.stringify({revision,data}),{mode:0o600});
    renameSync(path+'.tmp',path);
    res.json({revision});
  });
  return dir;
}
