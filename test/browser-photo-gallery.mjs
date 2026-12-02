// Browser acceptance in an isolated HTTPS Studio with generated images and fixed provider fixtures.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import {createServer} from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import sharp from 'sharp';
import {PhotographyService} from '../src/photography/service.js';
import {passwordHash} from '../src/workspace/private-access.js';
import {startWorkspace} from '../src/workspace/runtime.js';
import {createWorkspaceServer} from '../src/workspace/server.js';
import {workspaceSnapshot} from './helpers/workspace-fixture.js';

const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mi-photo-gallery-browser-'));
const key=path.join(dir,'key.pem'),cert=path.join(dir,'cert.pem');
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost',
  '-addext','subjectAltName=DNS:localhost'],{stdio:'ignore'});
const tls={key:await fs.readFile(key),cert:await fs.readFile(cert)};
const listener=createServer(tls);
await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
const port=listener.address().port;
await new Promise(resolve=>listener.close(resolve));
const origin='https://localhost:'+port;
const password='Synthetic-only-photo-gallery-fixture-password';
const env={STUDIO_MODE:'hosted',STUDIO_DATA_DIR:path.join(dir,'data'),STUDIO_PUBLIC_ORIGIN:origin,STUDIO_PASSWORD_HASH:await passwordHash(password),PORT:String(port)};
const snapshot=workspaceSnapshot();
const existing=snapshot.records.stories[0];
Object.assign(existing,{title:'Stone garden pavilion',subject:'Stone garden pavilion architecture'});
const fixture=async color=>sharp({create:{width:800,height:620,channels:3,background:color}}).jpeg().toBuffer();
const [archiveA,archiveB,uploadA,uploadB]=await Promise.all(['#69102e','#1b5a9d','#aaa233','#49b867'].map(fixture));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
let waits=[];
const galleryAdapters={
 async search(task,plan,signal) {
  if (task.provider==='publisher') throw Error('SOURCE_HTTP_403');
  if (task.provider!=='commons' || task.page!==1) return {items:[],next:null};
  const items=[archiveA,archiveB].map((bytes,index)=>{
   const providerId=plan.subject+' frame '+index;
   const id=digest(providerId),url='https://upload.wikimedia.org/fixture/'+id+'.jpg';
   const evidence={url:'https://commons.wikimedia.org/w/api.php',sha256:digest(bytes),providerId,basis:'archive_item_record'};
   return {id,provider:'commons',providerId,title:providerId,description:providerId,sourceUrl:'https://commons.wikimedia.org/wiki/File:'+id,
    previewUrl:'',fileUrl:url,original:{provider:'commons',url,evidence,basis:'catalogue_original'},evidence};
  });
  return {items,next:2};
 },
 async download(photo,signal) {
  const first=photo.title.endsWith('0');
  if(!first && waits.length===0) {
   await Promise.race([new Promise(resolve=>waits.push(resolve)),delay(10_000,undefined,{signal})]);
  }
  return {bytes:first?archiveA:archiveB,contentType:'image/jpeg',transport:{finalUrl:photo.fileUrl},original:photo.original};
 },
};

const boot=()=>startWorkspace({env,installSignals:false,loadSnapshot:async()=>snapshot,
 createServer:options=>createWorkspaceServer({...options,serverFactory:handler=>createServer(tls,handler),
  photography:new PhotographyService(options.research,{previews:options.previews,galleryAdapters})})});
let app,browser;
try {
 app=await boot();
 if(app.source.inflight) await app.source.inflight;
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:850}}),page=await context.newPage();
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 const get=async endpoint=>{
  const response=await context.request.get(origin+endpoint);
  assert.equal(response.status(),200,endpoint);
  return response.json();
 };
 const story=id=>get('/api/stories/'+id);
 const open=id=>page.goto(origin+'/#/story/'+id+'/build');
 await page.goto(origin);
 assert.equal((await context.request.get(origin+'/api/workspace')).status(),401);
 await page.getByLabel('Studio password').fill(password);
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByRole('heading',{name:'Discover',exact:true}).waitFor();
 await open(existing.concept_id);
 const find=page.getByRole('button',{name:'Find more photos',exact:true});
 await find.click();
 await page.getByRole('button',{name:'Stop search',exact:true}).waitFor();
 await page.locator('.photo-tile').filter({hasText:'Stone garden pavilion architecture frame 0'}).locator('img').waitFor();
 assert.equal((await story(existing.concept_id)).photoRequests[0].state,'running');
 waits.forEach(resolve=>resolve());
 await page.waitForFunction(()=>/2 files saved/.test(document.querySelector('[id^="photo-action-status-"]')?.textContent||''));
 const existingStory=await story(existing.concept_id);
 assert.equal(existingStory.caption,snapshot.records.packages[0].caption_draft);
 assert.deepEqual(existingStory.selectedAssetIds,['asset-1','asset-2']);
 assert.equal(existingStory.photoRequests[0].sources.some(row=>row.code==='SOURCE_HTTP_403'),true);
 const received=existingStory.media.filter(a=>a.localPreview&&a.galleryPhoto?.provider==='commons');
 assert.equal(received.length,2);
 assert.deepEqual(new Set(received.map(a=>a.localPreview.originalSha256)),new Set([digest(archiveA),digest(archiveB)]));
 await page.getByRole('button',{name:/^References/}).click();
 await page.getByRole('link',{name:'Open source',exact:true}).first().waitFor();
 assert.match(await page.locator('.photo-search-strip').textContent(),/Some sources block downloads/);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);

 await page.goto(origin+'/#/discover');
 await page.getByRole('button',{name:'Start a story manually',exact:true}).click();
 await page.getByLabel('Title',{exact:true}).fill('Wooden theatre');
 await page.getByLabel('Subject',{exact:true}).fill('Historic wooden theatre interior');
 await page.getByRole('button',{name:'Create private story',exact:true}).click();
 await page.waitForURL(/\/story\/CON-LOCAL-[a-f0-9-]+\/build$/);
 const id=page.url().match(/\/story\/(CON-LOCAL-[a-f0-9-]+)\/build$/)[1];
 await find.click();
 await page.waitForFunction(()=>/2 files saved/.test(document.querySelector('[id^="photo-action-status-"]')?.textContent||''));
 await page.locator('[data-photo-upload-files]').setInputFiles([
  {name:'first-generated-upload.jpg',mimeType:'image/jpeg',buffer:uploadA},
  {name:'second-generated-upload.jpg',mimeType:'image/jpeg',buffer:uploadB},
 ]);
 await page.getByText('2 of 2 originals saved.',{exact:true}).waitFor();
 const manual=await story(id);
 assert.equal(manual.origin,'studio_manual');
 assert.equal(manual.media.filter(a=>a.galleryPhoto?.provider==='commons'&&a.localPreview).length,2);
 const uploads=manual.media.filter(a=>a.galleryPhoto?.provider==='upload');
 assert.equal(uploads.length,2);
 for (const asset of uploads) {
  assert.equal(asset.localPreview.originalWidth,800);
  assert.equal(asset.rightsStatus,'unreviewed');
  await page.locator('[data-photo-card="'+asset.id+'"] [data-action="toggle-asset"]').click();
 }
 await page.locator('[data-photo-card="'+uploads[1].id+'"] [data-photo-cover]').click();
 await page.waitForFunction(asset=>document.querySelector('[data-photo-card="'+asset+'"] .photo-cover-badge')?.textContent==='Cover',uploads[1].id);
 await page.waitForFunction(async ({id,assetId})=>{
  const r=await fetch('/api/stories/'+id);
  return (await r.json()).localDraft?.selectedAssetIds?.[0]===assetId;
 },{id,assetId:uploads[1].id});
 const endpoint='/api/stories/'+id+'/assets/'+encodeURIComponent(uploads[0].id)+'/original?sha256='+digest(uploadA);
 const response=await context.request.get(origin+endpoint);
 assert.deepEqual(await response.body(),uploadA);
 assert.equal((await context.request.get(origin+endpoint.replace(id,existing.concept_id))).status(),404);
 const anonymous=await browser.newContext({ignoreHTTPSErrors:true});
 assert.equal((await anonymous.request.get(origin+endpoint)).status(),401);
 await anonymous.close();

 await app.close();
 app=await boot();
 await page.reload();
 await page.locator('[data-photo-card="'+uploads[1].id+'"] .photo-cover-badge').waitFor();
 assert.deepEqual((await story(id)).localDraft.selectedAssetIds,[uploads[1].id,uploads[0].id]);
 assert.equal(digest(await (await context.request.get(origin+endpoint)).body()),digest(uploadA));
 await page.goto(origin+'/#/story/'+id+'/refine');
 await page.getByLabel('Local caption draft').fill('A generated caption for isolated preview and Finish Post validation.');
 await page.waitForFunction(async id=>(await (await fetch('/api/stories/'+id)).json()).localDraft?.caption?.includes('isolated preview'),id);
 await page.goto(origin+'/#/story/'+id+'/approve');
 await page.getByRole('button',{name:'Finish Post',exact:true}).click();
 await page.locator('#asset-dialog[open]').getByText(/needs a canonical story record/).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Photo gallery browser checks passed in isolated HTTPS Studio: progressive search, partial recovery, new story, batch upload, private original, cover, restart and Finish Post.');
} finally {
 waits.forEach(resolve=>resolve());
 await browser?.close();
 await app?.close();
 await fs.rm(dir,{recursive:true,force:true});
}
