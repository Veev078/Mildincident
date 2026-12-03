import {setTimeout as delay} from 'node:timers/promises';
import {requireThat} from '../errors.js';
import {safePhotoReference} from '../n8n/photo-url-guard.js';
import {candidateMatch, discoveryPlan, itemKeys, photoHash} from './discovery-plan.js';
import {photoAdapters, PHOTO_PROVIDERS, photojournalPage, recordedArchiveItem} from './discovery-sources.js';
import {sourcePageKey} from './project-identity.js';

const ACTIVE = ['queued','running','cancelling'];
const MAX_TASKS = 28;
const MAX_DOWNLOADS = 8;
const MAX_STORY_ITEMS = 600;
const MAX_NEW_ITEMS = 70;
const DAY = 86400_000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const now = () => new Date().toISOString();
const encode = JSON.stringify;
const decode = JSON.parse;
const asErrorCode = error => /^[A-Z][A-Z_0-9]{3,75}$/.test(error?.code || error?.message || '') ? error.code || error.message : 'PHOTO_DISCOVERY_FAILED';
const transient = code => /^SOURCE_(?:TIMEOUT|CONNECTION_FAILED|DNS_UNAVAILABLE)$|^(?:SOURCE|ARCHIVE)_HTTP_(?:408|500|502|503|504)$/.test(code);
const throttled = code => /^(?:SOURCE|ARCHIVE)_HTTP_429$/.test(code);
const retryable = code => transient(code) || throttled(code) || code === 'SOURCE_COOLDOWN' ||
  ['PHOTO_STORAGE_LIMIT','PHOTO_STORAGE_LOW','PHOTO_DISCOVERY_FAILED','SOURCE_PINNED_TRANSPORT_UNAVAILABLE'].includes(code);
const task = (provider, data) => ({provider, page:1, state:'pending', attempts:0, ...data});
const taskKey = task => encode([task.provider, task.url || task.recordId || task.query, task.cursor ?? task.page]);

function initialTasks(plan) {
  const linked = plan.recorded.filter(record=>photojournalPage(record.url)).slice(0,4).map(record=>task('jpl',{url:record.url}));
  const archiveItems=plan.recorded.flatMap(record=>{
    const item=recordedArchiveItem(record.url);
    return item?[task(item.provider,{recordId:item.recordId})]:[];
  }).slice(0,4);
  const tasks = [...linked,...archiveItems,
    ...plan.recorded.filter(record=>record.readable && !photojournalPage(record.url) && !recordedArchiveItem(record.url)).slice(0,4)
      .map(record=>task('publisher',{url:record.url}))];
  const providers = ['commons','loc','aic','openverse'];
  if (plan.archiveIds.length || /\b(?:nasa|jpl|cassini|saturn|spacecraft|astronaut|apollo|voyager|mars|moon|planet|telescope|nebula|space station)\b/i.test(plan.subject+' '+plan.queries.join(' ')) ||
      plan.recorded.some(({url})=>/(?:^|\.)(?:nasa\.gov|jpl\.nasa\.gov)$/i.test(new URL(url).hostname))) {
    providers.unshift('nasa');
    for (const recordId of plan.archiveIds) tasks.push(task('nasa',{recordId}),task('jpl',{recordId}));
  }
  for (const provider of providers) {
    const queries = ['nasa','commons','openverse'].includes(provider) ? plan.queries.slice(0,2) : plan.queries.slice(0,1);
    for (const query of queries) tasks.push(task(provider,{query}));
  }
  return [...new Map(tasks.map(t=>[taskKey(t),t])).values()].slice(0,MAX_TASKS);
}

function nextTasks(previous, plan) {
  const seen = new Set(previous.data.seenTasks);
  const tasks = [];
  for (const past of previous.data.tasks) {
    if (past.next === null || past.next === undefined || past.page >= 12) continue;
    if (past.provider === 'publisher') tasks.push(task('publisher',{url:past.url,cursor:past.next,page:past.page+1,captureSha256:past.captureSha256}));
    else tasks.push(task(past.provider,{query:past.query,page:past.page+1,...(typeof past.next==='object'?{cursor:past.next}:{})}));
  }
  for (const provider of new Set(previous.data.tasks.map(t=>t.provider))) {
    if (provider==='publisher'||provider==='jpl') continue;
    for (const query of plan.queries) tasks.push(task(provider,{query}));
  }
  for (const record of plan.recorded) {
    const item=recordedArchiveItem(record.url);
    if (item) tasks.unshift(task(item.provider,{recordId:item.recordId}));
    else if (record.readable || photojournalPage(record.url)) tasks.unshift(task(photojournalPage(record.url)?'jpl':'publisher',{url:record.url}));
  }
  const unique = new Map(tasks.map(next=>[taskKey(next),next]));
  return [...unique].filter(([key])=>!seen.has(key)).map(([,t])=>t).slice(0,MAX_TASKS);
}

function photoStatus(code) {
  if (/_(?:401|403|451)$/.test(code)) return 'source_blocked';
  if (code === 'SOURCE_ORIGINAL_UNAVAILABLE' || /_404$/.test(code)) return 'original_unavailable';
  if (/^INVALID_PREVIEW_|^SOURCE_(?:IMAGE_)?TOO_LARGE$/.test(code)) return 'file_unusable';
  if (code === 'PHOTO_STORAGE_LIMIT' || code === 'PHOTO_STORAGE_LOW') return 'storage_limit';
  return 'unavailable';
}

function retryAt(error) {
  const value = error?.retryAfter;
  if (!value) return 0;
  const parsed = /^\d+$/.test(value) ? Date.now()+Number(value)*1000 : Date.parse(value);
  return Number.isFinite(parsed) ? Math.min(Date.now()+DAY,parsed) : 0;
}

async function parallel(items, width, work, signal) {
  let offset = 0;
  const results = await Promise.allSettled(Array.from({length:Math.min(width,items.length)},async ()=>{
    while (!signal.aborted && offset < items.length) await work(items[offset++]);
  }));
  const failure = results.find(result=>result.status==='rejected');
  if (failure) throw failure.reason;
}

function sourceOrder(entries) {
  const priorities=new Map();
  return entries.map(entry=>{
    const key=entry.provider==='publisher'?new URL(entry.url).hostname:entry.provider;
    const turn=priorities.get(key)||0;
    priorities.set(key,turn+1);
    return {entry,turn};
  }).sort((a,b)=>a.turn-b.turn).map(result=>result.entry);
}

export class PhotoDiscoveryJobs {
  constructor(db, {previews, adapters=photoAdapters()}={}) {
    this.db=db;
    this.previews=previews;
    this.adapters=adapters;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS studio_photo_jobs(
        id TEXT PRIMARY KEY,story_id TEXT NOT NULL,context_key TEXT NOT NULL,state TEXT NOT NULL,
        data_json TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS studio_photo_jobs_story ON studio_photo_jobs(story_id,updated_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS studio_photo_one_active ON studio_photo_jobs(story_id)
        WHERE state IN ('queued','running','cancelling');
      CREATE TABLE IF NOT EXISTS studio_photo_requests(id TEXT PRIMARY KEY,job_id TEXT NOT NULL,binding TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS studio_photo_items(
        story_id TEXT NOT NULL,asset_id TEXT NOT NULL,data_json TEXT NOT NULL,
        PRIMARY KEY(story_id,asset_id));
      CREATE TABLE IF NOT EXISTS studio_photo_cache(
        id TEXT PRIMARY KEY,data_json TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS studio_photo_circuits(
        id TEXT PRIMARY KEY,failures INTEGER NOT NULL,updated INTEGER NOT NULL,opens_until INTEGER NOT NULL);`);
    this.lanes=new Map();
    this.inflight=null;
    this.stopping=false;
  }

  start() {
    // Studio has one process on the mounted disk. On boot, an interrupted
    // GET/decode can resume from its last durable task or file checkpoint.
    this.db.prepare("UPDATE studio_photo_jobs SET state='queued' WHERE state='running'").run();
    this.db.prepare("UPDATE studio_photo_jobs SET state='cancelled' WHERE state='cancelling'").run();
    this.db.prepare('DELETE FROM studio_photo_cache WHERE expires < ?').run(Date.now());
    this.db.prepare('DELETE FROM studio_photo_circuits WHERE updated < ? AND opens_until < ?').run(Date.now()-DAY,Date.now());
    this.wake();
  }

  async stop() {
    this.stopping=true;
    this.inflight?.controller.abort('restart');
    await this.inflight?.promise;
  }

  row(row) {
    return row && {id:row.id,storyId:row.story_id,contextKey:row.context_key,state:row.state,
      createdAt:row.created_at,updatedAt:row.updated_at,data:decode(row.data_json)};
  }

  find(storyId,id) {
    return this.row(this.db.prepare('SELECT * FROM studio_photo_jobs WHERE story_id=? AND id=?').get(storyId,id));
  }

  active(storyId) {
    return this.row(this.db.prepare("SELECT * FROM studio_photo_jobs WHERE story_id=? AND state IN ('queued','running','cancelling')").get(storyId));
  }

  requests(storyId) {
    return this.db.prepare('SELECT * FROM studio_photo_jobs WHERE story_id=? ORDER BY rowid DESC LIMIT 12')
      .all(storyId).map(row=>this.receipt(this.row(row)));
  }

  open(story,input) {
    requireThat(input && Object.keys(input).every(key=>['idempotencyKey','sourceRevision','workingVersion','direction','custom','assetId','parentId'].includes(key)) &&
      UUID.test(input.idempotencyKey || '') && input.sourceRevision===story.revision && input.workingVersion===(story.localDraft?.version||0) &&
      (input.parentId===undefined || UUID.test(input.parentId)), 'INVALID_PHOTO_TARGET','Use the current story and a valid photograph search.');
    const {idempotencyKey:id,direction='best',custom='',assetId=null,parentId=null}=input;
    const binding=photoHash(encode([story.id,input.sourceRevision,input.workingVersion,direction,custom,assetId,parentId]));
    const previous=this.db.prepare('SELECT * FROM studio_photo_requests WHERE id=?').get(id);
    if (previous) {
      requireThat(previous.binding===binding,'EDIT_CONFLICT','That search already belongs to a different story or direction.');
      return this.receipt(this.find(story.id,previous.job_id));
    }
    const plan=discoveryPlan(story,{direction,custom,assetId});
    const contextKey=photoHash(encode([story.revision,plan.direction,plan.queries,assetId]));
    this.db.exec('BEGIN IMMEDIATE');
    let current;
    try {
      const existingAlias=this.db.prepare('SELECT * FROM studio_photo_requests WHERE id=?').get(id);
      if (existingAlias) {
        requireThat(existingAlias.binding===binding,'EDIT_CONFLICT','That search already belongs to a different story or direction.');
        current=this.find(story.id,existingAlias.job_id);
      } else {
        const active=this.active(story.id);
        if (active) {
          requireThat(contextKey===active.contextKey && parentId===active.data.parentId,'EDIT_CONFLICT','Finish or cancel the current photograph search before starting a different one.');
          current=active;
        } else {
          current=this.row(this.db.prepare(`SELECT * FROM studio_photo_jobs WHERE story_id=? AND context_key=?
            AND json_extract(data_json,'$.parentId') IS ? ORDER BY rowid DESC LIMIT 1`).get(story.id,contextKey,parentId));
        }
        if (!current) {
          const parent=parentId?this.find(story.id,parentId):null;
          requireThat(!parentId || parent?.state==='complete' && parent.contextKey===contextKey,'INVALID_PHOTO_QUERY','Continue a completed search on this story using its original direction.');
          const tasks=parent?nextTasks(parent,plan):initialTasks(plan);
          requireThat(tasks.length||parent&&this.downloadCandidates(parent).length,
            'PHOTO_SEARCH_EXHAUSTED','These sources have no more pages or pending files. Try another search direction.');
          const queue=this.db.prepare("SELECT COUNT(*) AS total FROM studio_photo_jobs WHERE state='queued'").get().total;
          requireThat(queue<24,'PHOTO_QUEUE_FULL','Studio has several photo searches queued. Try again as they finish.');
          const data={plan,assetId,parentId,tasks,seenTasks:parent?.data.seenTasks || [],itemIds:[],downloads:[],
            sourceRevision:story.revision,workingVersion:input.workingVersion,page:(parent?.data.page||0)+1,duplicates:0};
          const stamp=now();
          this.db.prepare('INSERT INTO studio_photo_jobs VALUES(?,?,?,?,?,?,?)').run(id,story.id,contextKey,'queued',encode(data),stamp,stamp);
          current=this.find(story.id,id);
        }
        this.db.prepare('INSERT INTO studio_photo_requests VALUES(?,?,?)').run(id,current.id,binding);
      }
      this.db.exec('COMMIT');
    } catch(error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.wake();
    return this.receipt(current);
  }

  action(storyId,id,action) {
    const job=this.find(storyId,id);
    requireThat(job,'PHOTO_REQUEST_NOT_FOUND','Open a photo search from this story.');
    if (action==='cancel') {
      if (job.state==='queued') this.save(job,'cancelled');
      else if (job.state==='running') {
        this.save(job,'cancelling');
        if (this.inflight?.id===id) this.inflight.controller.abort('cancel');
      }
      return this.receipt(this.find(storyId,id));
    }
    requireThat(action==='resume','INVALID_PHOTO_QUERY','Choose a supported photo search action.');
    if (ACTIVE.includes(job.state)) return this.receipt(job);
    const failures=[...job.data.tasks,...job.data.downloads].filter(t=>t.state==='failed' && retryable(t.code));
    requireThat(job.state==='cancelled' || job.state==='failed' || failures.length>0,
      'PHOTO_SEARCH_EXHAUSTED','This search has no interrupted or retryable steps.');
    requireThat(!this.active(storyId),'EDIT_CONFLICT','A photograph search is already in progress for this story.');
    for (const t of failures) {
      if (t.retryAt > Date.now()) continue;
      t.state='pending';
      t.retryRounds=(t.retryRounds||0)+1;
    }
    const pending=[...job.data.tasks,...job.data.downloads].some(t=>['pending','running'].includes(t.state));
    requireThat(pending || !failures.length,'PHOTO_PROVIDER_COOLDOWN','The provider requested a pause. Try again after the time shown.');
    delete job.data.errorCode;
    this.save(job,'queued');
    this.wake();
    return this.receipt(this.find(storyId,id));
  }

  receipt(job) {
    const {tasks,downloads,itemIds,plan,page,sourceRevision,workingVersion,errorCode,duplicates,sourceReferences=0}=job.data;
    const saved=downloads.filter(t=>t.state==='complete');
    const sources=tasks.map(t=>({provider:t.provider,label:PHOTO_PROVIDERS[t.provider],url:t.captured?.url||t.url||null,
      query:t.query||t.recordId||null,page:t.page,state:t.state,count:t.count||0,code:t.code||null,attempts:t.attempts,
      cacheHit:t.cacheHit===true,retryAt:t.retryAt||null,capture:t.captured||null}));
    const finished=tasks.filter(t=>['complete','failed'].includes(t.state)).length;
    const failed=sources.filter(t=>t.state==='failed').length;
    const pending=downloads.filter(t=>['pending','running'].includes(t.state)).length;
    const canRetry=[...tasks,...downloads].some(t=>t.state==='failed' && retryable(t.code));
    const fileErrors=downloads.filter(t=>t.state==='failed');
    const count=itemIds.length;
    let message;
    if (job.state==='queued') message='Photo search is queued.';
    else if (job.state==='cancelling') message='Stopping the search and keeping results already received.';
    else if (job.state==='cancelled') message='Search stopped. You can resume from the saved results.';
    else if (job.state==='failed') message='The search stopped before all steps finished. Resume to continue.';
    else if (job.state==='running') message=`Checked ${finished} of ${tasks.length} searches · ${count} results · ${saved.length} files saved.`;
    else message=`${count-sourceReferences} new image ${count-sourceReferences===1?'match':'matches'} · ${saved.length} ${saved.length===1?'file':'files'} saved`+
      (sourceReferences?` · ${sourceReferences} recorded ${sourceReferences===1?'source':'sources'} available`:'')+
      (failed?` · ${failed} ${failed===1?'search':'searches'} unavailable`:'')+
      (fileErrors.length?` · ${fileErrors.length} ${fileErrors.length===1?'file':'files'} unavailable`:'')+'.';
    return {id:job.id,kind:'gallery',state:job.state,source:'multiple',query:plan.queries.join(' / '),direction:plan.direction,
      custom:plan.custom,assetId:job.data.assetId||null,
      createdAt:job.createdAt,updatedAt:job.updatedAt,sourceRevision,workingVersion,page,photoCount:count,newPhotoCount:count,
      decodedImageCount:saved.length,hasMore:job.state==='complete' && (job.data.hasAdditionalFiles || nextTasks(job,plan).length>0),duplicateCount:duplicates,
      canResume:job.state==='cancelled'||job.state==='failed'||canRetry,
      sources,pendingDownloads:pending,failedDownloads:fileErrors.length,errorCode:errorCode||null,message,
      paidCalls:0,rightsGranted:false};
  }

  save(job,state) {
    if (state) {
      job.state=state;
      this.db.prepare('UPDATE studio_photo_jobs SET state=?,data_json=?,updated_at=? WHERE id=?')
        .run(state,encode(job.data),now(),job.id);
    } else {
      this.db.prepare('UPDATE studio_photo_jobs SET data_json=?,updated_at=? WHERE id=?').run(encode(job.data),now(),job.id);
    }
  }

  wake() {
    if (this.stopping || this.inflight) return;
    const job=this.row(this.db.prepare("SELECT * FROM studio_photo_jobs WHERE state='queued' ORDER BY updated_at,rowid LIMIT 1").get());
    if (!job || !this.db.prepare("UPDATE studio_photo_jobs SET state='running',updated_at=? WHERE id=? AND state='queued'").run(now(),job.id).changes) return;
    const controller=new AbortController();
    const handle={id:job.id,controller,promise:null};
    this.inflight=handle;
    job.state='running';
    handle.promise=Promise.resolve().then(()=>this.run(job,controller.signal)).catch(error=>{
      job.data.errorCode=asErrorCode(error);
      try { this.save(job,'failed'); }
      catch { console.error('Studio could not record the photo search failure: '+job.data.errorCode); }
    }).finally(()=>{
      this.inflight=null;
      this.wake();
    });
  }

  async withProvider(key, action,signal) {
    const prior=this.lanes.get(key) || Promise.resolve();
    const operation=prior.then(async ()=>{
      signal.throwIfAborted();
      const record=this.db.prepare('SELECT * FROM studio_photo_circuits WHERE id=?').get(key);
      if (record?.opens_until>Date.now()) throw Object.assign(Error('SOURCE_COOLDOWN'),{retryAt:record.opens_until});
      for (let attempt=0;;attempt++) {
        signal.throwIfAborted();
        try {
          const result=await action();
          this.db.prepare('DELETE FROM studio_photo_circuits WHERE id=?').run(key);
          return result;
        } catch(error) {
          signal.throwIfAborted();
          const code=asErrorCode(error), wait=retryAt(error);
          if (attempt===0 && transient(code) && wait<=Date.now()) {
            await delay(350,undefined,{signal});
            continue;
          }
          if (transient(code) || throttled(code)) {
            const stamp=Date.now(),failures=record && stamp-record.updated<120_000?record.failures+1:1;
            const opensUntil=Math.max(wait, throttled(code)?stamp+60_000:failures>=2?stamp+45_000:0);
            this.db.prepare('INSERT OR REPLACE INTO studio_photo_circuits VALUES(?,?,?,?)').run(key,failures,stamp,opensUntil);
            if (opensUntil) error.retryAt=opensUntil;
          }
          throw error;
        }
      }
    });
    const settled=operation.catch(()=>{});
    this.lanes.set(key,settled);
    try { return await operation; }
    finally { if (this.lanes.get(key)===settled) this.lanes.delete(key); }
  }

  async search(job,entry,signal) {
    const scope=entry.provider==='publisher'?new URL(entry.url).hostname:entry.provider;
    const key=photoHash(encode([1,taskKey(entry),entry.captureSha256||null,entry.provider==='publisher'?[job.data.plan.subject,job.data.plan.identity]:null]));
    entry.state='running';
    if (!job.data.seenTasks.includes(taskKey(entry))) job.data.seenTasks.push(taskKey(entry));
    this.save(job);
    try {
      const cached=this.db.prepare('SELECT data_json FROM studio_photo_cache WHERE id=? AND expires>?').get(key,Date.now());
      const result=cached?decode(cached.data_json):await this.withProvider('search:'+scope,()=>{
        entry.attempts++;
        this.save(job);
        return this.adapters.search(entry,job.data.plan,signal);
      },signal);
      signal.throwIfAborted();
      if (!cached) {
        this.db.prepare('INSERT OR REPLACE INTO studio_photo_cache VALUES(?,?,?)').run(key,encode(result),Date.now()+DAY);
        this.db.prepare('DELETE FROM studio_photo_cache WHERE id IN (SELECT id FROM studio_photo_cache ORDER BY expires DESC LIMIT -1 OFFSET 220)').run();
      }
      entry.cacheHit=Boolean(cached);
      if (entry.captureSha256 && result.captured?.sha256!==entry.captureSha256) {
        throw Error('SOURCE_PAGE_CHANGED');
      }
      const accepted=this.retain(job,result.items,entry);
      for (const lead of result.trails || []) {
        if (job.data.tasks.length >= MAX_TASKS || job.data.tasks.filter(t=>t.provider==='publisher').length>=7) break;
        if (!safePhotoReference(lead.url) || job.data.tasks.some(t=>t.url && sourcePageKey(t.url)===sourcePageKey(lead.url))) continue;
        job.data.tasks.push(task('publisher',{url:lead.url}));
      }
      Object.assign(entry,{state:'complete',count:accepted,observed:result.items.length,next:result.next??null,captured:result.captured||null,code:null,retryAt:null});
    } catch(error) {
      if (signal.aborted) entry.state='pending';
      else Object.assign(entry,{state:'failed',code:asErrorCode(error),retryAt:error.retryAt||null});
    }
    this.save(job);
  }

  retain(job,candidates,entry) {
    const byId=new Map(this.items(job.storyId).map(item=>[item.assetId,item]));
    const byKey=new Map();
    for (const item of byId.values()) for (const key of itemKeys(item.photo)) byKey.set(key,item);
    const plan=job.data.plan;
    const ranked=candidates.map(photo=>({photo,match:candidateMatch(photo,plan)}))
      .filter(({photo,match})=>photo.sourceUrl && !match.graphic && (match.score>=5 || plan.requestedArchiveIds?.includes(photo.providerId) || entry.provider==='publisher'))
      .sort((a,b)=>b.match.score-a.match.score);
    let accepted=0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const {photo,match} of ranked) {
        const keys=itemKeys(photo);
        const native=photo.previewUrl || photo.fileUrl ? plan.references.find(ref=>sourcePageKey(ref.sourceUrl)===sourcePageKey(photo.sourceUrl) &&
          [ref.fileUrl,ref.previewUrl].filter(Boolean).some(url=>keys.includes(sourcePageKey(url)))) : null;
        const assetId=native?.id || 'photo:gallery:'+photoHash(photo.id).slice(0,32);
        const existing=byId.get(assetId) || keys.map(key=>byKey.get(key)).find(Boolean);
        if (existing) {
          if (existing.state==='reference' && (match.score>existing.match.score || photo.original && !existing.photo.original)) {
            const prefer=Boolean(photo.original && !existing.photo.original) || match.score>existing.match.score && !existing.photo.original;
            existing.match=match.score>existing.match.score ? match : existing.match;
            if (prefer) existing.photo=photo;
            existing.evidence=[...(existing.evidence||[]),photo.evidence].filter(Boolean).slice(-4);
            this.saveItem(job.storyId,existing);
            for (const key of keys) byKey.set(key,existing);
          }
          job.data.duplicates++;
          continue;
        }
        if (job.data.itemIds.length>=MAX_NEW_ITEMS || byId.size>=MAX_STORY_ITEMS) break;
        const item={assetId,photo,match,subject:plan.subject,requestId:job.id,state:'reference',observedAt:now()};
        this.saveItem(job.storyId,item);
        byId.set(assetId,item);
        for (const key of keys) byKey.set(key,item);
        job.data.itemIds.push(assetId);
        if (photo.recordOnly) job.data.sourceReferences=(job.data.sourceReferences||0)+1;
        accepted++;
      }
      this.save(job);
      this.db.exec('COMMIT');
    } catch(error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return accepted;
  }

  items(storyId) {
    return this.db.prepare('SELECT data_json FROM studio_photo_items WHERE story_id=? ORDER BY rowid').all(storyId).map(row=>decode(row.data_json));
  }

  getItem(storyId,assetId) {
    const row=this.db.prepare('SELECT data_json FROM studio_photo_items WHERE story_id=? AND asset_id=?').get(storyId,assetId);
    return row?decode(row.data_json):null;
  }

  saveItem(storyId,item) {
    this.db.prepare(`INSERT INTO studio_photo_items VALUES(?,?,?) ON CONFLICT(story_id,asset_id)
      DO UPDATE SET data_json=excluded.data_json`).run(storyId,item.assetId,encode(item));
  }

  saveSourceLinks(job) {
    this.retain(job,job.data.plan.recorded.slice(0,8).map(record=>{
      const id='source:'+photoHash(sourcePageKey(record.url));
      return {id,provider:'publisher',providerId:id,title:record.title,description:'',sourceUrl:record.url,
        evidence:{url:record.url,basis:'retained_story_source'},recordOnly:true};
    }),{provider:'publisher'});
  }

  async acquire(job,entry,signal) {
    const item=this.getItem(job.storyId,entry.assetId);
    if (!item) return;
    const photo=item.photo;
    const scope=photo.provider==='publisher'?new URL(photo.original.url).hostname:photo.provider;
    entry.state='running';
    this.save(job);
    try {
      let preview=this.previews.get(job.storyId,item.assetId);
      if (!preview) {
        const result=await this.withProvider('download:'+scope,()=>{
          entry.attempts++;
          this.save(job);
          return this.adapters.download(photo,signal);
        },signal);
        signal.throwIfAborted();
        try {
          preview=await this.previews.save({storyId:job.storyId,assetId:item.assetId,bytes:result.bytes,contentType:result.contentType,
            originalName:new URL(result.transport.finalUrl).pathname.split('/').at(-1)||'source-photograph',
            declaration:'private_review_only',onlyIfAbsent:true,minimumDimensions:[400,250],expectedDimensions:result.original.expectedDimensions,
            sourceAcquisition:{basis:result.original.basis,provider:photo.provider,providerId:photo.providerId,requestId:job.id,
              sourceUrl:photo.sourceUrl,imageUrl:result.transport.finalUrl,evidence:result.original.evidence,transport:result.transport}});
        } catch(error) {
          if (error.code!=='EDIT_CONFLICT') throw error;
          preview=this.previews.get(job.storyId,item.assetId);
          if (!preview) throw error;
        }
      }
      // Also reconciles an interrupted job whose verified file was committed
      // before this separate SQLite receipt. Never overwrite a manual upload.
      await this.previews.readOriginal(job.storyId,item.assetId,preview.sha256);
      const acquired=preview.sourceInspection?.requestId===job.id;
      item.state='saved';
      delete item.errorCode;
      item.fileBasis=acquired?preview.sourceInspection.basis:'existing_private_copy';
      if (acquired && !item.photo.fileUrl) item.photo.fileUrl=preview.sourceInspection.imageUrl;
      item.acquiredAt=preview.uploadedAt;
      this.saveItem(job.storyId,item);
      Object.assign(entry,{state:acquired?'complete':'existing',code:null,retryAt:null,sha256:preview.originalSha256,width:preview.originalWidth,height:preview.originalHeight});
    } catch(error) {
      if (signal.aborted) entry.state='pending';
      else {
        const code=asErrorCode(error);
        Object.assign(entry,{state:'failed',code,retryAt:error.retryAt||null});
        item.state=photoStatus(code);
        item.errorCode=code;
        this.saveItem(job.storyId,item);
      }
    }
    this.save(job);
  }

  downloadCandidates(job) {
    if (!this.previews) return [];
    const known=new Set(job.data.downloads.map(t=>t.assetId)),plan=job.data.plan;
    return this.items(job.storyId).filter(item=>item.state==='reference'&&!known.has(item.assetId) &&
      (item.photo.original || ['nasa','loc'].includes(item.photo.provider))).map(item=>({...item,match:candidateMatch(item.photo,plan)}))
      .filter(item=>(item.match.direct || plan.requestedArchiveIds?.includes(item.photo.providerId) ||
        item.match.score>=22 && !item.match.yearConflict && item.photo.provider!=='publisher') && !this.previews.get(job.storyId,item.assetId))
      .sort((a,b)=>b.match.score-a.match.score);
  }

  async runDownloads(job,signal,limit) {
    if (signal.aborted || !this.previews) return;
    const available=limit-job.data.downloads.length;
    if (available>0) {
      const selected=this.downloadCandidates(job).slice(0,available);
      job.data.downloads.push(...selected.map(item=>({assetId:item.assetId,state:'pending',attempts:0})));
      this.save(job);
    }
    await parallel(job.data.downloads.filter(t=>['pending','running'].includes(t.state)),2,entry=>this.acquire(job,entry,signal),signal);
  }

  async run(job,signal) {
    if (!job.data.itemIds.length) this.saveSourceLinks(job);
    let earlyDownloads;
    try {
      for (;;) {
        const due=sourceOrder(job.data.tasks.filter(t=>['pending','running'].includes(t.state)));
        if (signal.aborted || !due.length) break;
        await parallel(due.slice(0,4),4,entry=>this.search(job,entry,signal),signal);
        if (!earlyDownloads && !signal.aborted) {
          // Start a small batch while the other sources continue. Keep most
          // download slots for the complete, ranked candidate set.
          earlyDownloads=this.runDownloads(job,signal,2);
          earlyDownloads.catch(()=>{});
        }
      }
    } finally {
      await earlyDownloads;
    }
    await this.runDownloads(job,signal,MAX_DOWNLOADS);
    job.data.hasAdditionalFiles=this.downloadCandidates(job).length>0;
    this.save(job,signal.aborted?(signal.reason==='cancel'?'cancelled':'queued'):'complete');
  }

  /** Gallery projection is additive. Legacy asset IDs and their rights and
   * editorial decisions are preserved when a source matches an existing row. */
  mergeMedia(story) {
    const media=new Map((story.media||[]).map(asset=>[asset.id,asset]));
    for (const item of this.items(story.id)) {
      const p=item.photo;
      const current=item.subject==null||item.subject===String(story.subject||story.title||'').replace(/\s+/g,' ').trim().slice(0,240);
      const gallery={provider:p.provider,providerLabel:PHOTO_PROVIDERS[p.provider],providerId:p.providerId,state:item.state,
        fileBasis:item.fileBasis||null,errorCode:item.errorCode||null,evidence:p.evidence,
        relevanceBasis:current&&item.match.direct?'matching_image_metadata':'unconfirmed_source_metadata',date:p.date||null,
        dateConflict:item.match.yearConflict,recordOnly:p.recordOnly===true,score:item.match.score};
      const existing=media.get(item.assetId);
      if (existing) {
        existing.galleryPhoto=gallery;
        continue;
      }
      media.set(item.assetId,{
        id:item.assetId,title:p.title||'Source photograph',creator:p.creator||'',creatorBasis:p.creatorBasis||'catalogue_report',
        sourceUrl:p.sourceUrl,previewUrl:p.previewUrl||'',sourceImageUrl:p.fileUrl||p.previewUrl||'',fileUrl:p.fileUrl||'',
        sourceCaption:p.description||'',sourceCaptionBasis:p.sourceCaptionBasis||'',sourceCredit:p.sourceCredit||'',
        copyrightHolder:p.copyrightHolder||'',licenseUrl:p.licenseUrl||'',license:p.rightsLabel||'Usage rights unreviewed',
        rightsStatus:'unreviewed',rightsGranted:false,reportedWidth:p.width||null,reportedHeight:p.height||null,
        sourceRelation:p.sourceRelation||'catalogue_metadata',materialType:p.materialType||'',sourceYears:p.sourceYears||[],
        dateContext:p.dateContext||'',sourceResearchLinks:p.sourceResearchLinks||[],referenceVariants:p.referenceVariants||[],
        sourceRecordMedium:p.recordMedium||'',photoRequestId:item.requestId,priorPhotoContext:!current,galleryPhoto:gallery,
      });
    }
    for (const asset of this.previews?.galleryUploads?.(story.id)||[]) if (!media.has(asset.id)) media.set(asset.id,asset);
    return [...media.values()];
  }
}
