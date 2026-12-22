import express, {type Express} from 'express';
import {existsSync, readFileSync, writeFileSync, renameSync, mkdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {authentication} from './auth.ts';

// Single Render instance. No reads or writes to the editorial database.
export function registerVault(app: Express, auth: ReturnType<typeof authentication>, databasePath:string) {
  const dir=join(dirname(databasePath),'visual-vault-v1');
  const file=(name:string)=>readFileSync(join('v3',name),'utf8');
  app.get('/vault-login.js',(_req,res)=>res.type('js').send(file('login.js')));
  app.get('/vault',(req,res)=>{
    auth.authenticate(req,res,error=>{
      if(error){res.type('html').send(file('login.html'));return}
      const page=file('index.html').split('<script>')[0];
      res.set('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob: https://thumb.wikimedia.org https://upload.wikimedia.org https://live.staticflickr.com; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
      res.type('html').send(page.replace(/<meta http-equiv="Content-Security-Policy".*>/,'')+'<script src="/api/vault/client.js"></script></html>');
    });
  });
  app.get('/api/vault/client.js',(_req,res)=>{
    const js=file('index.html').split('<script>')[1].split('</script>')[0];
    res.type('js').send(js.replace('/*PACK*/[]',()=>file('catalog.json').trim()).replace('/*FEEDS*/{}',()=>file('sources.json').trim()));
  });
  // Only send the editorial preview strip, never uploaded files or personal notes.
  app.get('/api/vault/overview/:edition',(req,res)=>{
    const edition=req.params.edition;
    if(edition!=='Global' && edition!=='Brasil'){res.sendStatus(404);return}
    const path=join(dir,edition+'.json');
    type Frame={id:string;state:string;topic:string;url:string;edition:string;artist:string;
      source:string;hook?:string;brief:string;beat:string;priority:number;addition?:boolean};
    const catalog:Frame[]=JSON.parse(file('catalog.json')).filter((x:Frame)=>x.edition===edition);
    const saved=existsSync(path)?JSON.parse(readFileSync(path,'utf8')).data:null;
    const items:Frame[] = saved?.items??catalog;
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
    const score=(i:Frame)=>i.priority-Math.min(2,votes.get(i.beat)||0);
    const pool=eligible.filter(i=>states.get(i.id)!=='pass').sort((a,b)=>score(a)-score(b));
    const picks:Frame[]=[];
    while(pool.length){
      const index=pool.findIndex(i=>!picks.slice(-3).some(other=>other.beat===i.beat||other.artist===i.artist));
      picks.push(pool.splice(index<0?0:index,1)[0]);
    }
    const pending=items.filter(i=>i.state==='new'&&!known.has(i.id)).length;
    const existing=eligible.filter(i=>states.get(i.id)==='new').length;
    const additions=Math.min(Math.max(0,60-items.length),eligible.filter(i=>!states.has(i.id)).length);
    res.json({remaining:pending+existing+additions,kept:items.filter(i=>['keep','lead'].includes(i.state)).length,
      drafts:saved?.drafts.length??0,photos:picks.filter(i=>states.has(i.id)||items.length<60)
       .map(({id,topic,url,artist,source,hook,brief,beat})=>({id,topic,url,artist,source,hook,brief,beat,saved:['keep','lead'].includes(states.get(id)||'')}))});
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
      data.items.length>60 || data.items.some((i:any)=>!i||typeof i.id!=='string'||i.edition!==req.params.edition||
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
}
