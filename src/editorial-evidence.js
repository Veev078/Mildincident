import {recordedSourceEvidence,providerWebSearchUsage,attributionReviewSignals} from './source-evidence.js';
import {createHash} from 'node:crypto';
import {requireThat} from './errors.js';
import {safePhotoReference} from './n8n/photo-url-guard.js';
import {storyPhotoIdentity,recordedProjectTrails} from './photography/story-intelligence.js';

/** Self-contained for the n8n Code sandbox. Metadata matching never implies pixel review or rights. */
export function photoEvidenceTools(publicReference) {
  const decode=value=>String(value||'').replace(/&(?:amp|quot|apos|lt|gt|nbsp|copy|ndash|mdash);|&#(?:x[0-9a-f]+|[0-9]+);/gi,entity=>{
    const named={'&amp;':'&','&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>','&nbsp;':' ','&copy;':'©','&ndash;':'–','&mdash;':'—'};
    if(named[entity.toLowerCase()]!==undefined)return named[entity.toLowerCase()];
    const hex=/^&#x/i.test(entity);const n=parseInt(entity.slice(hex?3:2,-1),hex?16:10);return n>31&&n<=0x10ffff?String.fromCodePoint(n):'';
  });
  const attrs=tag=>{const out={};for(const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g))out[m[1].toLowerCase()]=decode(m[2]??m[3]??m[4]??'');return out;};
  const resolve=(value,page)=>{const raw=decode(value).trim();if(!raw)return '';if(raw.startsWith('//'))return publicReference('https:'+raw);if(/^https:\/\//i.test(raw))return publicReference(raw);
    if(/^[a-z][a-z0-9+.-]*:/i.test(raw)||raw.startsWith('#')||raw.startsWith('?'))return '';
    const match=page.match(/^(https:\/\/[^/?#]+)(\/[^?#]*)?/i);if(!match)return '';
    const path=raw.startsWith('/')?raw:(match[2]||'/').replace(/[^/]*$/,'')+raw;const segments=[];for(const part of path.split('/')){if(part==='..'){segments.pop();continue;}if(part&&part!=='.')segments.push(part);}return publicReference(match[1]+'/'+segments.join('/'));
  };
  const tokens=value=>[...new Set(String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(x=>x.length>=3&&!/^\d+$/.test(x)))];
  const stop=new Set(['the','and','for','who','was','its','his','her','new','one','not','photograph','photography','photographer','photo','image','images','original','around','story','about','with','from','this','that','their','film','cinema','fashion','look','archive','collection','preview']);
  const fileKey=url=>{const clean=url.split('#')[0];const question=clean.indexOf('?');const base=(question<0?clean:clean.slice(0,question)).replace(/\/_gallery_\d+\//g,'/_gallery_variant/');
    const query=question<0?[]:clean.slice(question+1).split('&').filter(part=>{let key;try{key=decodeURIComponent(part.split('=')[0]).toLowerCase();}catch{return true;}return !['w','width','h','height','fit','crop','quality','q','format','auto','dpr'].includes(key);}).sort();return base+(query.length?'?'+query.join('&'):'');};
  const hash=value=>{let h=2166136261;for(let i=0;i<value.length;i++){h^=value.charCodeAt(i);h=Math.imul(h,16777619)>>>0;}return h.toString(36);};
  function inspect(html,page,story={},options={}) {
    if(typeof html!=='string'||html.length>2500000||!publicReference(page))return [];
    const offset=options.offset??0;if(!Number.isSafeInteger(offset)||offset<0||offset>10000)return [];
    const candidates=new Map();const body=html.slice(0,300000).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<!--[\s\S]*?-->/g,' ');
    const captionText=value=>decode(String(value||'').replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim().slice(0,2000);
    const figures=[...body.matchAll(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi)].slice(0,260).map(m=>({start:m.index,end:m.index+m[0].length,html:m[0],images:[...m[0].matchAll(/<img\b/gi)].length,caption:captionText((m[0].match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i)||[])[1]||'')}));
    // Legacy publisher galleries use a single-image WordPress caption container.
    // Never borrow a shared page caption or neighboring project's description.
    for(const m of [...body.matchAll(/<div\b[^>]*class=["'][^"']*\bwp-caption\b[^"']*["'][^>]*>[\s\S]*?<\/div>/gi)].slice(0,260)){
      if([...m[0].matchAll(/<img\b/gi)].length!==1)continue;
      const caption=(m[0].match(/<p\b[^>]*class=["'][^"']*\bwp-caption-text\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)||[])[1];
      if(caption)figures.push({start:m.index,end:m.index+m[0].length,html:m[0],images:1,caption:captionText(caption)});
    }
    // This observed publisher uses adjacent image paragraphs and short italic
    // captions, including Hase's sketch. Bind at most two contiguous project
    // images to their explicit following caption; never borrow article prose.
    if(/^https:\/\/(?:www\.)?windowseat\.ph\/giant-pink-bunny-in-italy\/?$/.test(page)){
      const paragraphs=[...body.matchAll(/<p\b[^>]*>[\s\S]*?<\/p>/gi)];
      for(let i=1;i<paragraphs.length;i++){
        const current=paragraphs[i],caption=captionText(current[0]);if(/<img\b/i.test(current[0])||caption.length>180||!(/^(?:During construction|Original sketch|Hase during winter|Rabbit|Rosa Hase)\b/i.test(caption)||/^(?:19|20)\d{2}$/.test(caption)))continue;
        let start=i,images=0;
        for(let j=i-1;j>=0&&i-j<=2;j--){const p=paragraphs[j],between=body.slice(p.index+p[0].length,paragraphs[j+1].index).replace(/<\/?(?:div|span|br)\b[^>]*>/gi,'').trim(),n=[...p[0].matchAll(/<img\b/gi)].length;if(between||n!==1||!/gelitin\.net\/cache\/projects\/hase\//i.test(p[0]))break;start=j;images+=n;}
        if(images)figures.push({start:paragraphs[start].index,end:current.index+current[0].length,html:body.slice(paragraphs[start].index,current.index+current[0].length),images,caption,captionGroup:true});
      }
    }
    const referencedCaptions=new Map();for(const m of [...body.matchAll(/<(figcaption|p|span)\b([^>]*)>([\s\S]*?)<\/\1>/gi)].slice(0,500)){const a=attrs(m[2]);if(a.id)referencedCaptions.set(a.id,captionText(m[3]));}
    const imageReference=value=>{const url=resolve(value,page);return url&&!/\/(?:logo|favicon|avatar|icon|sprite|pixel|spinner|placeholder|no-image|image-not-found|default-image|blank|transparent|spacer|loading)[._/-]/i.test(url)&&!/\.svg(?:[?#]|$)/i.test(url)?url:'';};
    const add=(url,caption,isCover,width,height,captionBasis='image_alt',researchLinks=[],imageMetadata={},variants=[],originalLink='')=>{url=imageReference(url);if(!url)return;
      const key=fileKey(url);const previous=candidates.get(key);const referenceVariants=[...new Set([...(previous?.referenceVariants||[]),url,...variants.map(imageReference).filter(Boolean)])].slice(0,24);if(previous&&!previous.isCover){if(!previous.caption&&caption){previous.caption=String(caption).slice(0,2000);previous.captionBasis=captionBasis;previous.researchLinks=researchLinks;}if(imageMetadata.basis&&!previous.imageMetadata?.basis)previous.imageMetadata=imageMetadata;if(options.includeOriginals&&originalLink)previous.originalLink=imageReference(originalLink);previous.referenceVariants=referenceVariants;previous.duplicateBasis=referenceVariants.length>1?'source_file_reference_variant':'none';return;}
      candidates.set(key,{url,referenceVariants,duplicateBasis:referenceVariants.length>1?'source_file_reference_variant':'none',sameImageVerified:false,caption:String(caption||'').trim().slice(0,2000),captionBasis,researchLinks,isCover,reportedWidth:width||null,reportedHeight:height||null,imageMetadata,...(options.includeOriginals&&originalLink?{originalLink:imageReference(originalLink)}:{})});};
    // Structured captions must belong to an individual ImageObject, never an article headline/byline.
    const visit=(value,depth=0)=>{if(!value||typeof value!=='object'||depth>6)return;if(Array.isArray(value)){for(const x of value.slice(0,80))visit(x,depth+1);return;}
      if((Array.isArray(value['@type'])?value['@type']:[value['@type']]).some(type=>typeof type==='string'&&/(?:^|\/)ImageObject$/.test(type))){const caption=typeof value.caption==='string'?value.caption:typeof value.description==='string'?value.description:'';const width=Number(value.width?.value??value.width)||0,height=Number(value.height?.value??value.height)||0;const person=v=>typeof v==='string'?captionText(v).slice(0,200):v&&typeof v.name==='string'?captionText(v.name).slice(0,200):'';const imageMetadata={creatorReported:person(value.creator),copyrightHolderReported:person(value.copyrightHolder),creditReported:typeof value.creditText==='string'?captionText(value.creditText).slice(0,500):'',licenseReportedUrl:typeof value.license==='string'?resolve(value.license,page):'',basis:'individual_image_object',rightsGranted:false,attributionVerified:false};add(value.contentUrl||value.url,caption,false,width,height,caption?'structured_image_caption':'missing',[],imageMetadata);}
      for(const key of ['@graph','image','associatedMedia','hasPart','mainEntity'])visit(value[key],depth+1);
    };
    for(const script of html.slice(0,300000).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){if(!/application\/ld\+json/i.test(attrs(script[1]).type||''))continue;try{visit(JSON.parse(script[2]));}catch{/* Malformed structured metadata is not source evidence. */}}
    for(const tag of [...body.matchAll(/<meta\b[^>]*>/gi)].slice(0,250)){const a=attrs(tag[0]);if(['og:image','og:image:secure_url','twitter:image','twitter:image:src'].includes((a.property||a.name||'').toLowerCase()))add(a.content,'Page cover / social preview',true);}
    // A comma inside a CDN URL (for example auto=format,compress) is not a
    // srcset separator. Prefer declared widths while retaining the exact
    // variants on the same img element for later native-reference matching.
    const responsiveSources=value=>{const raw=String(value||'').trim(),items=[...raw.matchAll(/(?:^|,\s*)(\S+)\s+(\d+(?:\.\d+)?)(w|x)(?=\s*(?:,|$))/g)].map(m=>({url:m[1],width:Number(m[2])*(m[3]==='x'?100:1)}));if(!items.length&&raw&&!/\s/.test(raw))items.push({url:raw,width:0});return items.filter(x=>resolve(x.url,page)).sort((a,b)=>b.width-a.width);};
    const bestResponsive=value=>responsiveSources(value)[0]?.url;
    const pictures=[...body.matchAll(/<picture\b[^>]*>[\s\S]*?<\/picture>/gi)].slice(0,260).map(m=>({start:m.index,end:m.index+m[0].length,html:m[0]}));
    const imageTags=[...body.matchAll(/<img\b[^>]*>/gi)];
    for(const tag of imageTags.slice(0,260)){
      const a=attrs(tag[0]);const figure=figures.find(f=>tag.index>=f.start&&tag.index<f.end);let picture='';
      const ownPicture=pictures.find(p=>tag.index>=p.start&&tag.index<p.end);
      if(ownPicture||figure?.images===1){const source=[...(ownPicture?.html||figure.html).matchAll(/<source\b[^>]*>/gi)].map(m=>attrs(m[0])).find(s=>!s.type||/^image\/(jpeg|png|webp)$/i.test(s.type));if(source)picture=bestResponsive(source.srcset||source['data-srcset']||source['data-lazy-srcset']);}
      const width=parseInt(a.width||'0',10)||0,height=parseInt(a.height||'0',10)||0;
      const responsive=bestResponsive(a.srcset||a['data-srcset']||a['data-lazy-srcset']),lazy=a['data-src']||a['data-image']||a['data-lazy-src']||a['data-original']||a['data-original-src']||a['data-flickity-lazyload-src'];
      const direct=responsive||lazy||(resolve(a.src,page)?a.src:'');
      // Prefer an explicit original-file link enclosing THIS image, never a nearby link.
      const enclosing=body.slice(0,tag.index).match(/<a\b([^>]*)>\s*$/i),linked=enclosing?resolve(attrs(enclosing[1]).href,page):'';
      const original=linked&&/\.(?:jpe?g|png|webp)(?:[?#]|$)/i.test(linked)?linked:'';
      const originalAnchor=enclosing&&(/(?:^|\s)download(?:\s|=|$)/i.test(enclosing[1])||/\b(?:original|full-size|fullsize)\b/i.test(attrs(enclosing[1]).rel||''));
      const originalLink=originalAnchor?linked:resolve(a['data-full-size']||a['data-fullsize']||a['data-original-file'],page);
      const url=original||responsive||lazy||direct||picture;
      if(((width&&width<100)||(height&&height<100))&&!lazy&&!responsive&&!picture)continue;
      const referenced=String(a['aria-describedby']||'').split(/\s+/).map(id=>referencedCaptions.get(id)).filter(Boolean).join(' ');
      const nearby=referenced||(figure?.images===1||figure?.captionGroup?figure.caption:'');const alt=a.alt||a.title||'';
      let caption=alt,basis=a.alt?'image_alt':a.title?'image_title':'missing';
      if(nearby){caption=/^(?:©|copyright|photo(?:graph)?(?: by|:))/i.test(nearby)?[alt,nearby].filter(Boolean).join(' '):nearby;basis=referenced?'linked_caption':figure?.captionGroup?'source_caption_group':'figure_caption';}
      // Follow only explicitly labeled links in this image's single-figure caption, never an article byline or shared gallery caption.
      const researchLinks=[];const captionHtml=figure?.images===1?(figure.html.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i)||[])[1]||'':'';
      for(const link of captionHtml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)){
        const label=captionText(link[2]).slice(0,200),before=captionText(captionHtml.slice(Math.max(0,link.index-160),link.index));
        const kind=/(?:photograph(?:y|s)?|photos?|images?)\s*(?:by|:)\s*$/i.test(before)?'photographer':/(?:from|in|of)\s+(?:the\s+)?(?:series|project|book)\s*[:—-]?\s*$/i.test(before)?'series':null;
        const target=resolve(attrs(link[1]).href,page);if(kind&&target&&label&&researchLinks.length<6)researchLinks.push({kind,label,url:target,basis:'single_figure_caption_link',verified:false});
      }
      add(url,caption,false,width,height,basis,researchLinks,{},[original,a.src,lazy,...responsiveSources(a.srcset||a['data-srcset']||a['data-lazy-srcset']).map(s=>s.url)].filter(Boolean),originalLink);
      if(picture&&resolve(url,page)&&fileKey(resolve(picture,page))===fileKey(resolve(url,page)))add(picture,caption,false,width,height,basis,researchLinks);
    }
    const images=[...candidates.values()];const subject=tokens(story.subject||story.title||'').filter(t=>!stop.has(t));
    const captionTokens=images.map(m=>tokens(m.caption.replace(/©[\s\S]*$/,'')));
    const frequency=new Map(subject.map(t=>[t,captionTokens.filter(ts=>ts.includes(t)).length]));
    const distinctive=subject.filter(t=>(frequency.get(t)||0)>0&&(frequency.get(t)||0)<=Math.max(1,Math.floor(images.length/3)));
    const storyYears=[...new Set(String(story.subject||'').match(/\b(?:18|19|20)\d{2}\b/g)||[])].map(Number);
    const inspected=images.map((m,index)=>{const terms=captionTokens[index];const matched=subject.filter(t=>terms.includes(t));const anchors=distinctive.filter(t=>terms.includes(t));
      const completeSubjectTerms=subject.length>=2&&matched.length===subject.length;
      // A lone surname/shared page keyword is only context. Distinctive one-word works
      // remain eligible, while multiword subjects need at least two image-caption anchors.
      const related=!m.isCover&&(completeSubjectTerms||subject.length===1&&subject[0].length>=6&&matched.length===1||anchors.length>=2);
      const courtesy=(m.caption.match(/(?:Photo(?:graph)?\s*:\s*)?Courtesy\s+[^.]+/i)||[])[0]||'';const credit=(m.caption.match(/©\s*(.+)$/)||[])[1]?.trim().replace(/[.\s]+$/,'')||'';const photographer=(m.caption.match(/\b(?:photograph(?:y|s)?|photos?|images?)\s*(?:by|:)\s*([^©|;]+?)(?=\s+(?:courtesy|copyright)|\.\s|\.$|$)/i)||[])[1]?.trim()||'';
      const explicit=photographer&&!/^(?:courtesy|unknown|not recorded)\b/i.test(photographer)?photographer:'';
      const creator=explicit||m.researchLinks.find(l=>l.kind==='photographer')?.label||'';
      const creatorBasis=creator?'explicit_source_photo_credit':credit?'copyright_holder_only':courtesy?'courtesy_only':'not_recorded';
      const seriesReference=m.researchLinks.find(l=>l.kind==='series')||null;
      const years=[...new Set(m.caption.match(/\b(?:18|19|20)\d{2}\b/g)||[])].map(Number);
      // Material claims must come from this individual image's caption. An
      // article mentioning a book/exhibition cannot classify every frame as a
      // cover or installation, nor does a matching project title make one a
      // photograph from the project itself.
      const materialType=m.isCover?'page_cover':/\b(?:book|publication|catalogue|catalog|zine)\s+(?:(?:front|back)\s+)?(?:cover|jacket)\b|\b(?:cover|jacket)\s+(?:of|for|from)\s+(?:the\s+)?(?:book|publication|catalogue|catalog|zine)\b/i.test(m.caption)?'publication_cover':/\b(?:book|publication|catalogue|catalog|zine)\s+(?:double[- ]page\s+)?spread\b|\b(?:double[- ]page|two[- ]page)\s+(?:book\s+)?spread\b|\b(?:pages?|spreads?)\s+from\s+(?:the\s+)?(?:book|publication|catalogue|catalog|zine)\b/i.test(m.caption)?'publication_spread':/\b(?:installation|exhibition|gallery)\s+(?:view|documentation)\b|\bview\s+of\s+(?:the\s+)?(?:installation|exhibition)\b/i.test(m.caption)?'installation':/croquis|sketch|drawing|costume design/i.test(m.caption)?'design_documentation':'photograph_reference';
      const documentation=['publication_cover','publication_spread','installation'].includes(materialType);
      return {...m,referenceIndex:index,id:`${story.id||'source'}-${m.isCover?'og':'img'}-${hash(page+'|'+m.url)}`,creator,creatorBasis,creatorVerified:false,copyrightHolder:credit,seriesReference,credit:credit?'© '+credit:courtesy,sourceUrl:page,years,storyYears,dateContext:years.length&&storyYears.length&&!years.some(y=>storyYears.includes(y))?'different_year_context':'not_established',
        materialType,materialBasis:'individual_image_caption_not_pixel_inspection',relation:m.isCover?'page_cover':documentation?'context_documentation':related?'subject_caption_match':'context_only',matchedTerms:matched,distinctiveTerms:anchors,matchingBasis:completeSubjectTerms?'complete_subject_terms_in_source_caption':'source_caption_metadata_only',pixelAnalysisPerformed:false,rightsGranted:false};
    });
    // Bound payloads without silently dropping a related frame late in the source page. This is metadata priority, not taste ranking.
    const priority=m=>m.relation==='subject_caption_match'?0:m.isCover?2:1;
    const retained=new Set([...inspected].sort((a,b)=>priority(a)-priority(b)).slice(offset,offset+40));
    const retainedThrough=Math.min(offset+retained.size,images.length),nextOffset=retainedThrough<images.length?retainedThrough:null;
    const captureCoverage={parserVersion:'project-images-v2',scannedCharacters:Math.min(html.length,300000),pageTruncated:html.length>300000,imageTagsFound:imageTags.length,imageTagsConsidered:Math.min(imageTags.length,260),referenceCount:images.length,retainedCount:retained.size,referenceLimit:40,extractionOffset:offset,retainedThrough,nextOffset,remainingReferenceCount:Math.max(0,images.length-retainedThrough),referenceWindowComplete:nextOffset===null,extractionComplete:nextOffset===null&&html.length<=300000&&imageTags.length<=260,completeShootVerified:false,pixelAnalysisPerformed:false};
    if(options.coverage&&typeof options.coverage==='object')Object.assign(options.coverage,captureCoverage);
    return inspected.filter(m=>retained.has(m)).map(m=>({...m,captureCoverage}));
  }
  function inspectWindow(html,page,story={},options={}){const coverage={};return {images:inspect(html,page,story,{...options,coverage}),coverage};}
  return {inspect,inspectWindow,decode};
}

const tools=photoEvidenceTools(safePhotoReference);
export const inspectPhotoSource=(html,url,story,options)=>tools.inspect(html,url,story,options);
export const inspectPhotoSourceWindow=(html,url,story,options)=>tools.inspectWindow(html,url,story,options);
export function readableSourceText(value) {
  return tools.decode(String(value||'').slice(0,2500000).replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<!--[\s\S]*?-->/g,' ').replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim();
}
const nodeItems=(runData,name)=>(runData[name]||[]).flatMap(run=>run.data?.main?.flat()||[]).map(item=>item.json||{});
const digest=value=>createHash('sha256').update(value).digest('hex');

/** Read captured execution evidence, not a new external request. Never return webhook headers or raw workflow data. */
export function captureEditorialEvidence(execution,{workerId,jobId,requestHash,candidate}) {
  requireThat(String(execution.id)===String(candidate.provenance.executionId)&&execution.workflowId===workerId,'INVALID_ENGINE_RESULT','Captured execution does not match the generated result.');
  const data=execution.data?.resultData?.runData||{};
  const dispatch=nodeItems(data,'Validate Development Dispatch')[0];const claim=nodeItems(data,'Verify Development Claim')[0];
  requireThat(dispatch?.job_id===jobId&&claim?.request_hash===requestHash,'INVALID_ENGINE_RESULT','Execution dispatch/content identity does not match the request.');
  const requests=nodeItems(data,'Expand Claims for Link Check').filter(r=>r.url);const responses=nodeItems(data,'Check Source Links');
  const capturedAt=execution.stoppedAt||execution.startedAt;
  const sources=requests.slice(0,10).map((req,index)=>{const response=responses[index]||{};const body=response.body??response.data??'';const text=typeof body==='string'?readableSourceText(body):'';
    const packet=recordedSourceEvidence(response,tools.decode,candidate.claims[req.claim_index]?.claim||'',10000);
    return {...packet,url:safePhotoReference(req.url),claimIndex:req.claim_index,contentHash:digest(text),capturedAt,basis:'recorded_n8n_execution'};});
  if(!requests.length&&candidate.recovery?.mode==='draft_only')for(const packet of candidate.sourceEvidence||[])sources.push({...packet,contentHash:digest(packet.textExcerpt||''),capturedAt:candidate.recovery.sourceCapturedAt,basis:'captured_research_execution',sourceExecutionId:candidate.recovery.sourceExecutionId,humanFactVerification:false});
  const scan=nodeItems(data,'Prepare First-Party Page Scan')[0];const page=nodeItems(data,'Fetch First-Party Page Metadata')[0];
  const rawHtml=page?.body??page?.data??'';const context={id:'DEV-'+jobId,subject:candidate.subject,title:candidate.title};const images=scan?inspectPhotoSource(rawHtml,scan.source_page_url,context):[];
  for(let index=0;index<requests.length;index++){if(sources[index]?.access!=='source_text_captured')continue;const response=responses[index]||{};for(const image of inspectPhotoSource(response.body??response.data??'',requests[index].url,context)){if(!images.some(existing=>existing.url===image.url))images.push(image);}}
  const identity=storyPhotoIdentity({subject:candidate.subject,research:sources.map(s=>({...s,capturedAccess:s.access,capturedTextExcerpt:s.textExcerpt}))}),projectLinks=[];
  for(let index=0;index<requests.length;index++){if(sources[index]?.access!=='source_text_captured')continue;const response=responses[index]||{};for(const trail of recordedProjectTrails(response.body??response.data??'',requests[index].url,identity))if(!projectLinks.some(p=>p.url===trail.url))projectLinks.push(trail);}
  const additionalMedia=[];
  for(const image of images){const existing=candidate.media.find(m=>m.previewUrl===image.url);if(existing)image.assetId=existing.id;
    else if(image.relation==='subject_caption_match'&&additionalMedia.length<Math.max(0,40-candidate.media.length)){image.assetId=image.id;image.additionalSourceReference=true;additionalMedia.push({id:image.id,title:image.caption.slice(0,180)||'Source image reference',creator:image.creator,sourceUrl:image.sourceUrl,previewUrl:image.url,provider:'captured_source_page_image',rightsStatus:'preview_unreviewed',license:'UNKNOWN — source visibility is not publication permission',width:null,height:null});}}

  const models=['Research Candidates','Draft Editorial Concept'].map(name=>{
    const runs=data[name]||[];
    const observations=runs.map(run=>{
      const output=(run.data?.main?.flat()||[]).map(item=>item.json).find(j=>j?.usage||j?.object==='response');
      const provider=output?.usage,metadata=run.metadata?.tokenUsage;
      const valid=(a,b)=>Number.isSafeInteger(a)&&a>=0&&Number.isSafeInteger(b)&&b>=0;
      const measured=valid(provider?.input_tokens,provider?.output_tokens)?{input:provider.input_tokens,output:provider.output_tokens,basis:'provider_response'}:valid(metadata?.inputTokens,metadata?.outputTokens)?{input:metadata.inputTokens,output:metadata.outputTokens,basis:'n8n_execution_metadata'}:null;
      return {measured,search:providerWebSearchUsage(output),responseId:typeof output?.id==='string'?output.id.slice(0,200):null};
    });
    const complete=observations.length>0&&observations.every(o=>o.measured);
    const searchKnown=observations.length>0&&observations.every(o=>o.search.calls!==null);
    const searches={calls:searchKnown?observations.reduce((n,o)=>n+o.search.calls,0):null,basis:observations.length===1?observations[0].search.basis:'per_node_run_records',emitted:observations.length?observations.reduce((n,o)=>n+(o.search.emitted||0),0):null,completed:observations.length?observations.reduce((n,o)=>n+(o.search.completed||0),0):null,incomplete:observations.length?observations.reduce((n,o)=>n+(o.search.incomplete||0),0):null};
    return {node:name,runs:runs.length,inputTokens:complete?observations.reduce((n,o)=>n+o.measured.input,0):null,outputTokens:complete?observations.reduce((n,o)=>n+o.measured.output,0):null,toolCalls:searches.calls,toolExecutionEvidence:searches,responseIds:observations.map(o=>o.responseId).filter(Boolean),usageSource:complete?[...new Set(observations.map(o=>o.measured.basis))].join('+'):'unavailable'};
  });
  const measured=models.filter(m=>m.runs>0);const complete=measured.length>0&&measured.every(m=>m.inputTokens!==null&&m.outputTokens!==null);
  const related=images.filter(m=>m.relation==='subject_caption_match'&&m.assetId);
  const target=candidate.format==='single_image'?1:candidate.targetSlideCount||5;
  const selectionProposal={assetIds:related.slice(0,target).map(m=>m.assetId),basis:'source_caption_metadata_match',requiresHumanVisualReview:true};
  return {executionId:String(execution.id),capturedAt,sources,images,additionalMedia,projectLinks,selectionProposal,usage:{models,inputTokens:complete?measured.reduce((n,m)=>n+m.inputTokens,0):null,outputTokens:complete?measured.reduce((n,m)=>n+m.outputTokens,0):null,price:null,priceVerified:false},fingerprint:digest(JSON.stringify({executionId:execution.id,sourceHashes:sources.map(s=>s.contentHash),images,projectLinks,selectionProposal}))};
}

/** Source-independent writing checks; review signals, not an automatic author-quality score. */
export function captionReviewSignals(caption) {
  const text=String(caption||'');const issues=[];
  if(/for (?:a |the )?(?:younger|wider|modern) audience|the appeal is|target audience/i.test(text))issues.push({code:'AUDIENCE_PITCH_IN_CAPTION',message:'Move audience-positioning language out of the finished caption.'});
  if(/(?:image details and credits|publication permissions)\s+(?:still\s+)?(?:need|require)\s+(?:verification|review).*before (?:production|publication)/i.test(text))issues.push({code:'INTERNAL_NOTE_IN_CAPTION',message:'Move production verification reminders to private production notes.'});
  if(/what makes (?:this|the) (?:image|story) (?:idea|concept) (?:strong|compelling)/i.test(text))issues.push({code:'EDITORIAL_PROCESS_IN_CAPTION',message:'Replace commentary about the story idea with the supported observation itself.'});
  if(!text.trim())issues.push({code:'MISSING_CAPTION',message:'A sourced working caption is still needed.'});
  if([...text].length>2200)issues.push({code:'CAPTION_TOO_LONG',message:'The working caption exceeds the Instagram text limit.'});
  if(/\b(?:tag (?:a|your) friend|share (?:this|it) with|drop (?:a |your )?comment|let us know (?:in|below)|what do you think\??|save this (?:post|for later)|you won.t believe)\b/i.test(text))issues.push({code:'FORCED_ENGAGEMENT_IN_CAPTION',message:'Remove forced engagement or clickbait language; let the supported observation carry the caption.'});
  if(/^(?:step into (?:a|the) world|in (?:a|the) world (?:of|where)|a testament to|delve into|prepare to be amazed)\b/i.test(text.trim()))issues.push({code:'GENERIC_CAPTION_OPENING',message:'Open with a specific sourced observation rather than a generic introduction.'});
  return issues;
}

export function assessEditorialPackage(candidate,evidence) {
  const caption=candidate.captionDraft||'';const issues=[...captionReviewSignals(caption),...attributionReviewSignals({title:candidate.title,hook:candidate.hook,caption},evidence?.sources||candidate.sourceEvidence||[])];
  const unconfirmed=candidate.claims.filter(c=>c.linkStatus!=='live');if(unconfirmed.length)issues.push({code:'UNCONFIRMED_CLAIM_SOURCES',message:`${unconfirmed.length} claim source${unconfirmed.length===1?' is':'s are'} not accessible enough to substantiate here.`});
  const imageEvidence=evidence?.images||candidate.media.map(m=>({assetId:m.id,relation:m.sourceRelation,dateContext:m.dateContext,years:m.sourceYears||[]}));
  const proposedIds=evidence?.selectionProposal.assetIds||candidate.proposedAssetIds||[];
  const scoped=imageEvidence.filter(m=>proposedIds.includes(m.assetId));
  if(scoped.some(m=>m.dateContext==='different_year_context'&&!m.years.every(year=>new RegExp('\\b'+year+'\\b').test(caption))))issues.push({code:'PHOTO_DATE_CONTEXT',message:'The proposed photograph is dated differently from the story subject. State the actual date; do not imply a film still or on-set photograph.'});
  if(scoped.some(m=>m.relation==='page_cover'))issues.push({code:'GENERIC_SOURCE_COVER',message:'A source-page cover is not automatically a suitable story image.'});
  const proposed=proposedIds.length;const target=candidate.format==='single_image'?1:candidate.targetSlideCount||5;
  if(proposed<target)issues.push({code:'INSUFFICIENT_RELATED_PHOTOGRAPHY',message:`Only ${proposed} existing image reference${proposed===1?' matches':'s match'} the subject through source captions; ${target} would be needed for the proposed format.`});
  return {status:issues.length?'needs_research':'ready_for_human_review',issues,factsVerifiedByHuman:false,rightsGranted:false,pixelAnalysisPerformed:false,assessmentBasis:'recorded_text_and_metadata_checks',accessibleSourceCount:evidence?.sources.filter(s=>s.access==='source_text_captured').length??null};
}
