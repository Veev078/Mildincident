import {fingerprint} from '../photography/fingerprint.js';
import { DatabaseSync } from 'node:sqlite';
import { constants, chmodSync, closeSync, mkdirSync, openSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { safePhotoReference } from '../n8n/photo-url-guard.js';
import { HandoffError, requireThat } from '../errors.js';

export const IMAGE_FEEDBACK_BASES=['project_relevance','editorial_taste','photographic_style','composition','mood','story_potential','factual_issue','source_issue','rights_issue','retrieval_issue','interface_issue'];

export const MAX_PREVIEW_BYTES = 25 * 1024 * 1024;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const ORIGINAL_IMAGE_TYPES = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', tiff: 'image/tiff' };
const BLOB_NAME = /^[a-f0-9]{64}\.(?:original|jpg)$/;
export const PREVIEW_STAGING_DIRECTORY = 'previews/blob-staging';
const MAX_LIBRARY_BYTES = 2 * 1024 ** 3;
const MIN_FREE_BYTES = 512 * 1024 ** 2;
const frameLimit = 40_000_000;

/** Snapshot recorded source assertions for later research, never inferred authorship or clearance. */
export function imageFeedbackProvenance(asset={}) {
  const text=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
  const creatorReported=text(asset.creator,160),creatorBasis=text(asset.creatorBasis,80)||'not_established';
  const trails=[],seen=new Set();let trailBytes=0;
  for(const link of Array.isArray(asset.sourceResearchLinks)?asset.sourceResearchLinks:[]){
    if(!['series','photographer'].includes(link?.kind))continue;
    const url=safePhotoReference(link.url);if(!url||url.length>800)continue;
    const identity=new URL(url);identity.hash='';if(seen.has(identity.href))continue;
    const trail={kind:link.kind,url,label:text(link.label,100),basis:'reported_source_caption_link',verified:false};
    const bytes=JSON.stringify(trail).length;if(trailBytes+bytes>1200)continue;
    trails.push(trail);seen.add(identity.href);trailBytes+=bytes;if(trails.length===3)break;
  }
  const value={creatorReported,creatorBasis,photographerReported:creatorBasis==='explicit_source_photo_credit'?creatorReported:'',copyrightHolderReported:text(asset.copyrightHolder,160),captionReported:text(asset.sourceCaption,300),creditReported:text(asset.sourceCredit,180),yearsReported:[...new Set((Array.isArray(asset.sourceYears)?asset.sourceYears:[]).filter(y=>Number.isInteger(y)&&y>=1000&&y<=9999))].slice(0,4),dateContext:text(asset.dateContext,80),trails,sourceAssertionsVerified:false,visualAnalysisPerformed:false,rightsGranted:false};
  return creatorReported||value.copyrightHolderReported||value.captionReported||value.creditReported||value.yearsReported.length||value.dateContext||trails.length?value:null;
}

/** Private file input, never a downloader or a production asset registry. */
export class LocalPreviewStore {
  #saveTail = Promise.resolve();
  #storageBytes;

  constructor(root, {maxLibraryBytes=MAX_LIBRARY_BYTES,minFreeBytes=MIN_FREE_BYTES}={}) {
    this.root = path.resolve(root);
    this.maxLibraryBytes=maxLibraryBytes;
    this.minFreeBytes=minFreeBytes;
    this.blobRoot=path.join(this.root,'blobs');
    this.staging=path.join(this.root,'blob-staging');
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    mkdirSync(this.blobRoot, { recursive: true, mode: 0o700 });
    mkdirSync(this.staging, { recursive: true, mode: 0o700 });
    const filename = path.join(this.root, 'previews.sqlite');
    try { closeSync(openSync(filename, 'wx', 0o600)); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    chmodSync(filename, 0o600);
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS local_preview_fingerprints(hash TEXT PRIMARY KEY,data_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS local_image_previews(id INTEGER PRIMARY KEY, story_id TEXT NOT NULL,
      asset_id TEXT NOT NULL, original_sha256 TEXT NOT NULL, preview_sha256 TEXT NOT NULL,
      original_name TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, original_width INTEGER NOT NULL,
      original_height INTEGER NOT NULL, original_format TEXT NOT NULL, uploaded_at TEXT NOT NULL,
      UNIQUE(story_id,asset_id,original_sha256));
      CREATE INDEX IF NOT EXISTS local_image_preview_latest ON local_image_previews(story_id,asset_id,id DESC);
      CREATE TABLE IF NOT EXISTS local_image_review_contexts(story_id TEXT NOT NULL,asset_id TEXT NOT NULL,version INTEGER NOT NULL,context_json TEXT NOT NULL,PRIMARY KEY(story_id,asset_id,version));
      CREATE TABLE IF NOT EXISTS local_image_review_events(story_id TEXT NOT NULL, asset_id TEXT NOT NULL,
      version INTEGER NOT NULL, decision TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY(story_id,asset_id,version));
      CREATE TABLE IF NOT EXISTS local_source_preview_evidence(story_id TEXT NOT NULL, asset_id TEXT NOT NULL,
      preview_sha256 TEXT NOT NULL, source_url TEXT NOT NULL, image_url TEXT NOT NULL, execution_id TEXT NOT NULL,
      inspected_at TEXT NOT NULL, PRIMARY KEY(story_id,asset_id,preview_sha256));`);
    if(!this.db.prepare('PRAGMA table_info(local_source_preview_evidence)').all().some(c=>c.name==='acquisition_json'))this.db.exec('ALTER TABLE local_source_preview_evidence ADD COLUMN acquisition_json TEXT');
  }

  #public(row) {
    return row ? { fingerprint:JSON.parse(this.db.prepare('SELECT data_json FROM local_preview_fingerprints WHERE hash=?').get(row.preview_sha256)?.data_json||'null'),originalSha256: row.original_sha256, sha256: row.preview_sha256, originalName: row.original_name,
      width: row.width, height: row.height, originalWidth: row.original_width, originalHeight: row.original_height,
      originalFormat: row.original_format, uploadedAt: row.uploaded_at,
      sourceInspection: this.sourceInspection(row.story_id,row.asset_id,row.preview_sha256,row.original_sha256),
      localOnly: true, rightsGranted: false, identityVerified: false } : null;
  }

  get(storyId, assetId, hash) {
    const row = hash ? this.db.prepare('SELECT * FROM local_image_previews WHERE story_id=? AND asset_id=? AND preview_sha256=? ORDER BY id DESC LIMIT 1').get(storyId, assetId, hash) :
      this.db.prepare('SELECT * FROM local_image_previews WHERE story_id=? AND asset_id=? ORDER BY id DESC LIMIT 1').get(storyId, assetId);
    return this.#public(row);
  }

  all(storyId=null) {
    const rows = this.db.prepare(`SELECT p.* FROM local_image_previews p WHERE ${storyId?'p.story_id=? AND ':''}p.id=(SELECT MAX(q.id) FROM local_image_previews q WHERE q.story_id=p.story_id AND q.asset_id=p.asset_id)`).all(...(storyId?[storyId]:[]));
    return new Map(rows.map(row => [JSON.stringify([row.story_id, row.asset_id]), this.#public(row)]));
  }

  galleryUploads(storyId) {
    return this.db.prepare(`SELECT asset_id, original_name FROM local_image_previews
      WHERE story_id=? AND asset_id GLOB 'photo:upload:*' AND id IS
        (SELECT MAX(q.id) FROM local_image_previews q WHERE q.story_id=? AND q.asset_id=local_image_previews.asset_id)
      ORDER BY id`).all(storyId,storyId).map(row=>({
      id:row.asset_id,title:row.original_name,creator:'',sourceUrl:'',previewUrl:'',fileUrl:'',
      rightsStatus:'unreviewed',license:'Usage rights unreviewed',rightsGranted:false,
      galleryPhoto:{provider:'upload',providerLabel:'Private upload',state:'saved',fileBasis:'uploaded_original',relevanceBasis:'added_to_this_story'},
    }));
  }

  async #checkSpace(newFiles) {
    if (!newFiles) return;
    if (this.#storageBytes === undefined) {
      let total=0;
      for (const entry of await fs.readdir(this.blobRoot,{withFileTypes:true})) {
        if (entry.isFile() && BLOB_NAME.test(entry.name)) total+=(await fs.stat(path.join(this.blobRoot,entry.name))).size;
      }
      this.#storageBytes=total;
    }
    requireThat(this.#storageBytes+newFiles<=this.maxLibraryBytes, 'PHOTO_STORAGE_LIMIT',
      'The private photograph library is full. Previously saved images are still available.');
    const space=await fs.statfs(this.blobRoot);
    requireThat(space.bavail*space.bsize>=this.minFreeBytes+newFiles, 'PHOTO_STORAGE_LOW',
      'The private disk has too little free space for another photograph.');
  }

  async cleanupStaging() {
    const threshold=Date.now()-24*60*60*1000;
    for (const entry of await fs.readdir(this.staging,{withFileTypes:true})) {
      if (!entry.isFile() || !/^[a-f0-9-]{36}\.tmp$/.test(entry.name)) continue;
      const filename=path.join(this.staging,entry.name);
      const info=await fs.lstat(filename).catch(()=>null);
      if (info?.isFile() && info.mtimeMs<threshold) await fs.unlink(filename).catch(()=>{});
    }
  }

  async #writeBlob(hash, suffix, bytes) {
    const filename = path.join(this.blobRoot, `${hash}.${suffix}`);
    const staged = path.join(this.staging,randomUUID()+'.tmp');
    try {
      await fs.writeFile(staged,bytes,{flag:'wx',mode:0o600,flush:true});
      try { await fs.link(staged,filename); return bytes.length; }
      catch(error) {
        if (error.code !== 'EEXIST') throw error;
        await this.#readBlob(hash,suffix);
        return 0;
      }
    } finally {
      await fs.unlink(staged).catch(()=>{});
    }
  }

  async #missingBlob(hash,suffix) {
    const info=await fs.lstat(path.join(this.blobRoot,hash+'.'+suffix)).catch(error=>{
      if (error.code!=='ENOENT') throw error;
      return null;
    });
    if (!info) return true;
    await this.#readBlob(hash,suffix);
    return false;
  }

  async #readBlob(hash, suffix) {
    requireThat(/^[a-f0-9]{64}$/.test(hash) && ['original', 'jpg'].includes(suffix), 'INVALID_PREVIEW_HASH', 'Invalid preview reference.');
    const filename = path.join(this.root, 'blobs', `${hash}.${suffix}`);
    const root = await fs.realpath(path.join(this.root, 'blobs'));
    const real = await fs.realpath(filename);
    const relative = path.relative(root, real);
    requireThat(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'LOCAL_PREVIEW_CORRUPTED', 'Private preview path changed.');
    const handle = await fs.open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await handle.stat();
      requireThat(stat.isFile() && stat.size <= MAX_PREVIEW_BYTES, 'LOCAL_PREVIEW_CORRUPTED', 'Private preview blob is not a valid bounded file.');
      const bytes = await handle.readFile();
      requireThat(sha256(bytes) === hash, 'LOCAL_PREVIEW_CORRUPTED', 'Private preview checksum changed.');
      return bytes;
    } finally { await handle.close(); }
  }

  save(input) {
    const operation=this.#saveTail.then(()=>this.#save(input));
    this.#saveTail=operation.catch(()=>{});
    return operation;
  }

  async #save({storyId,assetId,bytes,contentType,originalName,declaration,onlyIfAbsent=false,minimumDimensions=null,expectedDimensions=null,sourceAcquisition=null}) {
    requireThat(declaration === 'private_review_only', 'PREVIEW_DECLARATION_REQUIRED', 'Confirm that this upload is for private review and does not establish publication rights or provenance.');
    requireThat(typeof storyId === 'string' && storyId.length <= 150 && typeof assetId === 'string' && assetId.length > 0 && assetId.length <= 300, 'INVALID_PREVIEW_SCOPE', 'Invalid existing image reference.');
    requireThat(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_PREVIEW_BYTES, 'INVALID_PREVIEW_FILE', 'Choose a nonempty still image of at most 25 MiB.');
    requireThat(Object.values(ORIGINAL_IMAGE_TYPES).includes(contentType), 'INVALID_PREVIEW_TYPE', 'Use a still JPG, PNG, WebP or TIFF.');
    requireThat(typeof originalName === 'string' && originalName.length <= 500 && !/[\u0000-\u001f\u007f]/.test(originalName), 'INVALID_PREVIEW_NAME', 'Use a file name without control characters.');
    const name = path.basename(originalName.replace(/\\/g, '/')).slice(0, 240) || 'private-review-image';
    let meta, preview, info;
    try {
      const image = sharp(bytes, { failOn: 'warning', limitInputPixels: frameLimit });
      meta = await image.metadata();
      requireThat(ORIGINAL_IMAGE_TYPES[meta.format] === contentType && (!meta.pages || meta.pages === 1), 'INVALID_PREVIEW_TYPE', 'The file must decode as one still image matching its declared type.');
      if (minimumDimensions) {
        const [long,short]=minimumDimensions;
        requireThat(Math.max(meta.width,meta.height)>=long && Math.min(meta.width,meta.height)>=short,
          'INVALID_PREVIEW_RESOLUTION','The source returned a file too small to be a usable original.');
      }
      if (expectedDimensions) requireThat(meta.width===expectedDimensions[0] && meta.height===expectedDimensions[1],
        'INVALID_PREVIEW_RESOLUTION','The downloaded file dimensions differ from those of the source original.');
      const encoded = await image.rotate().flatten({ background: '#f5f3ed' }).resize({ width: 1600, height: 2000, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 88 }).toBuffer({ resolveWithObject: true });
      preview = encoded.data; info = encoded.info;
    } catch (error) {
      if (error instanceof HandoffError) throw error;
      throw new HandoffError('INVALID_PREVIEW_FILE', 'The local image could not be safely decoded. Originals and production data were not changed.');
    }
    const visualFingerprint=await fingerprint(preview);
    const originalHash = sha256(bytes);
    const previewHash = sha256(preview);
    requireThat(!onlyIfAbsent||!this.get(storyId,assetId),'EDIT_CONFLICT','A private preview already exists. Automatic acquisition did not replace or reclassify it.');
    const previous = this.db.prepare('SELECT * FROM local_image_previews WHERE story_id=? AND asset_id=? AND original_sha256=?').get(storyId, assetId, originalHash);
    if (previous) {
      await this.#readBlob(previous.original_sha256, 'original');
      await this.#readBlob(previous.preview_sha256, 'jpg');
      return this.#public(previous);
    }
    if (sourceAcquisition) {
      const {basis,requestId,sourceUrl,imageUrl,evidence}=sourceAcquisition;
      requireThat(['catalogue_original','catalogue_full_size','publisher_linked_full_size'].includes(basis) &&
        /^[a-f0-9-]{36}$/.test(requestId) && safePhotoReference(sourceUrl) && safePhotoReference(imageUrl) &&
        safePhotoReference(evidence?.url) && /^[a-f0-9]{64}$/.test(evidence.sha256),
        'INVALID_PREVIEW_SOURCE','A captured archive or publisher original is required.');
    }
    const missingOriginal=await this.#missingBlob(originalHash,'original');
    const missingPreview=await this.#missingBlob(previewHash,'jpg');
    await this.#checkSpace((missingOriginal?bytes.length:0)+(missingPreview?preview.length:0));
    if (missingOriginal) this.#storageBytes+=await this.#writeBlob(originalHash,'original',bytes);
    if (missingPreview) this.#storageBytes+=await this.#writeBlob(previewHash,'jpg',preview);
    if (missingOriginal || missingPreview) {
      const directory=await fs.open(this.blobRoot,'r');
      try { await directory.sync(); } finally { await directory.close(); }
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      requireThat(!onlyIfAbsent||!this.get(storyId,assetId),'EDIT_CONFLICT','A private preview was saved during retrieval.');
      const stamp=new Date().toISOString();
      this.db.prepare('INSERT OR IGNORE INTO local_preview_fingerprints VALUES(?,?)').run(previewHash,JSON.stringify(visualFingerprint));
      this.db.prepare(`INSERT OR IGNORE INTO local_image_previews
        (story_id,asset_id,original_sha256,preview_sha256,original_name,width,height,original_width,original_height,original_format,uploaded_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(storyId,assetId,originalHash,previewHash,name,info.width,info.height,meta.width,meta.height,meta.format,stamp);
      if (sourceAcquisition) this.db.prepare(`INSERT OR IGNORE INTO local_source_preview_evidence
        (story_id,asset_id,preview_sha256,source_url,image_url,execution_id,inspected_at,acquisition_json)
        VALUES(?,?,?,?,?,?,?,?)`).run(storyId,assetId,previewHash,sourceAcquisition.sourceUrl,sourceAcquisition.imageUrl,'',stamp,
        JSON.stringify({...sourceAcquisition,originalSha256:originalHash,visualInspectionPerformed:false}));
      this.db.exec('COMMIT');
    } catch(error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return this.#public(this.db.prepare('SELECT * FROM local_image_previews WHERE story_id=? AND asset_id=? AND original_sha256=?').get(storyId, assetId, originalHash));
  }

  async readPreview(storyId, assetId, hash) {
    requireThat(hash === undefined || /^[a-f0-9]{64}$/.test(hash), 'INVALID_PREVIEW_HASH', 'Invalid preview reference.');
    const preview = this.get(storyId, assetId, hash);
    requireThat(preview, 'PREVIEW_NOT_FOUND', 'No private preview is attached to this image.');
    try { return { bytes: await this.#readBlob(preview.sha256, 'jpg'), preview }; }
    catch(error){if(error.code==='ENOENT')throw new HandoffError('LOCAL_PREVIEW_MISSING','The saved preview file is unavailable. No files or records were changed.');throw error;}
  }

  /** Internal custody check for native review transfer; never an arbitrary file route. */
  async readOriginal(storyId,assetId,previewHash){
    const preview=this.get(storyId,assetId,previewHash);requireThat(preview,'PREVIEW_NOT_FOUND','The selected saved photograph is unavailable.');
    return {bytes:await this.#readBlob(preview.originalSha256,'original'),preview};
  }

  /** Disposable display derivatives. Originals, editorial hashes and saved
   * selections never change. Coalesce duplicate requests; bound memory to 8 MiB. */
  async readThumbnail(storyId,assetId,hash,width){
    requireThat([320,640].includes(width),'INVALID_PREVIEW_SIZE','Choose a supported private thumbnail size.');
    const preview=this.get(storyId,assetId,hash);requireThat(preview,'PREVIEW_NOT_FOUND','No private preview is attached to this image.');
    this.thumbnailCache ||= new Map();this.thumbnailPending ||= new Map();
    const key=preview.sha256+':'+width,filename=path.join(this.root,'blobs',preview.sha256+'.jpg');
    let stat;try{stat=await fs.stat(filename);}catch{throw new HandoffError('LOCAL_PREVIEW_MISSING','The saved preview file is unavailable. No files or records were changed.');}
    const cached=this.thumbnailCache.get(key);
    if(cached&&cached.size===stat.size&&cached.modified===stat.mtimeMs){this.thumbnailCache.delete(key);this.thumbnailCache.set(key,cached);return {...cached,preview};}
    if(this.thumbnailPending.has(key))return {...await this.thumbnailPending.get(key),preview};
    const work=(async()=>{
      const input=await this.readPreview(storyId,assetId,preview.sha256);
      const bytes=await sharp(input.bytes,{limitInputPixels:40000000}).resize({width,withoutEnlargement:true}).jpeg({quality:74,mozjpeg:true}).toBuffer();
      const result={bytes,preview,size:stat.size,modified:stat.mtimeMs};this.thumbnailCache.delete(key);this.thumbnailCache.set(key,result);
      let total=[...this.thumbnailCache.values()].reduce((n,r)=>n+r.bytes.length,0);
      for(const [old,r] of this.thumbnailCache){if(total<=8*1024*1024)break;this.thumbnailCache.delete(old);total-=r.bytes.length;}
      return result;
    })();this.thumbnailPending.set(key,work);
    try{return await work;}finally{this.thumbnailPending.delete(key);}
  }

  sourceInspection(storyId,assetId,hash,originalHash){
    const row=this.db.prepare('SELECT * FROM local_source_preview_evidence WHERE story_id=? AND asset_id=? AND preview_sha256=?').get(storyId,assetId,hash);
    if (!row) return null;
    const evidence=row.acquisition_json?JSON.parse(row.acquisition_json):null;
    // The same display JPEG can be generated from different originals. A
    // newcomer with identical pixels must not inherit a retrieval receipt.
    if (originalHash && evidence?.originalSha256 && evidence.originalSha256!==originalHash) return null;
    if (!evidence?.originalSha256 && this.db.prepare('SELECT COUNT(*) AS copies FROM local_image_previews WHERE story_id=? AND asset_id=? AND preview_sha256=?').get(storyId,assetId,hash).copies>1) return null;
    return {sourceUrl:row.source_url,imageUrl:row.image_url,executionId:evidence?null:row.execution_id,inspectedAt:row.inspected_at,
      basis:evidence?'direct_recorded_source_copy':'recorded_source_copy',...evidence,identityVerified:false,rightsGranted:false};
  }
  recordSourceAcquisition(storyId,assetId,hash,{sourceUrl,imageUrl,sourceExecutionId,receiptId}){
    requireThat(this.get(storyId,assetId,hash)&&safePhotoReference(sourceUrl)&&safePhotoReference(imageUrl)&&/^\d{1,30}$/.test(sourceExecutionId)&&/^[a-f0-9-]{36}$/.test(receiptId),'INVALID_PREVIEW_SOURCE','A decoded scoped preview and original source execution are required.');
    this.db.prepare('INSERT OR IGNORE INTO local_source_preview_evidence(story_id,asset_id,preview_sha256,source_url,image_url,execution_id,inspected_at,acquisition_json) VALUES(?,?,?,?,?,?,?,?)').run(storyId,assetId,hash,sourceUrl,imageUrl,sourceExecutionId,new Date().toISOString(),JSON.stringify({sourceExecutionId,receiptId,visualInspectionPerformed:false}));return this.get(storyId,assetId,hash);
  }
  recordSourceInspection(storyId,assetId,hash,{sourceUrl,imageUrl,executionId}){
    requireThat(this.get(storyId,assetId,hash),'PREVIEW_NOT_FOUND','A decoded existing private preview is required.');
    requireThat(safePhotoReference(sourceUrl)&&safePhotoReference(imageUrl)&&/^[0-9]{1,30}$/.test(executionId),'INVALID_PREVIEW_SOURCE','Recorded public URLs and a native inspection execution are required.');
    this.db.prepare('INSERT OR IGNORE INTO local_source_preview_evidence(story_id,asset_id,preview_sha256,source_url,image_url,execution_id,inspected_at) VALUES(?,?,?,?,?,?,?)').run(storyId,assetId,hash,sourceUrl,imageUrl,executionId,new Date().toISOString());
    return this.get(storyId,assetId,hash);
  }

  recordPhotoSourceAcquisition(storyId,assetId,hash,{sourceUrl,imageUrl,requestId,inputDigest,pageSha256}){
    requireThat(this.get(storyId,assetId,hash)&&safePhotoReference(sourceUrl)&&safePhotoReference(imageUrl)&&/^[a-f0-9-]{36}$/.test(requestId)&&[inputDigest,pageSha256].every(v=>/^[a-f0-9]{64}$/.test(v)),'INVALID_PREVIEW_SOURCE','An intact photo receipt and decoded scoped preview are required.');
    const evidence={basis:'photo_request_source_copy',requestId,inputDigest,pageSha256,visualInspectionPerformed:false};
    this.db.prepare('INSERT OR IGNORE INTO local_source_preview_evidence(story_id,asset_id,preview_sha256,source_url,image_url,execution_id,inspected_at,acquisition_json) VALUES(?,?,?,?,?,?,?,?)').run(storyId,assetId,hash,sourceUrl,imageUrl,'',new Date().toISOString(),JSON.stringify(evidence));
    return this.get(storyId,assetId,hash);
  }

  review(storyId, assetId) {
    const rows = this.db.prepare('SELECT * FROM local_image_review_events WHERE story_id=? AND asset_id=? ORDER BY version DESC').all(storyId, assetId);
    const latest = rows[0];
    const contexts=new Map(this.db.prepare('SELECT version,context_json FROM local_image_review_contexts WHERE story_id=? AND asset_id=? ORDER BY version DESC LIMIT 50').all(storyId,assetId).map(r=>[r.version,JSON.parse(r.context_json)]));
    return latest ? { decision: latest.decision, reason: latest.reason, version: latest.version, updatedAt: latest.created_at,
      context:JSON.parse(this.db.prepare('SELECT context_json FROM local_image_review_contexts WHERE story_id=? AND asset_id=? AND version=?').get(storyId,assetId,latest.version)?.context_json||'null'),localOnly: true, rightsGranted: false, history: rows.slice(0, 50).map(r => ({version:r.version, decision:r.decision, reason:r.reason, updatedAt:r.created_at,...(contexts.get(r.version)?.decisionBasis?{basis:contexts.get(r.version).decisionBasis}:{})})) } : null;
  }

  allReviews(storyId=null) {
    const scopes = this.db.prepare('SELECT DISTINCT story_id,asset_id FROM local_image_review_events'+(storyId?' WHERE story_id=?':'')).all(...(storyId?[storyId]:[]));
    return new Map(scopes.map(r => [JSON.stringify([r.story_id,r.asset_id]), this.review(r.story_id,r.asset_id)]));
  }

  tasteFeedback(){
    return [...this.allReviews()].map(([key,review])=>{const [storyId,assetId]=JSON.parse(key),context=review.context;return {candidateId:'image-dialog:'+storyId+':'+assetId,subject:context?.subject||'Specific photograph '+assetId,decision:review.decision==='shortlist'?'approved':review.decision==='reject'?'rejected':'needs_research',reason:review.reason.slice(0,700),reviewer:'founder',basis:context?.decisionBasis==='project_relevance'?'project_relevance':['factual_issue','source_issue','rights_issue','retrieval_issue','interface_issue'].includes(context?.decisionBasis)?'reported_'+context.decisionBasis:'editorial_taste',decisionBasis:context?.decisionBasis||'editorial_taste',scope:'specific_photograph_selection',origin:'image_dialog',photograph:{storyId,assetId,sourceUrl:context?.sourceUrl||'',previewSha256:context?.previewSha256||null,previewVersionRecorded:Boolean(context?.previewSha256),...(context?.photographicResearch?{research:context.photographicResearch}:{})},sourceRevision:context?.sourceRevision||null,workingVersion:context?.workingVersion??null,reviewVersion:review.version,createdAt:review.updatedAt};}).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,6);
  }

  saveReview(storyId, assetId, input,{context=null}={}) {
    requireThat(input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).every(k => ['expectedVersion','decision','reason','basis'].includes(k)), 'INVALID_IMAGE_REVIEW', 'Use an editorial decision and reason only.');
    requireThat(['shortlist','reject','hold'].includes(input.decision) && typeof input.reason === 'string' && input.reason.trim().length >= 8 && input.reason.length <= 1500, 'INVALID_IMAGE_REVIEW', 'Choose a decision and give a reason between 8 and 1500 characters.');
    requireThat(input.basis===undefined||IMAGE_FEEDBACK_BASES.includes(input.basis),'INVALID_IMAGE_REVIEW','Choose a supported feedback type.');
    if(input.basis!==undefined)context={...(context||{}),decisionBasis:input.basis};
    requireThat(Number.isSafeInteger(input.expectedVersion) && input.expectedVersion >= 0, 'INVALID_IMAGE_REVIEW', 'A review version is required.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const previous = this.review(storyId,assetId);
      requireThat((previous?.version || 0) === input.expectedVersion, 'EDIT_CONFLICT', 'Another tab changed this image review. Reopen it before saving.');
      this.db.prepare('INSERT INTO local_image_review_events VALUES(?,?,?,?,?,?)').run(storyId,assetId,input.expectedVersion+1,input.decision,input.reason.trim(),new Date().toISOString());
      if(context)this.db.prepare('INSERT INTO local_image_review_contexts VALUES(?,?,?,?)').run(storyId,assetId,input.expectedVersion+1,JSON.stringify(context));
      this.db.exec('COMMIT'); return this.review(storyId,assetId);
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  close() { this.db.close(); }
}

export function attachLocalPreviews(workspace, previews) {
  if (!previews) return workspace;
  const storyId=workspace.stories.length===1?workspace.stories[0].id:null;
  const attachments = previews.all(storyId);
  const reviews = previews.allReviews(storyId);
  for (const story of workspace.stories) for (const asset of story.media) {
    const preview = attachments.get(JSON.stringify([story.id, asset.id])) || null;
    if (!Object.hasOwn(asset, 'sourcePreviewUrl')) asset.sourcePreviewUrl = asset.previewUrl;
    asset.previewOrigin = preview ? (preview.sourceInspection ? 'source_cache' : 'local_upload') : 'source';
    asset.localPreview = preview;
    asset.localReview = reviews.get(JSON.stringify([story.id, asset.id])) || null;
    if (preview) asset.previewUrl = `/api/stories/${encodeURIComponent(story.id)}/assets/${encodeURIComponent(asset.id)}/preview?hash=${preview.sha256}`;
  }
  // Older selections may still name a search reference while a later search
  // saved its publisher image under another asset ID. Display the exact saved
  // copy without rewriting the selection, attaching files, or transferring any
  // review/rights decision. A deliberate founder edit can use the saved asset.
  for(const story of workspace.stories)for(const asset of story.media){
    if(asset.localPreview)continue;
    const page=safePhotoReference(asset.sourceUrl),image=safePhotoReference(asset.sourceImageUrl||asset.fileUrl);
    if(!page||!image)continue;
    const matches=story.media.filter(m=>m.id!==asset.id&&m.localPreview&&safePhotoReference(m.localPreview.sourceInspection?.sourceUrl)===page&&safePhotoReference(m.localPreview.sourceInspection?.imageUrl)===image);
    if(!matches.length||new Set(matches.map(m=>m.localPreview.originalSha256)).size!==1)continue;
    const match=matches[0];
    asset.savedCopy={assetId:match.id,sha256:match.localPreview.sha256,width:match.localPreview.width,height:match.localPreview.height,basis:'exact_recorded_source_and_image_url',rightsGranted:false};
    asset.previewUrl=match.previewUrl;
  }
  return workspace;
}
