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
    type Frame={id:string;state:string;topic:string;url:string;edition:string;artist:string};
    const catalog:Frame[]=JSON.parse(file('catalog.json')).filter((x:Frame)=>x.edition===edition);
    const saved=existsSync(path)?JSON.parse(readFileSync(path,'utf8')).data:null;
    const items:Frame[]=saved?.items??catalog;
    const fresh=new Set(items.filter(i=>i.state==='new').map(i=>i.id));
    const order=edition==='Global'?[0,5,1,15]:[4,1,8,12];
    const picks=[...new Set([...order.map(n=>catalog[n]),...catalog])].filter(i=>i&&fresh.has(i.id));
    res.json({remaining:fresh.size,kept:items.filter(i=>['keep','lead'].includes(i.state)).length,
      drafts:saved?.drafts.length??0,photos:picks.slice(0,8).map(({id,topic,url,artist})=>({id,topic,url,artist}))});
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
