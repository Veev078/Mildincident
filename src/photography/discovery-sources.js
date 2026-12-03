import {safePhotoReference} from '../n8n/photo-url-guard.js';
import {requireThat} from '../errors.js';
import {normalizePhotos, photoQueryURL} from './sources.js';
import {readPublicSource} from './public-source-transport.js';
import {supportedProjectPage, projectSourceTrails} from './project-sources.js';
import {inspectPhotoSourceWindow, readableSourceText} from '../editorial-evidence.js';
import {photoHash} from './discovery-plan.js';
import {sourcePageKey} from './project-identity.js';

export const PHOTO_PROVIDERS = {
  publisher:'Story sources', nasa:'NASA Image Library', jpl:'NASA / JPL Photojournal', commons:'Wikimedia Commons',
  loc:'Library of Congress', aic:'Art Institute of Chicago', openverse:'Openverse',
};
const ARCHIVE_SEARCH = new Set(['nasa','commons','loc','aic','openverse']);
const ORIGINAL_TYPES = ['image/jpeg','image/png','image/webp','image/tiff'];
const ARCHIVE_IMAGE_HOSTS = {
  nasa:['images-assets.nasa.gov','images.nasa.gov','photojournal.jpl.nasa.gov','science.nasa.gov','assets.science.nasa.gov'],
  commons:['upload.wikimedia.org'], loc:['tile.loc.gov','cdn.loc.gov','www.loc.gov'],
  aic:['www.artic.edu'],
};
const MAX_JSON = 2 * 1024 * 1024;
const userAgent = 'MILDINCIDENT/2.1 (https://github.com/Veev078/Mildincident; private editorial research)';
const short = (value, length=1500) => typeof value === 'string' ? readableSourceText(value).slice(0,length) : '';
const statusError = (prefix, status, retryAfter) => Object.assign(Error(prefix+'_HTTP_'+status), {retryAfter});
const shape = (ok, code) => requireThat(ok, code, 'The provider response format changed.');
const isPIA = value => /^PIA\d{5}$/.test(value || '');
const nasaRecord = id => 'https://images.nasa.gov/details/'+encodeURIComponent(id);
const jplRecord = id => 'https://photojournal.jpl.nasa.gov/catalog/'+id;

function hostedUrl(value, hosts=[]) {
  const safe = safePhotoReference(value);
  return safe && hosts.includes(new URL(safe).hostname) ? new URL(safe).href : '';
}

function fullSizeUrl(value) {
  const safe = safePhotoReference(value);
  if (!safe) return '';
  const url = new URL(safe);
  if (/\/(?:thumbs?|thumbnails?|previews?|small)\/|(?:[-_.~](?:thumb|thumbnail|preview|small|medium|social|banner))(?=[-_.~]|$)/i.test(url.pathname)) return '';
  if ([...url.searchParams.keys()].some(key => /^(?:w|h|width|height|quality|q|resize|fit|crop|format|auto|dpr)$/i.test(key))) return '';
  return url.href;
}

export function recordedArchiveItem(value) {
  if (!safePhotoReference(value)) return null;
  const url=new URL(value);
  if (url.hostname==='commons.wikimedia.org') {
    try {
      const title=decodeURIComponent(url.pathname.match(/^\/wiki\/(File:[^/]+)$/i)?.[1]||'').replaceAll('_',' ');
      if (title && title.length<=180 && !/[\u0000-\u001f|]/.test(title)) return {provider:'commons',recordId:title};
    } catch { return null; }
  }
  if (['loc.gov','www.loc.gov'].includes(url.hostname)) {
    const item=url.pathname.match(/^\/(?:pictures\/)?item\/([\w-]{1,35})\/?$/);
    if (item) return {provider:'loc',recordId:item[1]};
  }
  return null;
}

/** Fixed catalogues and exact catalogue-owned assets may use the platform's
 * normal HTTPS client. Arbitrary publisher hosts always use DNS-pinned reads. */
async function catalogueRead(url, {hosts, accept, maxBytes, timeout=11000, signal, fetchImpl, json=false, redirectTo=null}) {
  const target = hostedUrl(url, hosts);
  requireThat(target, 'SOURCE_NOT_BOUND', 'The archive did not identify an allowed source URL.');
  const deadline = AbortSignal.timeout(timeout);
  const requestSignal = signal ? AbortSignal.any([signal,deadline]) : deadline;
  let response;
  try {
    response = await fetchImpl(target, {method:'GET', redirect:'manual', credentials:'omit', referrerPolicy:'no-referrer',
      headers:{Accept:accept,'User-Agent':userAgent}, signal:requestSignal});
    if (redirectTo && [301,302,303,307,308].includes(response.status)) {
      const location=response.headers.get('location');
      const next=location&&redirectTo(new URL(location,target).href);
      requireThat(next,'SOURCE_REDIRECT_NOT_BOUND','The archive redirected outside its record collection.');
      return await catalogueRead(next,{hosts,accept,maxBytes,timeout,signal:requestSignal,fetchImpl,json});
    }
    if (response.status !== 200) throw statusError('ARCHIVE', response.status, response.headers.get('retry-after'));
    const length = Number(response.headers.get('content-length'));
    shape(length <= maxBytes, 'SOURCE_TOO_LARGE');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body || []) {
      requestSignal.throwIfAborted();
      size += chunk.byteLength;
      shape(size <= maxBytes, 'SOURCE_TOO_LARGE');
      chunks.push(chunk);
    }
    shape(size > 0, 'SOURCE_EMPTY_RESPONSE');
    const bytes = Buffer.concat(chunks);
    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const transport = {initialUrl:target, finalUrl:target, status:response.status, policy:'fixed_archive_https', credentialsForwarded:false};
    if (!json) return {bytes, contentType, transport};
    shape(contentType === 'application/json' || contentType.endsWith('+json'), 'ARCHIVE_NOT_JSON');
    return {data:JSON.parse(bytes.toString('utf8')), sha256:photoHash(bytes), transport};
  } catch (error) {
    if (requestSignal.aborted) throw Error('SOURCE_TIMEOUT');
    if (/^(?:ARCHIVE|SOURCE)_[A-Z0-9_]+$/.test(error.code || error.message)) throw error;
    throw Error(error instanceof SyntaxError ? 'ARCHIVE_SCHEMA_UNVERIFIED' : 'SOURCE_CONNECTION_FAILED');
  } finally {
    try { await response?.body?.cancel?.(); } catch { /* Stream already closed. */ }
  }
}

function jsonPage(url, hosts, signal, fetchImpl) {
  return catalogueRead(url, {hosts, json:true, accept:'application/json', maxBytes:MAX_JSON, signal, fetchImpl});
}

function archiveAsset(provider, photo, url, basis) {
  const file = hostedUrl(fullSizeUrl(url), ARCHIVE_IMAGE_HOSTS[provider]);
  if (!file) return null;
  return {url:file, basis, provider, evidence:photo.evidence};
}

function archivePhoto(provider, photo, page, providerId, original=null) {
  return {
    ...photo, provider, providerId, sourceUrl:safePhotoReference(photo.sourceUrl), previewUrl:safePhotoReference(photo.previewUrl),
    fileUrl:original?.url || '', original,
    rightsLabel:short(photo.rightsLabel,400) || 'Usage rights unreviewed',
    evidence:{url:page.transport.finalUrl, sha256:page.sha256, providerId, basis:'archive_item_record'},
  };
}

async function nasaSearch(task, {signal, fetchImpl}) {
  const url = new URL('https://images-api.nasa.gov/search');
  url.search = new URLSearchParams({media_type:'image',page:String(task.page),page_size:'15',
    ...(task.recordId ? {nasa_id:task.recordId} : {q:task.query})});
  const result = await jsonPage(url, ['images-api.nasa.gov'], signal, fetchImpl);
  const collection = result.data?.collection;
  shape(Array.isArray(collection?.items), 'ARCHIVE_SCHEMA_UNVERIFIED');
  const items = collection.items.slice(0,15).flatMap(item => {
    const p = item.data?.[0];
    if (p?.media_type !== 'image' || typeof p.nasa_id !== 'string' || !/^[a-zA-Z0-9 _.-]{2,150}$/.test(p.nasa_id)) return [];
    const preview = item.links?.find(link=>link.rel==='preview' && link.render==='image')?.href;
    return [archivePhoto('nasa', {
      id:'nasa:'+p.nasa_id, title:short(p.title,240), description:short(p.description),
      creator:short(p.photographer || p.secondary_creator,200), date:short(p.date_created,60), dateBasis:'archive_record_date',
      sourceUrl:isPIA(p.nasa_id)?jplRecord(p.nasa_id):nasaRecord(p.nasa_id),
      previewUrl:hostedUrl(preview, ARCHIVE_IMAGE_HOSTS.nasa),
      rightsLabel:'NASA archive. Check the item credit and usage terms.',
    }, result, p.nasa_id)];
  });
  return {items, next:!task.recordId && collection.links?.some(link=>link.rel==='next') ? task.page+1 : null};
}

async function archiveSearch(task, {signal, fetchImpl}) {
  const {provider, query, page, cursor, recordId} = task;
  const url = provider==='loc'&&recordId
    ? new URL('https://www.loc.gov/item/'+encodeURIComponent(recordId)+'/?fo=json')
    : photoQueryURL(provider,query||'',page);
  if (provider === 'commons') {
    url.searchParams.set('iiprop','url|size|extmetadata|mime|mediatype');
    if (recordId) {
      for (const key of [...url.searchParams.keys()]) if (key.startsWith('gsr')||key==='generator') url.searchParams.delete(key);
      url.searchParams.set('titles',recordId);
    }
    if (cursor?.gsroffset !== undefined) url.searchParams.set('gsroffset',String(cursor.gsroffset));
    if (cursor?.iistart) url.searchParams.set('iistart',cursor.iistart);
  }
  const result = await jsonPage(url,[url.hostname],signal,fetchImpl);
  const data = result.data;
  shape(!data?.error && data?.status !== 'error', 'ARCHIVE_RESPONSE_ERROR');
  const normalized=provider==='loc'&&recordId?{results:data.item?[{...data.item,id:recordId,url:'https://www.loc.gov/item/'+recordId+'/'}]:[]}:data;
  if (provider==='loc') normalized.results=normalized.results?.map(row=>row && ({...row,
    url:String(row.url||row.id||'').replace(/^http:\/\/(?=(?:www\.)?loc\.gov\/)/i,'https://')}));
  const photos = normalizePhotos(provider,normalized,query||recordId);
  const commons = data.query?.pages;
  const items = photos.flatMap(p => {
    if (provider === 'aic' && !/photo|gelatin|albumen|chromogenic|daguerreotype|silver print|platinum print|negative|cyanotype/i.test(p.recordMedium || '')) return [];
    const id = p.id.slice(provider.length+1);
    let original = null;
    const image = commons?.[id]?.imageinfo?.[0];
    if (provider === 'commons' && image?.mediatype === 'BITMAP' && ORIGINAL_TYPES.includes(image.mime)) {
      original = archiveAsset(provider,p,image.url,'catalogue_original');
    }
    if (provider === 'aic' && p.previewUrl && /\/full\/843,\/0\/default\.jpg$/.test(p.previewUrl)) {
      original = archiveAsset(provider,p,p.previewUrl.replace('/full/843,/','/full/full/'),'catalogue_full_size');
    }
    const sourceUrl = provider==='loc' ? hostedUrl(p.sourceUrl.replace(/^http:\/\//,'https://'),['www.loc.gov','loc.gov']) : p.sourceUrl;
    if (!sourceUrl) return [];
    const photo = archivePhoto(provider,{...p,sourceUrl,...(recordId?{recordedSourceItem:true}:null)},result,id,original);
    if (original) original.evidence = photo.evidence;
    if (original && provider==='commons' && image.width>0 && image.height>0) original.expectedDimensions=[Number(image.width),Number(image.height)];
    return [photo];
  });
  const next = provider === 'commons'
    ? (Number.isInteger(data.continue?.gsroffset) ? {gsroffset:data.continue.gsroffset} : null)
    : provider === 'loc' ? (Number(data.pagination?.total) > page || Boolean(data.pagination?.next) ? page+1 : null)
      : (Number(data.pagination?.total_pages) > page ? page+1 : null);
  return {items, next:recordId?null:next};
}

async function openverseSearch(task, {signal, fetchImpl}) {
  const url = new URL('https://api.openverse.org/v1/images/');
  url.search = new URLSearchParams({q:task.query,page:String(task.page),page_size:'12'});
  const result = await jsonPage(url,[url.hostname],signal,fetchImpl);
  shape(Array.isArray(result.data?.results),'ARCHIVE_SCHEMA_UNVERIFIED');
  const items = result.data.results.slice(0,12).flatMap(p=>{
    const sourceUrl = safePhotoReference(p.foreign_landing_url);
    if (!sourceUrl || typeof p.id !== 'string') return [];
    // A search listing is a lead. Its hosted thumbnail and asserted license
    // cannot authorize downloading the underlying photographer's file.
    return [archivePhoto('openverse',{id:'openverse:'+p.id,title:short(p.title,240),creator:short(p.creator,200),sourceUrl,
      previewUrl:hostedUrl(p.thumbnail,['api.openverse.org']),rightsLabel:p.license ? 'Search index reports '+short(p.license,100) : ''},result,p.id)];
  });
  return {items, next:result.data.page_count>task.page ? task.page+1 : null};
}

async function publisherSearch(task, {plan, signal, readPage}) {
  const capture = await readPage(task.url, {accept:'text/html,application/xhtml+xml',maxBytes:2_000_000,signal,timeoutMs:11000});
  shape(['text/html','application/xhtml+xml'].includes(capture.contentType),'SOURCE_NOT_HTML');
  const page = capture.transport.finalUrl;
  shape(supportedProjectPage(page),'SOURCE_NOT_BOUND');
  const html = capture.bytes.toString('utf8');
  const digest = photoHash(capture.bytes);
  const {images,coverage} = inspectPhotoSourceWindow(html,page,{subject:plan.subject},{offset:task.cursor || 0,includeOriginals:true});
  const items = images.filter(img=>!img.isCover).map(img=>{
    const id = 'publisher:'+photoHash(sourcePageKey(task.url)+'|'+sourcePageKey(img.url)).slice(0,32);
    const evidence={url:page,sha256:digest,basis:'captured_individual_source_image',parserVersion:coverage.parserVersion,referenceIndex:img.referenceIndex};
    const url=fullSizeUrl(img.originalLink);
    return {
      id,provider:'publisher',providerId:id,title:short(img.caption,240)||'Source photograph reference',
      creator:short(img.creator || img.imageMetadata?.creatorReported,200), creatorBasis:img.creatorBasis,
      sourceCredit:short(img.credit||img.imageMetadata?.creditReported,400),copyrightHolder:short(img.copyrightHolder||img.imageMetadata?.copyrightHolderReported,200),
      licenseUrl:safePhotoReference(img.imageMetadata?.licenseReportedUrl),rightsLabel:'',
      description:short(img.caption),sourceCaptionBasis:img.captionBasis,sourceUrl:task.url,previewUrl:img.url,fileUrl:url,
      referenceVariants:img.referenceVariants,sourceRelation:img.relation,materialType:img.materialType,
      date:img.years?.join(', '),dateContext:img.dateContext,sourceYears:img.years,sourceResearchLinks:img.researchLinks,
      width:img.reportedWidth,height:img.reportedHeight,evidence,
      original:url?{url,basis:'publisher_linked_full_size',provider:'publisher',evidence}:null,
    };
  });
  const trails = projectSourceTrails(html,page,plan.identity,items).filter(t=>t.readerSupported).slice(0,3);
  return {items, trails, next:coverage.nextOffset ?? null, captured:{url:page,sha256:digest,coverage}};
}

export function photojournalPage(value) {
  const url=hostedUrl(value,['science.nasa.gov','photojournal.jpl.nasa.gov']);
  if (!url) return '';
  const parsed=new URL(url);
  if (parsed.search) return '';
  if (parsed.hostname==='photojournal.jpl.nasa.gov') return /^\/catalog\/PIA\d{5}\/?$/.test(parsed.pathname)?url:'';
  return /^\/(?:photojournal|resource)\/[a-z0-9-]+\/?$/.test(parsed.pathname)?url:'';
}

async function photojournalSearch(task,{signal,fetchImpl}) {
  const source=photojournalPage(task.url || jplRecord(task.recordId));
  requireThat(source,'SOURCE_NOT_BOUND','Use an exact Photojournal record.');
  const capture=await catalogueRead(source,{hosts:['science.nasa.gov','photojournal.jpl.nasa.gov'],accept:'text/html',
    maxBytes:MAX_JSON,signal,fetchImpl,redirectTo:next=>new URL(next).hostname==='science.nasa.gov'&&photojournalPage(next)});
  shape(capture.contentType==='text/html','SOURCE_NOT_HTML');
  const html=capture.bytes.toString('utf8');
  const body=html.match(/<main\b[^>]*>([\s\S]+?)<\/main>/i)?.[1]||html;
  const title=short(body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1],240);
  const article=readableSourceText(body);
  const afterTitle=article.slice(Math.max(0,article.indexOf(title)+title.length));
  const header=afterTitle.slice(0,800);
  const label=header.match(/\bPIA Number\s*:?\s*(PIA\d{5})\b/i);
  const masthead=header.match(/\b(PIA\d{5})\s+Credits?\s*:/i);
  const id=(label||masthead)?.[1]?.toUpperCase();
  if (!id || !title || (task.recordId && task.recordId!==id)) return {items:[],next:null};
  const record=capture.transport.finalUrl,proof=photoHash(capture.bytes);
  const downloadBlock=(body.split(/<h[2-4]\b[^>]*>(?:\s|<[^>]+>)*Downloads(?:\s|<[^>]+>)*<\/h[2-4]>/i)[1]||'')
    .split(/<h[2-4]\b[^>]*>\s*Description\s*<\/h[2-4]>|<footer\b/i)[0].slice(0,90_000);
  const exactRecordFile=url=>{
    const path=new URL(url).pathname;
    return new RegExp('(?:/|[-_])'+id+'(?:-orig(?:inal)?)?\\.(?:jpe?g|tiff?)$','i').test(path);
  };
  const links=[...(downloadBlock || body).matchAll(/\bhref\s*=\s*["']([^"']+)["']/gi)].map(match=>{
    const url=hostedUrl(fullSizeUrl(match[1].replaceAll('&amp;','&')),ARCHIVE_IMAGE_HOSTS.nasa);
    const snippet=readableSourceText(downloadBlock.slice(match.index,match.index+2200));
    const size=snippet.match(/\bTIFF\s*\(([\d.]+)\s*MB\)/i);
    return {url,tiffWithinBudget:Boolean(size)&&Number(size[1])<19};
  }).filter(link=>link.url);
  // A same-record JPEG in the official Downloads section is a public
  // archive rendition. An annotations variant keeps its own path and ID.
  const variant=/annotat|brightened|enhanced|sneak preview/i.test(title);
  const eligible=links.filter(({url})=>variant
    ? Boolean(downloadBlock)&&/annotat|brightened|enhanced|sneak/i.test(new URL(url).pathname)
    : exactRecordFile(url));
  const tiff=eligible.find(({url,tiffWithinBudget})=>tiffWithinBudget&&/\.tiff?$/i.test(new URL(url).pathname));
  const jpeg=eligible.find(({url})=>/\.jpe?g$/i.test(new URL(url).pathname));
  const originalUrl=(tiff||jpeg)?.url||'';
  const date=header.match(/\bImage Addition Date\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})\b/i)?.[1]||
    header.match(/\b(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, (?:19|20)\d{2}\b/)?.[0];
  const parsedDate=Date.parse(date||'');
  const providerId=variant?id+':'+photoHash(record).slice(0,12):id;
  const photo=archivePhoto('nasa',{
    id:'nasa:'+providerId,title,creator:header.match(/\bCredits?\s*:\s*(.{2,150}?)\s+Image Addition Date\b/i)?.[1]||
      header.match(/\bCredit\s*:?\s*(.{2,150}?)\s+PIA Number\b/i)?.[1]||'',
    description:article.slice(Math.max(0,article.indexOf(title)),Math.max(0,article.indexOf(title))+3000),
    date:Number.isFinite(parsedDate)?new Date(parsedDate).toISOString().slice(0,10):'',dateBasis:'archive_record_date',
    sourceUrl:record,previewUrl:'',rightsLabel:'Photojournal archive. Check the item credit and usage terms.',
  },{transport:capture.transport,sha256:proof},providerId);
  photo.original=archiveAsset('nasa',photo,originalUrl,'catalogue_full_size');
  photo.fileUrl=photo.original?.url||'';
  return {items:[photo],next:null,captured:{url:record,sha256:proof}};
}

async function nasaOriginal(photo, {signal, fetchImpl}) {
  const id = photo.providerId;
  if (id.includes(':')) return null;
  let result;
  try { result=await jsonPage('https://images-api.nasa.gov/asset/'+encodeURIComponent(id),['images-api.nasa.gov'],signal,fetchImpl); }
  catch (error) { if (error.message!=='ARCHIVE_HTTP_404' || !isPIA(id)) throw error; }
  if (result) {
    const entries=result.data?.collection?.items;
    shape(Array.isArray(entries),'ARCHIVE_SCHEMA_UNVERIFIED');
    const urls=entries.map(item=>hostedUrl(fullSizeUrl(item.href),ARCHIVE_IMAGE_HOSTS.nasa)).filter(Boolean);
    const originalUrl=urls.find(url=>/~orig\.(?:jpe?g|png|webp)$/i.test(new URL(url).pathname)) ||
      urls.find(url=>/~orig\.tiff?$/i.test(new URL(url).pathname));
    if (originalUrl) return archiveAsset('nasa',{evidence:{url:result.transport.finalUrl,sha256:result.sha256,providerId:id,basis:'archive_original_manifest'}},originalUrl,'catalogue_original');
  }
  if (!isPIA(id)) return null;
  const record=await photojournalSearch({recordId:id},{signal,fetchImpl});
  return record.items[0]?.original||null;
}

async function locOriginal(photo, {signal, fetchImpl}) {
  const record = hostedUrl(photo.sourceUrl,['www.loc.gov','loc.gov']);
  if (!record) return null;
  const id = new URL(record).pathname.match(/(?:^|\/)item\/([\w-]+)\/?$/)?.[1];
  if (!id) return null;
  const result=await jsonPage('https://www.loc.gov/item/'+encodeURIComponent(id)+'/?fo=json',['www.loc.gov'],signal,fetchImpl);
  const files=(result.data?.resources || []).flatMap(resource=>Array.isArray(resource.files)?resource.files.flat(2):[]);
  const originals=files.filter(file=>hostedUrl(file?.url,ARCHIVE_IMAGE_HOSTS.loc) &&
    (ORIGINAL_TYPES.includes(file.mimetype)||/\.(?:jpe?g|tiff?|png|webp)$/i.test(new URL(file.url).pathname)) &&
    /\/master\//.test(new URL(file.url).pathname));
  const ranked=originals.sort((a,b)=>(b.width||0)*(b.height||0)-(a.width||0)*(a.height||0));
  const original=archiveAsset('loc',{evidence:{url:result.transport.finalUrl,sha256:result.sha256,providerId:id,basis:'archive_master_file_list'}},ranked[0]?.url,'catalogue_original');
  if (original && ranked[0].width>0 && ranked[0].height>0) original.expectedDimensions=[Number(ranked[0].width),Number(ranked[0].height)];
  return original;
}

export function photoAdapters({fetchImpl=fetch, readPage=readPublicSource}={}) {
  const options = signal=>({fetchImpl,signal,readPage});
  return {
    search(task,plan,signal) {
      if (task.provider==='publisher') return publisherSearch(task,{...options(signal),plan});
      if (task.provider==='jpl') return photojournalSearch(task,options(signal));
      if (task.provider==='nasa') return nasaSearch(task,options(signal));
      if (task.provider==='openverse') return openverseSearch(task,options(signal));
      requireThat(ARCHIVE_SEARCH.has(task.provider),'UNKNOWN_PHOTO_SOURCE','The search source is unavailable.');
      return archiveSearch(task,options(signal));
    },
    async download(photo, signal) {
      const original = photo.original || await ({
        nasa:nasaOriginal,loc:locOriginal,
      }[photo.provider]?.(photo,options(signal)));
      requireThat(original?.url,'SOURCE_ORIGINAL_UNAVAILABLE','The source did not offer an accessible original.');
      const url=original.provider==='publisher'?safePhotoReference(original.url):hostedUrl(original.url,ARCHIVE_IMAGE_HOSTS[original.provider]);
      requireThat(url && original.evidence?.sha256,'SOURCE_NOT_BOUND','The original must be bound to captured source evidence.');
      const result=await readPage(url,{signal,accept:ORIGINAL_TYPES.join(','),maxBytes:20_000_000,timeoutMs:15000,sameHostRedirects:false,maxRedirects:0});
      requireThat(ORIGINAL_TYPES.includes(result.contentType),'INVALID_PREVIEW_TYPE','The original link did not return a supported still image.');
      return {...result, original};
    },
  };
}
