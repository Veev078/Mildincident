import {esc,external,storyUrl} from './components.js';
const sources={project:'Original project page',commons:'Wikimedia Commons',loc:'Library of Congress',aic:'Art Institute of Chicago'};
const directions={best:'Find the best ones',series:'More from this project',archive:'Rarer finds',candid:'More candid',striking:'Visually striking',behind:'Behind the scenes',surprise:'Surprise me',context:'Broader context',custom:'My own direction'};
export function photoRequestPanel(story,state={},archiveButton='',{compact=false,detailsOnly=false}={}){
 const requests=story.photoRequests||[],p=requests[0],busy=state.photoSearchBusy?.[story.id],identity=story.photography?.identity,choice=state.photoDirections?.[story.id]||'best';
 const captureId=story.draftRecovery?.sourceJobId||story.engineJobId;
 const stale=p&&(p.sourceRevision!==story.revision||p.workingVersion!==(story.localDraft?.version||0));
 const original=p?.failedSourceUrl||p?.plan?.sourceUrl||story.recordedProjectLinks?.[0]?.url||identity?.sourceUrls?.[0]||'';
 const unresolved=p&&['fetching','uncertain'].includes(p.state);
 const disabled=busy||story.localDraft?.stale||unresolved,disconnected=p?.source==='project'&&p.sourceReaderAvailable===false&&p.plan?.route==='source_assisted';
 const actionStatus=busy?'Finding photographs…':story.localDraft?.stale?'Review the source changes before searching.':unresolved?'Check the previous search outcome before starting another.':disconnected?'The original sources need a connection. Your saved photographs and edits remain available.':'Your selection stays in place. No AI charge.';
 if(compact)return `<section class="photo-search-strip" aria-label="Find photographs"><div class="photo-search-actions"><button class="button button-dark photo-find-primary" data-photo-discover="${esc(story.id)}" ${disabled||disconnected?'disabled':''}>${busy?'Finding photographs…':'Find more photos'}</button><details class="photo-search-options"><summary>Search options</summary><label class="field">Look for<select data-photo-direction="${esc(story.id)}" ${disabled?'disabled':''}>${Object.entries(directions).map(([id,label])=>`<option value="${id}" ${choice===id?'selected':''}>${label}</option>`).join('')}</select></label>${choice==='custom'?`<label class="field">Your direction<input data-photo-custom="${esc(story.id)}" maxlength="300" value="${esc(state.photoCustom?.[story.id]||'')}"></label>`:''}</details><button class="small-button" data-curation-open="${esc(story.id)}">Suggest cover & slides</button></div><p class="small muted" id="photo-action-status-${esc(story.id)}" role="status">${busy?'Reading project sources and saving photographs. Your selection stays in place.':p?photoOutcome(p):'Search the story’s original sources. Your selection stays in place.'}</p>${p?.state==='unavailable'&&!disabled&&!disconnected?`<button class="text-button" data-photo-recheck="${esc(story.id)}">Recheck failed search</button>`:''}<details class="photo-source-receipt"><summary>${unresolved?'Previous search needs checking':'Sources & search history'}</summary>${photoRequestPanel(story,state,archiveButton,{detailsOnly:true})}</details></section>`;
 return `<section class="photo-request-panel" aria-label="Find photographs for this story">
 ${detailsOnly?'':` <div class="photo-discovery-main"><div><p class="eyebrow">Source-led search</p><h3>${esc(identity?.series||identity?.project||identity?.photographer||'Find your next photograph')}</h3></div></div>
 <div class="photo-action-stack"><div class="photo-direction-row"><label class="field">Look for<select data-photo-direction="${esc(story.id)}" aria-label="Photographic search direction" ${disabled?'disabled':''}>${Object.entries(directions).map(([id,label])=>`<option value="${id}" ${choice===id?'selected':''}>${label}</option>`).join('')}</select></label>${choice==='custom'?`<label class="field photo-custom-field">Your direction<input data-photo-custom="${esc(story.id)}" aria-label="Custom photographic search direction" maxlength="300" value="${esc(state.photoCustom?.[story.id]||'')}" placeholder="e.g. backstage frames from this project"></label>`:''}</div><button class="button button-dark photo-find-primary" data-photo-discover="${esc(story.id)}" aria-describedby="photo-action-status-${esc(story.id)}" ${disabled||disconnected?'disabled':''}>${busy?'Finding photographs…':'Find more photos'}</button></div>
 <p class="small muted photo-action-status" id="photo-action-status-${esc(story.id)}" role="status">${esc(actionStatus)}</p>
`}
 ${p?`<div class="photo-request-review photo-result-note" role="status"><strong>${photoOutcome(p)}</strong>${photoProgressionNote(p)}<p class="small">${p.state==='complete'?esc(photoAcquisitionNote(p)):esc(p.message||'The source request could not be completed. Your saved photographs are unchanged.')}</p>${p.state==='unavailable'?`<p>${external(original,'Open original source')} · <a class="text-link" href="${storyUrl(story.id,'overview')}">Keep editing the story →</a></p>`:''}${p.state==='uncertain'&&p.plan?.version===2?`<button class="small-button" data-photo-close="${esc(p.id)}" data-story="${esc(story.id)}">Close interrupted search</button><p class="small muted">Keep saved results and history. No source request is repeated.</p>`:''}${p.sourceCapture?.basis==='founder_supplied_saved_page'?'<p class="small muted">Imported references. No online retrieval or visual inspection.</p>':''}${p.hasMore?`<button class="small-button" data-photo-more="${esc(p.id)}" data-story="${esc(story.id)}" ${busy?'disabled':''}>Review next page</button>`:''}<details><summary>What was checked?</summary>${p.state==='prepared'&&p.plan?.route!=='source_assisted'?`<button class="button button-light" data-photo-search="${esc(p.id)}" data-story="${esc(story.id)}" ${stale||busy?'disabled':''}>Search ${esc(sources[p.source]||'source')}</button>`:''}<p class="small">${esc(p.message)}</p>${p.state==='complete'?`<p class="small">${p.newPhotoCount??p.photoCount} new references · ${p.duplicateCount||0} repeated · ${p.excludedCount||0} unrelated or unconfirmed references withheld.</p>`:''}<p class="small">Photo retrieval · ${esc(sources[p.source]||'Source')} · ${p.sourceCalls||0} source attempt(s). No AI calls for retrieval.</p>${photoSuppressionNote(p)}${(p.sourceAttempts||[]).map(a=>`<p class="small">${external(a.url,new URL(a.url).hostname)} · ${a.status==='captured'?'page read':esc(a.errorCode||'outcome unknown')}</p>`).join('')}${p.imageAttempts?.length?`<p class="small">${p.imageAttempts.filter(a=>a.networkAttempted).length} image request(s). These downloads perform decoding and duplicate checks, without AI.</p>`:''}${(p.imageAttempts||[]).map(a=>`<p class="small">${external(a.imageUrl,new URL(a.imageUrl).hostname)} · ${esc(photoImageAttemptLabel(a))}${a.errorCode?' · '+esc(a.errorCode):''}</p>`).join('')}${photoVisualNotes(p)}${p.plan?.sourceUrl?external(p.plan.sourceUrl,'Original page'):''}<p class="small">${esc(p.query||'')}</p></details></div>`:''}
 <details class="photo-tools-disclosure" data-remember-disclosure="${esc(story.id+'-photo-tools')}" ${state.openDisclosures?.[story.id+'-photo-tools']?'open':''}><summary>Advanced source tools</summary><label class="small photo-recheck"><input type="checkbox" data-photo-refresh="${esc(story.id)}" ${state.photoRefresh?.[story.id]?'checked':''} ${disabled?'disabled':''}> Recheck previously read sources</label><p class="small muted">Usually we move to another recorded source, or check remaining files from a saved page. Recheck only if a source has changed.</p><p class="small muted photo-source-note">Source references, not visually verified photographs. Check identity and permission.</p> <details class="photo-source-assist"><summary>Have an original article or photographer page?</summary><p class="small">Open the original page in your browser and save it as HTML. Import it here to recover its image references when direct access is blocked. No scripts run or images download.</p><form data-photo-page-import="${esc(story.id)}"><label class="field">Original page URL<input type="url" name="sourceUrl" required maxlength="1400" value="${esc(original)}" placeholder="https://…" ${disabled?'disabled':''}></label><label class="field">Saved page (.html, up to 2 MB)<input type="file" name="pageFile" accept=".html,.htm,text/html" ${disabled?'disabled':''}></label><details><summary>Or paste the page HTML</summary><label class="field">Saved page HTML<textarea name="html" rows="4" maxlength="2000000" ${disabled?'disabled':''}></textarea></label></details><button class="small-button" type="submit" ${disabled?'disabled':''}>Import page references</button><p class="small muted">Source-assisted import, not verified online retrieval. Captions guide relevance; unrelated references stay separate. Rights remain unreviewed.</p></form></details>
 <details class="photo-search-advanced"><summary>Advanced Search</summary><p class="small muted">Choose an archive yourself. Review the query before one request; no AI call.</p><label class="field">Search source<select data-photo-source="${esc(story.id)}" aria-label="Archive for new photograph requests">${Object.entries(sources).filter(([id])=>id!=='project').map(([id,name])=>`<option value="${id}" ${state.photoSources?.[story.id]===id?'selected':''}>${name}</option>`).join('')}</select></label>${archiveButton||'<p class="small muted">Archive continuation needs an existing image reference. The source-led search and saved-page import above also work before you have a photograph.</p>'}${identity?.sourceUrls?.length?`<details class="photo-source-trails"><summary>Original publisher / project trails</summary>${(story.recordedProjectLinks||[]).map(l=>`<p>${external(l.url,l.label)}<span class="small muted"> · recorded project link; destination not yet verified</span></p>`).join('')}${identity.sourceUrls.map(url=>external(url,new URL(url).hostname)).join(' · ')}${!story.recordedProjectLinks?.length&&captureId&&state.workspace?.engine?.configured?`<p><button class="small-button" data-engine-action="evidence" data-request="${esc(captureId)}">Read retained project links</button></p>`:''}</details>`:''}</details>
 ${requests.length>1?`<details class="photo-search-history"><summary>Earlier searches · ${requests.length-1}</summary>${requests.slice(1).map(r=>`<p class="small">${esc(sources[r.source]||'Source')} · ${esc(r.state)} · ${esc(r.query||r.message)}</p>`).join('')}</details>`:''}</details></section>`;
}

export function photoOutcome(p){
 if(p.kind==='gallery')return p.message;
 if(p.state==='prepared'&&p.plan?.route==='source_assisted'&&p.sourceReaderAvailable===false)return 'Source connection needed';
 if(p.state==='complete'&&p.acquisitionSummary){
  const a=p.acquisitionSummary;
  if(count(a.newDecodedPhotographs))return `${count(a.newDecodedPhotographs)} new photograph${count(a.newDecodedPhotographs)===1?'':'s'} saved`;
  if(count(a.decodedExistingReferences))return 'Private copies saved for existing references';
  if(count(a.newReferencesWithoutFiles))return 'New references found — image files still needed';
  if(p.plan?.route==='sources_checked')return 'Recorded sources already checked';
  return 'No additional project photos found';
 }
 if(p.state==='complete'&&p.plan?.route==='sources_checked')return 'Recorded sources already checked';
 if(p.state==='complete'&&p.cachedExistingCount>0&&!p.decodedImageCount)return 'Private copies ready for existing photographs';
 if(p.state==='complete')return p.decodedImageCount>0?'Image files ready to inspect':(p.newPhotoCount??p.photoCount)>0?'New references need visual verification':'No additional project photos found';
 if(p.state==='unavailable'&&p.sourceFailure?.label)return esc(p.sourceFailure.label);
 return ({prepared:'Ready to search',fetching:'Checking project sources…',unavailable:'Source unavailable',review_required:'Saved results need review',uncertain:'Search interrupted — check saved results'})[p.state]||'Request saved';
}

function photoProgressionNote(p){
 const memory=p.sourceProgression||p.plan?.sourceProgression||{};
 const pages=p.sourcePages?.length?p.sourcePages:p.sourceCapture?[p.sourceCapture]:[],states=new Map((memory.states||[]).map(s=>[s.url,s]));
 const progress=[];
 const connections=p.plan?.sourceConnections||[];
 if(connections.length)progress.push(`${connections.length} recorded project source${connections.length===1?' still needs':'s still need'} a source connection. Those pages have not been checked; the project is not exhausted.`);
 for(const page of pages){
  const c=page.coverage;if(!c)continue;
  const total=count(c.referenceCount),start=count(c.extractionOffset??c.offset),retained=count(c.retainedCount),end=Math.min(total,count(c.retainedThrough??c.nextOffset)||start+retained),remaining=Number.isSafeInteger(c.remainingReferenceCount)?Math.max(0,c.remainingReferenceCount):Math.max(0,total-end);
  if(c.extractionComplete===false||c.hasMore===true||c.extractionComplete===undefined&&c.hasMore===undefined&&remaining>0){states.set(page.url,{remainingReferences:remaining,completeScan:false});if(total)progress.push(`Checked ${end} of ${total} references on this page; ${remaining} remain in its saved source evidence.`);}
  else if(c.extractionComplete===true||c.hasMore===false){states.set(page.url,{remainingReferences:0,completeScan:true});if(start&&retained)progress.push(`Finished the saved page’s remaining references (${start+1}–${end} of ${total}).`);}
 }
 const partial=[...states.values()].some(s=>count(s.remainingReferences)>0||s.state==='bounded_scan_no_additions'||s.completeScan===false),reused=memory.reuse?.length;
 const note=p.plan?.route==='sources_checked'?'No page was repeated. Other project sources may still exist.':reused?'Continued from saved source evidence.':memory.states?.length&&!memory.refreshSources?p.sourceCalls>0?'Checked the next recorded project source.':'Used the saved source history to avoid repeating checked pages.':'';
 return (p.sourceProgressIncomplete?'<p class="small">Some sources could not be fully checked. Available image evidence is retained; the uncertain source will not be repeated automatically.</p>':'')+(note?'<p class="small">'+esc(note)+'</p>':'')+progress.slice(0,2).map(line=>'<p class="small muted">'+esc(line)+'</p>').join('')+(partial&&!progress.length?'<p class="small muted">A saved page still has references to check. Find more photos will continue from the saved evidence or another recorded project source.</p>':'');
}
function photoSuppressionNote(p){
 const earlier=(p.sourceProgression||p.plan?.sourceProgression)?.suppressedImageUrls?.length||0;
 return earlier?`<p class="small muted">${earlier} earlier image attempt${earlier===1?' was':'s were'} not repeated. Recheck is available in Advanced source tools for a deliberate new attempt.</p>`:'';
}
function photoImageAttemptLabel(attempt){
 return {decoded:'private image saved',cached_existing:'private copy saved for an existing reference',exact_duplicate:'same image already saved',deferred_previous_attempt:'earlier attempt kept; not requested again',unsupported_host:'image host is not supported',unavailable:'image could not be saved',interrupted:'request interrupted; not repeated',fetching:'retrieving image'}[attempt.status]||attempt.status;
}
const count=value=>Number.isSafeInteger(value)&&value>0?value:0;
function photoAcquisitionNote(p){
 const a=p.acquisitionSummary;if(!a)return `${p.decodedImageCount||0} decoded image files to inspect · ${p.duplicateCount||0} repeated references${p.pixelDuplicateCount?' · '+p.pixelDuplicateCount+' identical files withheld':''}${p.cachedExistingCount?' · '+p.cachedExistingCount+' existing references gained private image copies':''}. Identity and permission still need review.`;
 const n=count(a.newDecodedPhotographs),copies=count(a.decodedExistingReferences),pending=count(a.newReferencesWithoutFiles),repeated=count(a.referenceDuplicates),identical=count(a.exactFileDuplicates),context=count(a.contextReferences);
 const parts=[n?`${n} new project photograph${n===1?'':'s'} privately saved.`:'No new project photographs were saved.'];
 if(copies)parts.push(`${copies} existing reference${copies===1?' now has':'s now have'} a private image copy.`);
 if(pending)parts.push(`${pending} new reference${pending===1?' still needs':'s still need'} an image file.`);
 const duplicates=[];if(repeated)duplicates.push(`${repeated} repeated reference${repeated===1?'':'s'}`);if(identical)duplicates.push(`${identical} identical image file${identical===1?'':'s'} not added again`);if(duplicates.length)parts.push(duplicates.join(' · ')+'.');
 if(context)parts.push(`${context} supporting reference${context===1?'':'s'} kept separate from project photographs.`);
 parts.push('Your selection is unchanged. Identity and permission still need review.');return parts.join(' ');
}
function photoVisualNotes(p){
 return (p.visualReviews||[]).filter(r=>r.result||r.failure).map(r=>r.failure?`<div class="photo-ai-failure"><strong>AI review incomplete</strong><p class="small">${esc(r.failure.message)} Your selection is unchanged.</p>${r.usage?`<p class="small muted">Recorded usage: ${esc(r.usage.input_tokens)} input tokens · ${esc(r.usage.output_tokens)} output tokens. The failed review still used the model.</p>`:''}</div>`:`<details><summary>${r.simulation?'Simulated visual assessment — test only':r.state==='review_required'?'Visual assessment needs review after edits':'AI visual suggestions'}</summary><p class="small">Suggestions only. Your selection and permissions are unchanged.</p>${r.result.images.map((i,n)=>`<p class="small"><strong>Reviewed photograph ${n+1}.</strong> ${esc(i.observations)} ${esc(i.composition)} ${esc(i.carouselPotential)}</p>`).join('')}</details>`).join('');
}

export const gallerySearchActive = receipt => ['queued','running','cancelling'].includes(receipt?.state);
export const galleryReceipt = story => (story?.photoRequests || []).find(request=>request.kind==='gallery'&&gallerySearchActive(request)) ||
  (story?.photoRequests || []).find(request=>request.kind==='gallery');

export function sourceFailureLabel(code) {
 if (/_(?:401|403|451)$/.test(code)) return 'Source blocks direct access';
 if (/_429$|^SOURCE_COOLDOWN$/.test(code)) return 'Source is temporarily limiting requests';
 if (/_404$|^SOURCE_ORIGINAL_UNAVAILABLE$/.test(code)) return 'Original file unavailable';
 if (/^INVALID_PREVIEW_|^SOURCE_(?:IMAGE_)?TOO_LARGE$/.test(code)) return 'Source file could not be used';
 if (/^PHOTO_STORAGE_/.test(code)) return 'Private storage limit reached';
 if (code==='SOURCE_PAGE_CHANGED') return 'The source page changed';
 return 'Source temporarily unavailable';
}

export function gallerySearchPanel(story,state) {
 const job=galleryReceipt(story),id=story.id,active=gallerySearchActive(job),busy=active||state.photoSearchBusy?.[id];
 const choices=state.photoDirections?.[id]||'best',custom=state.photoCustom?.[id]||'',reference=state.photoSearchReferences?.[id]||null;
 const same=job&&job.sourceRevision===story.revision && job.direction===choices && job.custom===(choices==='custom'?custom.trim():'') && job.assetId===reference;
 const next=same&&job.hasMore?job.id:'';
 const galleryState=state.photoUploadState?.[id];
 const sources=job?.sources || [];
 const limited=sources.filter(row=>row.state==='failed'), older=(story.photoRequests||[]).filter(row=>row.kind==='gallery'&&row.id!==job?.id);
 const legacy={...story,photoRequests:(story.photoRequests||[]).filter(row=>row.kind!=='gallery')};
 const status=job?.message || (legacy.photoRequests[0]?photoOutcome(legacy.photoRequests[0]):'Search archives and sources for this story.');
 const anchors=story.media.filter(asset=>asset.localPreview).slice(0,24);
 const fileInput='photo-upload-'+id;
 const uploadLabel=galleryState?.busy?'Uploading photographs…':'Upload originals';
 return `<section class="photo-search-strip" aria-label="Find photographs">
  <div class="photo-search-actions">
   <button class="button button-dark photo-find-primary" data-photo-discover="${esc(id)}" data-gallery-search data-parent="${esc(next)}" ${busy?'disabled':''}>${busy?'Finding photographs…':'Find more photos'}</button>
   <button class="button button-light" type="button" data-photo-upload-pick="${esc(id)}" ${galleryState?.busy?'disabled':''}>${uploadLabel}</button>
   <input type="file" multiple id="${esc(fileInput)}" data-photo-upload-files="${esc(id)}" accept="image/jpeg,image/png,image/webp,image/tiff,.tif,.tiff" hidden>
   <details class="photo-search-options" data-remember-disclosure="${esc(id+'-gallery-options')}"><summary>Search options</summary>
    <label class="field">Look for<select data-photo-direction="${esc(id)}" ${busy?'disabled':''}>${Object.entries(directions).map(([key,label])=>`<option value="${key}" ${choices===key?'selected':''}>${label}</option>`).join('')}</select></label>
    ${choices==='custom'?`<label class="field">Search direction<input data-photo-custom="${esc(id)}" maxlength="300" value="${esc(custom)}" ${busy?'disabled':''}></label>`:''}
    ${anchors.length?`<label class="field">Use a saved photograph as context<select data-photo-search-reference="${esc(id)}" ${busy?'disabled':''}><option value="">Story context only</option>${anchors.map(asset=>`<option value="${esc(asset.id)}" ${reference===asset.id?'selected':''}>${esc(asset.title)}</option>`).join('')}</select></label><p class="small muted">Uses the photograph’s filename, caption, credit and source where available.</p>`:''}
   </details>
   <button class="small-button" data-curation-open="${esc(id)}">Suggest cover & slides</button>
  </div>
  <p class="small muted" id="photo-action-status-${esc(id)}" role="status">${esc(state.photoSearchBusy?.[id]&&!active?'Starting photo search…':status)}</p>
  ${active ? `<button class="text-button" data-photo-job-action="cancel" data-job="${esc(job.id)}" data-story="${esc(id)}" ${job.state==='cancelling'?'disabled':''}>Stop search</button>` :
    job?.canResume ? `<button class="text-button" data-photo-job-action="resume" data-job="${esc(job.id)}" data-story="${esc(id)}" ${busy?'disabled':''}>${job.state==='complete'?'Retry unavailable steps':'Resume search'}</button>` : ''}
  ${limited.some(row=>/_(?:401|403|451)$/.test(row.code))?`<p class="small muted">Some sources block downloads. Open the source in References or upload an original you can access.</p>`:''}
  ${galleryState?.message?`<p class="small" data-photo-upload-status role="status">${esc(galleryState.message)}</p>`:''}
  <details class="photo-source-receipt" data-remember-disclosure="${esc(id+'-gallery-sources')}"><summary>Sources & search history</summary>
   ${job?`<p class="small">${esc(job.query)}</p><ul class="gallery-source-list">${sources.map(row=>`<li class="small">${row.url?external(row.url,row.label):esc(row.label)}${row.query?' · '+esc(row.query):''} · ${row.state==='complete'?`${row.count} new${row.cacheHit?' · saved search':''}`:row.state==='failed'?esc(sourceFailureLabel(row.code)):(row.state==='running'?'checking':'pending')}${row.retryAt?' · retry after '+esc(new Date(row.retryAt).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/New_York',timeZoneName:'short'})):''}</li>`).join('')}</ul>`:''}
   ${older.length?`<details><summary>Earlier searches</summary><ul>${older.map(row=>`<li class="small">${esc(row.query)} · ${esc(row.message)}${row.canResume&&!busy?` <button class="text-button" data-photo-job-action="resume" data-job="${esc(row.id)}" data-story="${esc(id)}">Resume</button>`:''}</li>`).join('')}</ul></details>`:''}
   ${photoRequestPanel(legacy,state,'',{detailsOnly:true})}
  </details>
 </section>`;
}
