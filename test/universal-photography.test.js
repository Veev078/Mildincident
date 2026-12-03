import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import sharp from 'sharp';
import {PhotoDiscoveryJobs} from '../src/photography/discovery-jobs.js';
import {candidateMatch, discoveryPlan, itemKeys, photoHash} from '../src/photography/discovery-plan.js';
import {photoAdapters} from '../src/photography/discovery-sources.js';
import {LocalPreviewStore} from '../src/workspace/previews.js';
import {LocalResearchStore} from '../src/workspace/research-store.js';
import {galleryMedia} from '../web/gallery-media.js';

const evidenceUrl='https://images-api.nasa.gov/search?q=fixture';
const evidence={url:evidenceUrl,sha256:'a'.repeat(64),basis:'archive_item_record'};
const record=(provider,providerId,title,extra={})=>({
  id:provider+':'+providerId,provider,providerId,title,description:title,
  sourceUrl:'https://example.org/item/'+providerId,
  previewUrl:'',fileUrl:'',evidence,...extra,
});
const offer=(provider,url)=>({provider,url,basis:'catalogue_original',evidence});
const testJpeg=async color=>sharp({create:{width:640,height:480,channels:3,background:color}}).jpeg().toBuffer();
const story=(extra={})=>({id:'CON-TEST-01',title:'The Cassini Saturn mosaic',subject:"Cassini spacecraft's 2006 In Saturn's Shadow mosaic containing Earth",
  revision:'source-1',selectedAssetIds:[],media:[],research:[{url:'https://photojournal.jpl.nasa.gov/catalog/PIA08329',claim:'Archive record PIA08329'}],...extra});
const input=(s,extra={})=>({idempotencyKey:randomUUID(),sourceRevision:s.revision,workingVersion:s.localDraft?.version||0,...extra});

async function stores(t,options={}) {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'mi-gallery-'));
  let research=new LocalResearchStore(path.join(directory,'research.sqlite'));
  let previews=new LocalPreviewStore(path.join(directory,'previews'),options);
  let gallery;
  t.after(async()=>{await gallery?.stop();research.close();previews.close();await fs.rm(directory,{recursive:true,force:true});});
  return {
    get previews(){return previews;},get research(){return research;},directory,
    start:adapters=>{gallery=new PhotoDiscoveryJobs(research.db,{previews,adapters});gallery.start();return gallery;},
    reopen:async adapters=>{
      await gallery?.stop();
      research.close();previews.close();
      research=new LocalResearchStore(path.join(directory,'research.sqlite'));
      previews=new LocalPreviewStore(path.join(directory,'previews'),options);
      gallery=new PhotoDiscoveryJobs(research.db,{previews,adapters});gallery.start();
      return gallery;
    },
  };
}

async function waitFor(gallery,id,condition,storyId='CON-TEST-01') {
  const deadline=Date.now()+7000;
  do {
    const job=gallery.find(storyId,id);
    if (condition(job)) return job;
    await delay(15);
  } while (Date.now()<deadline);
  assert.fail(JSON.stringify(gallery.receipt(gallery.find(storyId,id))));
}

test('story context ranks the exact archive item and preserves a different year and same-ID variant',()=>{
  const plan=discoveryPlan(story(),{});
  assert.deepEqual(plan.archiveIds,['PIA08329']);
  assert.ok(plan.queries.some(query=>query.includes('2006')));
  const original=record('nasa','PIA08329',"Cassini's 2006 In Saturn's Shadow mosaic containing Earth",
    {date:'2006-10-11',dateBasis:'archive_record_date'});
  const other=record('nasa','PIA17172','Cassini Saturn mosaic The Day the Earth Smiled',
    {date:'2013-11-12',dateBasis:'archive_record_date'});
  assert.equal(candidateMatch(original,plan).direct,true);
  assert.equal(candidateMatch(other,plan).yearConflict,true);
  assert.equal(candidateMatch(other,plan).direct,false);
  assert.ok(itemKeys(original).includes('nasa:PIA08329'));
  assert.ok(!itemKeys({...other,providerId:'PIA17172:annotations'}).includes('nasa:PIA17172'));
  const saved=story({media:[{id:'saved',title:'Archive frame',sourceUrl:'https://example.org/photographer',creator:'Sample Test',
    localPreview:{originalName:'wooden-bridge-study.tif'}}]});
  const withReference=discoveryPlan(saved,{assetId:'saved',direction:'custom',custom:'outtakes'});
  assert.equal(withReference.contextBasis,'story_and_saved_image_metadata');
  assert.equal(withReference.recorded[0].url,'https://example.org/photographer');
  assert.ok(withReference.queries[0].includes('outtakes'));
  assert.throws(()=>discoveryPlan(saved,{assetId:'foreign'}),{code:'INVALID_PHOTO_TARGET'});
});

test('NASA image library follows only bound originals and preserves independent Photojournal record dates',async()=>{
  const pia='PIA08329', asset='https://images-assets.nasa.gov/image/'+pia+'/'+pia+'~orig.jpg';
  const photocall=[];
  const fixture=await testJpeg('#ede8cc');
  const adapters=photoAdapters({
    fetchImpl:async target=>{
      const url=new URL(target);
      if(url.pathname==='/search')return Response.json({collection:{items:[{data:[{nasa_id:pia,title:'In Saturn’s Shadow',description:'Cassini Saturn 2006',media_type:'image'}],
        links:[{rel:'preview',render:'image',href:'https://images-assets.nasa.gov/thumb.jpg'}]}],links:[]}});
      if(url.pathname==='/asset/'+pia)return Response.json({collection:{items:[
        {href:'https://images-assets.nasa.gov/image/thumb.jpg'},
        {href:'https://elsewhere.example/image/fake~orig.jpg'},{href:asset}]}});
      if(url.hostname==='photojournal.jpl.nasa.gov') return new Response('',{status:301,headers:{Location:'https://science.nasa.gov/photojournal/the-day-the-earth-smiled/'}});
      assert.equal(url.hostname,'science.nasa.gov');
      return new Response('<main><h1>The Day the Earth Smiled</h1><p>November 12, 2013</p><dl><dt>Credit</dt><dd>NASA/JPL/SSI</dd><dt>PIA Number</dt><dd>PIA17172</dd></dl><p>Photograph of Saturn taken by Cassini, 19 July 2013.</p><h2>Downloads</h2><a href="https://assets.science.nasa.gov/pia17172.jpg">JPEG</a></main>',{headers:{'content-type':'text/html'}});
    },
    readPage:async (url,options)=>{
      photocall.push([url,options.maxRedirects]);
      return {bytes:fixture,contentType:'image/jpeg',transport:{finalUrl:url}};
    },
  });
  const plan=discoveryPlan(story(),{}),signal=new AbortController().signal;
  const library=await adapters.search({provider:'nasa',query:'Cassini Saturn',page:1},plan,signal);
  assert.equal(library.items[0].original,null);
  const image=await adapters.download(library.items[0],signal);
  assert.equal(image.original.basis,'catalogue_original');
  assert.deepEqual(photocall,[[asset,0]]);
  const jpl=await adapters.search({provider:'jpl',recordId:'PIA17172',page:1},plan,signal);
  assert.equal(jpl.items[0].providerId,'PIA17172');
  assert.equal(jpl.items[0].date,'2013-11-12');
  assert.equal(jpl.items[0].original.url,'https://assets.science.nasa.gov/pia17172.jpg');
  assert.equal(candidateMatch(jpl.items[0],plan).yearConflict,true);
  await assert.rejects(adapters.download({...library.items[0],original:offer('nasa','https://private.example/image.jpg')},signal),
    {code:'SOURCE_NOT_BOUND'});
  assert.equal(photocall.length,1);
});

test('publisher paths retain a captioned reference and withhold social covers and responsive derivatives from download',async()=>{
  const source='https://example.org/archives/test-video';
  const html=`<html><head><meta property="og:image" content="https://example.org/files/hero.jpg"></head><body>
  <figure><img src="/files/video-preview.jpg" width="1100" height="450"><figcaption>Performer's original Test Video</figcaption></figure>
  <figure><a download href="/files/frame-1.jpg"><img src="/files/thumb-1.jpg" width="1000" height="600"></a><figcaption>Test Video, live studio frame.</figcaption></figure>
  </body></html>`;
  const adapters=photoAdapters({readPage:async url=>({bytes:Buffer.from(html),contentType:'text/html',transport:{finalUrl:url}})});
  const result=await adapters.search({provider:'publisher',url:source,page:1},discoveryPlan(story({subject:'Performer Test Video'}),{}),new AbortController().signal);
  assert.equal(result.items.length,2);
  assert.equal(result.items.find(item=>item.previewUrl.endsWith('video-preview.jpg')).original,null);
  assert.equal(result.items.find(item=>item.original).original.url,'https://example.org/files/frame-1.jpg');
  assert.equal(result.items.find(item=>item.original).original.evidence.sha256,photoHash(Buffer.from(html)));
});

test('partial results, source failure, deduplication, and exact originals survive reopen and pagination',async t=>{
  const state=await stores(t),bytes=await testJpeg('#1d4f98'),calls=[],pictures=[];
  const cas=story({research:[{url:'https://example.org/restricted',claim:'Recorded story source'},{url:'https://photojournal.jpl.nasa.gov/catalog/PIA08329'}]});
  const fixture=record('nasa','PIA08329',"Cassini spacecraft Saturn 2006 In Saturn's Shadow mosaic containing Earth",{
    date:'2006-10-11',dateBasis:'archive_record_date',fileUrl:'https://images-assets.nasa.gov/test/full.jpg',
    original:offer('nasa','https://images-assets.nasa.gov/test/full.jpg'),
  });
  const gallery=state.start({
    async search(task) {
      calls.push([task.provider,task.page,task.query]);
      if(task.provider==='publisher')throw Error('SOURCE_HTTP_403');
      if(task.provider==='jpl')return {items:[fixture],next:null};
      if(task.provider==='nasa')return {items:[fixture],next:task.page===1?2:null};
      return {items:[],next:null};
    },
    async download(photo) {pictures.push(photo.id);return {bytes,contentType:'image/jpeg',original:photo.original,transport:{finalUrl:photo.fileUrl}};},
  });
  const request=input(cas),first=gallery.open(cas,request);
  assert.equal(gallery.open(cas,input(cas)).id,first.id);
  assert.equal(gallery.open(cas,request).id,first.id);
  assert.throws(()=>gallery.open(story({id:'CON-OTHER'}),request),{code:'EDIT_CONFLICT'});
  const job=await waitFor(gallery,first.id,job=>job.state==='complete');
  const receipt=gallery.receipt(job);
  assert.ok(receipt.sources.some(source=>source.code==='SOURCE_HTTP_403' && source.attempts===1));
  assert.deepEqual(pictures,[fixture.id]);
  assert.equal(receipt.decodedImageCount,1);
  assert.ok(receipt.hasMore);
  assert.equal(receipt.paidCalls,0);
  const galleryItems=gallery.mergeMedia(cas);
  assert.equal(galleryItems.filter(asset=>asset.galleryPhoto.providerId===fixture.providerId).length,1);
  assert.equal(galleryItems.filter(asset=>asset.galleryPhoto.recordOnly).length,2);
  const photo=galleryItems.find(asset=>!asset.galleryPhoto.recordOnly);
  const {bytes:original,preview}=await state.previews.readOriginal(cas.id,photo.id);
  assert.deepEqual(original,bytes);
  assert.equal(preview.originalSha256,photoHash(bytes));
  assert.deepEqual([preview.originalWidth,preview.originalHeight],[640,480]);
  assert.equal(preview.sourceInspection.requestId,job.id);
  assert.equal(preview.sourceInspection.rightsGranted,false);
  const next=gallery.open(cas,input(cas,{parentId:job.id}));
  const second=await waitFor(gallery,next.id,job=>job.state==='complete');
  assert.ok(calls.some(([provider,page])=>provider==='nasa'&&page===2));
  assert.equal(gallery.receipt(second).decodedImageCount,0);
  const reopened=await state.reopen({search:()=>assert.fail('Completed jobs must not run again')});
  assert.equal(reopened.receipt(reopened.find(cas.id,job.id)).decodedImageCount,1);
  const media=reopened.mergeMedia(cas).map(asset=>({...asset,localPreview:state.previews.get(cas.id,asset.id)}));
  assert.equal(galleryMedia({...cas,media}).saved.length,1);
  assert.equal(reopened.mergeMedia(story({id:'CON-DIFFERENT'})).length,0);
});

test('cancelled work resumes across restart and preserves completed provider steps',async t=>{
  const state=await stores(t);
  let blocked=0,commons=0,signalForSource;
  const item=record('commons','architecture','Modern stone plaza architecture');
  const adapters={
    async search(task,plan,signal) {
      if(task.provider==='commons') {commons++;return {items:[item],next:null};}
      if(task.provider==='publisher') {
        blocked++;signalForSource=signal;
        await delay(3000,undefined,{signal});
      }
      return {items:[],next:null};
    },
  };
  const s=story({title:'Modern stone plaza',subject:'Modern stone plaza architecture',research:[{url:'https://example.org/plaza'}]});
  const first=state.start(adapters),request=first.open(s,input(s));
  await waitFor(first,request.id,job=>job.data.tasks.some(task=>task.provider==='commons'&&task.state==='complete'));
  assert.equal(first.action(s.id,request.id,'cancel').state,'cancelling');
  await waitFor(first,request.id,job=>job.state==='cancelled');
  assert.equal(signalForSource.aborted,true);
  const second=await state.reopen({...adapters,search:async(task,plan,signal)=>{
    if(task.provider==='publisher') {blocked++;return {items:[],next:null};}
    return adapters.search(task,plan,signal);
  }});
  const completedCommons=second.find(s.id,request.id).data.tasks.filter(task=>task.provider==='commons'&&task.state==='complete').length;
  second.action(s.id,request.id,'resume');
  await waitFor(second,request.id,job=>job.state==='complete');
  assert.equal(blocked,2);
  assert.equal(commons,second.find(s.id,request.id).data.tasks.filter(task=>task.provider==='commons').length);
  assert.ok(completedCommons>0);
  assert.ok(second.mergeMedia(s).some(asset=>asset.galleryPhoto.providerId==='architecture'));
});

test('private blob quota counts unique bytes and does not remove or expose existing files',async t=>{
  const bytes=await testJpeg('#aabbcc'),state=await stores(t,{maxLibraryBytes:bytes.length*2+128,minFreeBytes:0});
  const save=(storyId,assetId,pixels)=>state.previews.save({storyId,assetId,bytes:pixels,contentType:'image/jpeg',
    originalName:'fixture.jpg',declaration:'private_review_only'});
  const first=await save('CON-ONE','one',bytes);
  const second=await save('CON-TWO','two',bytes);
  assert.equal(first.originalSha256,second.originalSha256);
  assert.equal((await fs.readdir(path.join(state.directory,'previews','blobs'))).length,2);
  await assert.rejects(save('CON-ONE','three',await testJpeg('#aaff00')),{code:'PHOTO_STORAGE_LIMIT'});
  await assert.rejects(state.previews.readOriginal('CON-TWO','one'),{code:'PREVIEW_NOT_FOUND'});
  assert.deepEqual((await state.previews.readOriginal('CON-ONE','one')).bytes,bytes);
});

test('a transient provider retries once while a rate-limited provider pauses across stories',async t=>{
  const state=await stores(t);
  const calls={aic:0,commons:0};
  const candidates=record('loc','stone-archive','Modern stone plaza architecture');
  const adapters={
    async search(task) {
      if (task.provider==='commons') {
        calls.commons++;
        throw Object.assign(Error('ARCHIVE_HTTP_429'),{retryAfter:'120'});
      }
      if (task.provider==='aic' && ++calls.aic===1) throw Error('ARCHIVE_HTTP_503');
      return {items:task.provider==='loc'?[candidates]:[],next:null};
    },
    async download(){throw Error('SOURCE_ORIGINAL_UNAVAILABLE');},
  };
  const gallery=state.start(adapters);
  const first=story({title:'Modern stone plaza',subject:'Modern stone plaza architecture',research:[]});
  const id=gallery.open(first,input(first)).id;
  const done=await waitFor(gallery,id,job=>job.state==='complete');
  const receipt=gallery.receipt(done);
  assert.equal(receipt.sources.find(row=>row.provider==='aic').attempts,2);
  assert.equal(receipt.sources.find(row=>row.provider==='aic').state,'complete');
  assert.equal(receipt.sources.find(row=>row.provider==='commons').code,'ARCHIVE_HTTP_429');
  assert.ok(receipt.sources.find(row=>row.provider==='commons').retryAt>Date.now());
  assert.equal(calls.commons,1);
  assert.throws(()=>gallery.action(first.id,id,'resume'),{code:'PHOTO_PROVIDER_COOLDOWN'});
  const second={...first,id:'CON-TEST-02'};
  const other=gallery.open(second,input(second));
  const otherDone=await waitFor(gallery,other.id,job=>job.state==='complete',second.id);
  assert.equal(gallery.receipt(otherDone).sources.find(row=>row.provider==='commons').code,'SOURCE_COOLDOWN');
  assert.equal(calls.commons,1);
  assert.equal(gallery.mergeMedia(first)[0].galleryPhoto.state,'original_unavailable');
  assert.equal(gallery.mergeMedia(second).length,1);
});
