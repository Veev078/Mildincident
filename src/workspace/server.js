import {PostCompletion} from './post-completion.js';
import {photoDesk} from "../photography/story-intelligence.js";
import {recordedPublisherAlternatives} from '../photography/publisher-alternatives.js';
import {editorialDirectionV14,editorialTasteCase} from '../editorial-v14.js';
import {ApprovalRequests} from './approval-requests.js';
import {StudioBufferDrafts} from './buffer-drafts.js';
import {DraftLedger} from '../ledger.js';
import {NativePostTransfers} from './native-post-transfer.js';
import {pipeline} from 'node:stream/promises';
import {buildWorkspace,WORKSPACE_TABLES} from './model.js';
import {photoHash} from '../photography/discovery-plan.js';
import {possibleVariants} from '../photography/fingerprint.js';
import {PhotographyService} from '../photography/service.js';
import {FounderReviewStore,founderFollowUp} from './founder-review.js';
import {PublicationFeeds} from '../discovery/publication-feeds.js';
import {productionDecisions} from './production-decisions.js';
import {validatePacketImport} from '../production-packet-contract.js';
import {prepareProductionPacket} from './production-bridge.js';
import {assessStudioReadiness,imageEvidenceState} from '../editorial-readiness.js';
import {buildSourceSequencePlan,sourceSequenceDraft} from '../editorial-sequence.js';
import {buildEditorialPackage} from '../editorial-package.js';
import {PhotoVisionPilot} from './photo-vision-pilot.js';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDiscoveryDesk } from '../editorial-discovery.js';
import { WorkspaceSource } from './data-source.js';
import { loadEditorialEngineClient } from './editorial-engine-client.js';
import { EditorialEngineService } from './editorial-engine-service.js';
import { developmentCandidateStory } from './development-story.js';
import { LocalResearchStore } from './research-store.js';
import {StudioThemes} from './themes.js';
import {captionGenerationState,captionVersions} from './caption-generation.js';
import {editorialPresetCatalog,resolvePresetRequest} from './editorial-presets.js';
import { LocalDraftStore } from './store.js';
import { HandoffError, requireThat } from '../errors.js';
import { LocalPreviewStore, attachLocalPreviews, MAX_PREVIEW_BYTES, ORIGINAL_IMAGE_TYPES, imageFeedbackProvenance } from './previews.js';

const WEB_ROOT = fileURLToPath(new URL('../../web/', import.meta.url));
const CONTENT_TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value,(key,v)=>key==='captionImprovement'&&v?.version===1?{protocol:'caption_improvement_v1',direction:v.direction,requestId:v.requestId}:key==='authorization'&&v?.maxRuns===1?{maxRuns:1,expiresAt:v.expiresAt}:v));
}

const emptyRecords=()=>Object.fromEntries(Object.keys(WORKSPACE_TABLES).map(key=>[key,[]]));
const missingBuffer={posts:[],complete:false,observedAt:null};

async function body(request,maxSize=128*1024) {
  requireThat(String(request.headers['content-type'] || '').split(';')[0] === 'application/json', 'JSON_REQUIRED', 'Use application/json for local edits.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    requireThat(size <= maxSize, 'BODY_TOO_LARGE', 'Local request exceeds its permitted size.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HandoffError('INVALID_JSON', 'Request body is not valid JSON.'); }
}

async function imageBody(request) {
  const length = Number(request.headers['content-length']);
  requireThat(!Number.isFinite(length) || length <= MAX_PREVIEW_BYTES, 'INVALID_PREVIEW_FILE', 'Image exceeds 25 MiB.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    requireThat(size <= MAX_PREVIEW_BYTES, 'INVALID_PREVIEW_FILE', 'Image exceeds 25 MiB.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createWorkspaceServer({ source, drafts, previews, research, engine, bufferConnection=null, captionPilot=null, photography=research?new PhotographyService(research,{previews}):null, photoVisionPilot=research&&photography&&previews?new PhotoVisionPilot({research,photography,engine,captionPilot,createClient:captionPilot?.createClient}):null, founderReviews=research?new FounderReviewStore(research):null, feeds=research?new PublicationFeeds(research):null, access=null,backups=null,delivery=null,serverFactory=http.createServer, webRoot = WEB_ROOT }) {
  if(photography&&!photography.previews)photography.previews=previews;
  const photoJobs=photography?.gallery;
  if(photoJobs&&!photoJobs.previews)photoJobs.previews=previews;
  if(captionPilot&&engine)engine.captionPilot=captionPilot;
  if(captionPilot)captionPilot.visualReviewForStory=story=>photography?.selectionReview?.(story)||null;
  const themes=research?new StudioThemes(research):null,approvalRequests=research?new ApprovalRequests(research):null;
  // Reuse the existing durable outbox on the already-backed-up private database.
  // There is deliberately no environment switch or browser-supplied live adapter.
  const draftLedger=research?new DraftLedger(research.db.location()):null;
  const bufferDrafts=new StudioBufferDrafts({approvals:approvalRequests,ledger:draftLedger,connection:bufferConnection});
  const nativeTransfers=research&&typeof bufferConnection?.submitReview==='function'?new NativePostTransfers({approvals:approvalRequests,research,drafts,previews,connection:bufferConnection,refreshSource:()=>source.refresh(),readStory:id=>view({storyId:id}).stories.find(s=>s.id===id)}):null;
  const postCompletion=new PostCompletion({transfers:nativeTransfers,buffer:bufferDrafts,connection:bufferConnection,refreshSource:()=>source.refresh(),readStory:id=>view({storyId:id}).stories.find(s=>s.id===id)});
  const isPhotoOperation=id=>Object.hasOwn(research?.engineJob(id)?.editorialContext||{},'photoAssessment');
  const view = ({storyId=null,summary=false,mediaOnly=false}={}) => {
    const storedDrafts=drafts?.all()||new Map();
    const workspace = source.snapshot?source.view(storedDrafts,{storyId}):buildWorkspace({records:emptyRecords(),buffer:missingBuffer,observedAt:new Date().toISOString(),warnings:[]});
    if(!source.snapshot)workspace.source={...workspace.source,kind:'disconnected',observedAt:null,bufferObservedAt:null,stale:true,unavailable:true,warnings:['No authoritative production snapshot is available. Private photographic research remains usable; connect n8n/Buffer or restore your private backup to inspect existing stories.'],refreshError:{code:'SOURCE_UNAVAILABLE',message:'Production observations unavailable; no example stories were substituted.'}};
    workspace.hosted=Boolean(access);workspace.backupStatus=backups?.status()||null;workspace.editorialDirection=editorialDirectionV14();
    // Pixel packets and their single-use grants stay private; photo outcomes
    // belong to the photo receipt, not the story-generation inbox.
    workspace.researchRequests = (research?.workspaceRequests() || []).filter(r=>!Object.hasOwn(r.engineJob?.editorialContext||{},'photoAssessment'));
    workspace.researchPresets=themes?themes.catalog(editorialPresetCatalog(source.snapshot)):editorialPresetCatalog(source.snapshot);workspace.studioThemes=themes?.all()||[];
    workspace.aiUsage=captionPilot?.usageSummary?.()||null;
    for(const request of workspace.researchRequests)if(captionPilot)request.generationProposal=captionPilot.storyStatus?.(request.id);
    workspace.engine = engine?.status() || {configured:false,generationAvailable:false,generationApproved:false,workerActive:false};
    const manual=drafts?.manualStories?.(storyId)||[];
    if (manual.length) {
      const local=buildWorkspace({records:{...emptyRecords(),stories:manual,soundtrack:source.snapshot?.records?.soundtrack||[]},
        buffer:missingBuffer,observedAt:new Date().toISOString()},storedDrafts,{storyId});
      for (const story of local.stories) {
        requireThat(!workspace.stories.some(s=>s.id===story.id),'EDIT_CONFLICT','A private story ID collides with a source record.');
        story.origin='studio_manual';
        workspace.stories.push(story);
      }
    }
    for (const request of workspace.researchRequests) for (const candidate of request.engineJob?.candidates || []) {
      if(storyId&&storyId!=='CON-DEV-'+candidate.jobId)continue;
      const story = developmentCandidateStory(candidate,{request,soundtrack:source.snapshot?.records?.soundtrack || [],drafts:storedDrafts,continuation:request.continuation||request.engineJob.editorialContext?.continuation||null,decision:request.engineJob.reviewDecisions?.[candidate.id]||null,evidence:request.engineJob.evidence?.[candidate.id]||null});
      requireThat(!workspace.stories.some(s=>s.id===story.id),'AMBIGUOUS_ENGINE_RESULT','Development story identity collides with an existing record.');
      story.engineReviewVersion=request.engineJob.version;
      story.recoveredHistory=request.engineJob.recoveredHistory===true;
      workspace.stories.push(story);
    }
    if(storyId)workspace.stories=workspace.stories.filter(story=>story.id===storyId);
    for(const story of workspace.stories){
      if(!mediaOnly)story.captionGeneration=engine?.captionStatus(story,workspace.researchRequests)||captionGenerationState(story,workspace.researchRequests,null,{});
      if(story.captionGeneration?.result&&!story.hookOptions?.length)story.hookOptions=story.captionGeneration.result.hookOptions;
      const photoRequests=summary||mediaOnly?[]:photography?.storyRequestsFor(story)||[];
      story.photoGalleryAvailable=Boolean(photoJobs);
      if(!summary&&!mediaOnly)story.recordedProjectLinks=[...new Map([...(story.recordedProjectLinks||[]),...recordedPublisherAlternatives(story),...(photography?.storyProjectTrails(story)||[])].map(l=>[l.url,l])).values()].slice(0,8);
      story.photoRequests=[...(summary||mediaOnly?[]:photoJobs?.requests(story.id)||[]),...photoRequests,...workspace.researchRequests.filter(r=>r.continuation?.origin?.storyId===story.id&&!photoRequests.some(p=>p.id===r.id)).map(r=>({id:r.id,state:'authorization_required',message:'Earlier request preserved. Prepare a new exact story request for an archive search; native sourcing still needs separate approval.',createdAt:r.createdAt}))];
      for(const photo of photography?.storyMedia(story)||[])if(!story.media.some(m=>m.id===photo.id))story.media.push(photo);
      if(photoJobs)story.media=photoJobs.mergeMedia(story);
    }
    for(const story of workspace.stories){if(story.draftRecovery?.sourceJobId){const original='CON-DEV-'+story.draftRecovery.sourceJobId;if(workspace.stories.some(s=>s.id===original))story.recoveryOfStoryId=original;}const result=story.captionGeneration?.result;if(result){const version=workspace.stories.find(s=>s.id===result.storyId);if(version)version.recoveryOfStoryId=story.id;}}
    attachLocalPreviews(workspace,previews);
    for(const story of workspace.stories){story.detailsLoaded=!summary&&!mediaOnly;story.organization=drafts.organization(story.id);if(summary){story.research=[];story.intelligence=null;}}
    for (const story of (summary||mediaOnly?[]:workspace.stories)) { story.photography=photoDesk(story);story.organization=drafts.organization(story.id);story.storageMode=access?'hosted':'local';story.visualVariants=possibleVariants(story.media);story.photoVision=photoVisionPilot?.status(story)||null;const visualReview=photography?.selectionReview?.(story)||null;story.sourceSequencePlan=buildSourceSequencePlan(story,{visualReview});story.editorialPackage=buildEditorialPackage(story,{visualReview}); for(const asset of story.media)asset.inspection=imageEvidenceState(asset); story.readiness=assessStudioReadiness(story);const packet=prepareProductionPacket(story);story.productionDecisions=productionDecisions(story);story.productionPreparation={nativeImportCheck:packet.nativeImportCheck,...packet.readiness,digest:packet.digest,identity:packet.identity};story.approvalRequest=approvalRequests?.status(story)||null;story.bufferDraft=bufferDrafts.status(story);story.nativePublishing=bufferConnection?.status?.(story)||null;story.nativeReviewTransfer=nativeTransfers?.latest(story.id)||null;story.postCompletion=postCompletion.status(story,story.bufferDraft); }
    workspace.photoHunts=summary||mediaOnly?[]:photography?.all()||[];
    workspace.founderReviews=founderReviews?.all()||{};
    workspace.sourceInputs={publications:feeds?.status()||[],leads:feeds?.list()||[]};
    for(const story of (summary||mediaOnly?[]:workspace.stories))story.tasteCase=editorialTasteCase(story,{founderReview:workspace.founderReviews[story.id]});
    workspace.discovery = buildDiscoveryDesk(workspace.stories);
    workspace.researchHandoffAvailable = Boolean(research);
    return workspace;
  };
  let previewUploads=0;
  const server=serverFactory(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy',access?'same-origin':'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'".replace("form-action 'none'",access?"form-action 'self'":"form-action 'none'"));
    try {
      if(access&&request.url==='/healthz'&&request.method==='GET'){json(response,200,{status:'ok',service:'mildincident'});return;}
      const expectedHost=`127.0.0.1:${request.socket.localPort}`;
      if(!access)requireThat(request.headers.host===expectedHost||request.headers.host===`localhost:${request.socket.localPort}`,'INVALID_HOST','This workspace accepts only its local origin.');
      const origin=access?access.originFor(request):`http://${request.headers.host}`;
      if(request.headers.origin)requireThat(request.headers.origin===origin,'INVALID_ORIGIN','Cross-origin access is not permitted.');
      const url=new URL(request.url,origin);requireThat(url.origin===origin,'INVALID_HOST','Use this Studio origin.');
      if(access&&await access.handle(request,response,url))return;
      if (['POST', 'PATCH'].includes(request.method)) {
        requireThat(request.headers['x-mildincident-intent'] === 'local-edit', 'INTENT_REQUIRED', 'An explicit local-edit intent is required.');
      }
      if (url.pathname === '/api/health' && request.method === 'GET') {
        json(response, 200, { status: 'ok', mode:access?'private_hosted_studio':'local_editorial_workspace', productionMutationsEnabled: false, sourceAvailable: Boolean(source.snapshot), refreshing: Boolean(source.inflight) }); return;
      }
      if(url.pathname==='/api/discovery/sources/refresh'&&request.method==='POST'){requireThat(feeds,'RESEARCH_UNAVAILABLE','Publication intake is unavailable.');requireThat(Object.keys(await body(request)).length===0,'INVALID_SOURCE_REQUEST','Only configured publication feeds may be read.');await feeds.refresh();json(response,200,{sourceInputs:{publications:feeds.status(),leads:feeds.list()},paidCalls:0,productionApplied:false});return;}
      if(url.pathname==='/api/backups'&&request.method==='POST'){requireThat(access&&backups,'BACKUP_UNAVAILABLE','Hosted backups are unavailable.');requireThat(Object.keys(await body(request)).length===0,'INVALID_BACKUP','Back up the configured private workspace only.');json(response,201,{backup:await backups.create()});return;}
      const backupRoute=url.pathname.match(/^\/api\/backups\/([^/]+)\/archive$/);
      if(backupRoute&&request.method==='GET'){requireThat(access&&backups,'BACKUP_UNAVAILABLE','Hosted backups are unavailable.');const backupId=backupRoute[1]==='latest'?backups.status().id:backupRoute[1];requireThat(backupId,'BACKUP_UNAVAILABLE','No verified backup is available yet.');const stream=await backups.archive(backupId);response.writeHead(200,{'Content-Type':'application/gzip','Content-Disposition':'attachment; filename="mildincident-private-backup-'+backupRoute[1]+'.tar.gz"'});await pipeline(stream,response);return;}
      const discoveryPhotos=url.pathname.match(/^\/api\/stories\/([^/]+)\/photo-discovery$/);
      const galleryJobs=url.pathname.match(/^\/api\/stories\/(CON-[A-Za-z0-9_-]{1,120})\/photo-discovery\/jobs(?:\/([a-f0-9-]{36}))?$/);
      if (url.pathname==='/api/stories/manual' && request.method==='POST') {
        const id=drafts.createManualStory(await body(request));
        json(response,201,{storyId:id,productionApplied:false});return;
      }
      if (galleryJobs && ['GET','POST'].includes(request.method)) {
        requireThat(photoJobs,'RESEARCH_UNAVAILABLE','Private photographic research is unavailable.');
        const [,storyId,jobId]=galleryJobs;
        const story=view({storyId,mediaOnly:request.method==='GET'}).stories[0];
        requireThat(story,'STORY_NOT_FOUND','Open an existing story.');
        if (request.method==='GET') {
          if (jobId) {
            const job=photoJobs.find(storyId,jobId);
            requireThat(job,'PHOTO_REQUEST_NOT_FOUND','Open a photo search from this story.');
            json(response,200,{photoRequest:photoJobs.receipt(job)});
          } else json(response,200,{photoRequests:photoJobs.requests(storyId)});
          return;
        }
        const input=await body(request);
        if (jobId) requireThat(input && Object.keys(input).length===1,'INVALID_PHOTO_QUERY','Choose a search action.');
        const photoRequest=jobId?photoJobs.action(storyId,jobId,input.action):photoJobs.open(story,input);
        json(response,202,{photoRequest,paidCalls:0,productionApplied:false});return;
      }
      const galleryUpload=url.pathname.match(/^\/api\/stories\/(CON-[A-Za-z0-9_-]{1,120})\/photo-uploads$/);
      if (galleryUpload && request.method==='POST') {
        requireThat(previews&&photoJobs,'PREVIEW_UNAVAILABLE','Private photo storage is unavailable.');
        const storyId=galleryUpload[1];
        const ownedStory=()=>view({storyId,mediaOnly:true}).stories[0];
        requireThat(ownedStory(),'STORY_NOT_FOUND','Open an existing story.');
        requireThat(request.headers['x-mildincident-preview-declaration']==='private_review_only','PREVIEW_DECLARATION_REQUIRED','Confirm private review for the uploaded photograph.');
        requireThat(previewUploads<1,'PREVIEW_BUSY','Another photograph is being processed. Retry when it finishes.');
        previewUploads++;
        try {
          const bytes=await imageBody(request);
          requireThat(ownedStory(),'STORY_NOT_FOUND','This story is no longer available.');
          let originalName;
          try { originalName=decodeURIComponent(String(request.headers['x-mildincident-filename']||'private-review-image')); }
          catch { throw new HandoffError('INVALID_PREVIEW_NAME','The file name is not valid.'); }
          const assetId='photo:upload:'+photoHash(bytes);
          const preview=await previews.save({storyId,assetId,bytes,originalName,
            contentType:String(request.headers['content-type']||'').split(';')[0],declaration:'private_review_only'});
          json(response,201,{assetId,preview,rightsGranted:false,productionApplied:false});return;
        } finally { previewUploads--; }
      }
      const visionAction=url.pathname.match(/^\/api\/stories\/([^/]+)\/vision\/(prepare|confirm|refresh)$/);
      if(visionAction&&request.method==='POST'){
        requireThat(photoVisionPilot,'PHOTO_VISION_UNAVAILABLE','Photo assessment is unavailable.');
        const id=decodeURIComponent(visionAction[1]),readStory=()=>view().stories.find(s=>s.id===id),story=readStory();
        requireThat(story,'STORY_NOT_FOUND','Open an existing story.');
        const input=await body(request),action=visionAction[2];
        if(action==='refresh')requireThat(input&&Object.keys(input).length===1&&typeof input.proposalId==='string','INVALID_PHOTO_VISION','Check one recorded assessment only.');
        const proposal=action==='prepare'?await photoVisionPilot.prepare(story,input):action==='confirm'?await photoVisionPilot.confirm(story,input,{readStory}):await photoVisionPilot.refresh(story,input.proposalId,{readStory});
        json(response,action==='confirm'?202:action==='prepare'?201:200,{proposal,productionApplied:false});return;
      }
      if(discoveryPhotos&&request.method==='POST'){
        requireThat(photography,'RESEARCH_UNAVAILABLE','Private photographic research is unavailable.');
        const input=await body(request,4200000),id=decodeURIComponent(discoveryPhotos[1]),story=view().stories.find(s=>s.id===id);
        requireThat(story,'STORY_NOT_FOUND','This story is unavailable.');
        const prepared=photography.prepareDiscovery(story,input);
        const result=await photography.searchStoryRequest(story,prepared.id,{sourceRevision:input.sourceRevision,workingVersion:input.workingVersion,confirm:true},{readStory:()=>view().stories.find(s=>s.id===id)});
        json(response,201,{photoRequest:result,paidCalls:0,productionApplied:false});return;
      }
      const visualPreparation=url.pathname.match(/^\/api\/stories\/([^/]+)\/photo-research\/([a-f0-9-]{36})\/visual-review$/);
      if(visualPreparation&&request.method==='POST'){
        requireThat(photography,'RESEARCH_UNAVAILABLE','Photo review preparation is unavailable.');const input=await body(request),story=view().stories.find(s=>s.id===decodeURIComponent(visualPreparation[1]));requireThat(story&&input&&Object.keys(input).every(k=>['assetIds','sourceRevision','workingVersion'].includes(k)),'INVALID_PHOTO_VISION','Prepare one exact private image manifest only.');
        json(response,201,{review:await photography.prepareVisualReview(story,visualPreparation[2],input),paidCalls:0,productionApplied:false});return;
      }
      const continuationRoute=url.pathname.match(/^\/api\/stories\/([^/]+)\/photo-research$/);
      if(continuationRoute&&request.method==='POST'){requireThat(research,'RESEARCH_UNAVAILABLE','Private research is unavailable.');const input=await body(request),workspace=view(),story=workspace.stories.find(s=>s.id===decodeURIComponent(continuationRoute[1]));const {photoSource,photoDirection,photoCustom,photoParent,...direction}=input;const saved=research.createPhotoContinuation(story,direction,workspace.stories),photoRequest=photography?.prepareStoryRequest(story,saved,{source:photoSource||'commons',direction:photoDirection||'series',custom:photoCustom||'',parentId:photoParent||null});json(response,201,{request:saved,photoRequest,scope:'private_research_only',networkRequests:0,paidCalls:0,productionApplied:false});return;}
      if(url.pathname==='/api/generation/disable'&&request.method==='POST'){requireThat(captionPilot,'CAPTION_POLICY_DISABLED','No pilot policy is configured.');requireThat(Object.keys(await body(request)).length===0,'INVALID_CAPTION_REQUEST','Disable future starts without other changes.');json(response,200,{pilot:captionPilot.disable(),productionApplied:false});return;}
      const photoSearch=url.pathname.match(/^\/api\/stories\/([^/]+)\/photo-research\/([a-f0-9-]{36})\/search$/);
      const closePhotoSearch=url.pathname.match(/^\/api\/stories\/([^/]+)\/photo-research\/([a-f0-9-]{36})\/close-interrupted$/);
      if(closePhotoSearch&&request.method==='POST'){
        requireThat(photography,'RESEARCH_UNAVAILABLE','Photographic research is unavailable.');const story=view().stories.find(s=>s.id===decodeURIComponent(closePhotoSearch[1]));requireThat(story,'STORY_NOT_FOUND','Open the original story.');
        json(response,200,{photoRequest:photography.closeInterruptedDiscovery(story,closePhotoSearch[2],await body(request)),sourceCalls:0,paidCalls:0,productionApplied:false});return;
      }
      if(photoSearch&&request.method==='POST'){
        requireThat(photography,'RESEARCH_UNAVAILABLE','Photographic research is unavailable.');const id=decodeURIComponent(photoSearch[1]),readStory=()=>view().stories.find(s=>s.id===id),story=readStory();requireThat(story,'STORY_NOT_FOUND','Open the original story.');
        const photoRequest=await photography.searchStoryRequest(story,photoSearch[2],await body(request),{readStory});json(response,200,{photoRequest,productionApplied:false,paidCalls:0});return;
      }
      const completionRoute=url.pathname.match(/^\/api\/stories\/([^/]+)\/post-completion\/(finish|concept|check|review|confirm|advance)$/);
      if(completionRoute&&request.method==='POST'){
        const id=decodeURIComponent(completionRoute[1]),story=view({storyId:id}).stories.find(s=>s.id===id);requireThat(story,'STORY_NOT_FOUND','Open the original post.');const input=await body(request),action=completionRoute[2];
        if(action==='advance')requireThat(Object.keys(input).length===0,'INVALID_BUFFER_REQUEST','Continue only the recorded final confirmation.');
        const result=action==='concept'?await postCompletion.confirmConcept(story,input):action==='finish'||action==='check'?await postCompletion.finish(story,input,{checkOnly:action==='check'}):action==='review'?await postCompletion.review(story,input):action==='confirm'?await postCompletion.confirm(story,input):await postCompletion.advance(story);
        json(response,200,result);return;
      }
      const nativeReviewRoute=url.pathname.match(/^\/api\/stories\/([^/]+)\/native-review\/(submit|approve|check)$/);
      if(nativeReviewRoute&&request.method==='POST'){
        requireThat(nativeTransfers,'NATIVE_REVIEW_DISABLED','The native publishing connection is not enabled.');const id=decodeURIComponent(nativeReviewRoute[1]),story=view({storyId:id}).stories.find(s=>s.id===id);requireThat(story,'STORY_NOT_FOUND','Open the original post.');const input=await body(request),action=nativeReviewRoute[2];
        if(action==='check')requireThat(Object.keys(input).length===0,'INVALID_NATIVE_REVIEW','Observe the existing native request only.');
        const prior=nativeTransfers.latest(id),completedCheck=action==='check'&&['native_review_saved','native_post_approved'].includes(prior?.state)&&prior.packageVersion===story.production?.package?.version;
        const operation=completedCheck?prior:action==='submit'?await nativeTransfers.submit(story,input):action==='approve'?await nativeTransfers.approve(story,input):await nativeTransfers.reconcile(story);
        if(['native_review_saved','native_post_approved'].includes(operation.state)){const latest=view({storyId:id}).stories[0];if(latest.production?.finalFiles?.length)await bufferConnection.preparePreview(latest);}
        json(response,200,{operation,nativeApplied:['native_review_saved','native_post_approved'].includes(operation.state),bufferCreated:false,published:false});return;
      }
      const nativeFileRoute=url.pathname.match(/^\/api\/stories\/([^/]+)\/buffer-draft\/files\/([^/]+)$/);
      if(nativeFileRoute&&request.method==='GET'){
        const id=decodeURIComponent(nativeFileRoute[1]),story=view({storyId:id}).stories.find(s=>s.id===id),fileId=decodeURIComponent(nativeFileRoute[2]),hash=url.searchParams.get('hash');requireThat(story&&previews,'PREVIEW_NOT_FOUND','Open the original prepared post.');
        const file=story.nativePublishing?.preparedSlides?.find(f=>f.fileRecordId===fileId&&f.sha256===hash);requireThat(file,'PREVIEW_NOT_FOUND','The final preview no longer matches this post.');const saved=previews.get(id,file.previewId);requireThat(saved?.originalSha256===hash,'PREVIEW_NOT_FOUND','This exact final JPEG is not cached.');
        const size=url.searchParams.get('size');let bytes;if(size){requireThat(['320','640'].includes(size),'INVALID_PREVIEW_SIZE','Use a supported display size.');bytes=(await previews.readThumbnail(id,file.previewId,saved.sha256,Number(size))).bytes;}else bytes=(await previews.readOriginal(id,file.previewId,saved.sha256)).bytes;
        response.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':bytes.length,'Cache-Control':'private, max-age=300, immutable'});response.end(bytes);return;
      }
      const bufferRoute=url.pathname.match(/^\/api\/stories\/([^/]+)\/buffer-draft\/(review|send|check)$/);
      if(bufferRoute&&request.method==='POST'){
        requireThat(approvalRequests,'APPROVAL_UNAVAILABLE','Private post review is unavailable.');
        const id=decodeURIComponent(bufferRoute[1]),readStory=()=>view({storyId:id}).stories.find(s=>s.id===id),story=readStory();
        requireThat(story,'STORY_NOT_FOUND','Open the original post.');const input=await body(request),action=bufferRoute[2];
        try{
          const result=action==='review'?await bufferDrafts.review(story,input):action==='send'?{delivery:await bufferDrafts.send(story,input,{readStory})}:{delivery:await bufferDrafts.check(story,input)};
          json(response,200,result);
        }catch(error){
          if(!(error instanceof HandoffError))throw error;
          json(response,['EDIT_CONFLICT','RECONCILIATION_REQUIRED'].includes(error.code)?409:400,{error:{code:error.code,message:error.message},delivery:bufferDrafts.status(readStory()||story)});
        }return;
      }
      const approvalRoute=url.pathname.match(/^\/api\/stories\/([^/]+)\/approval-requests(?:\/([a-f0-9-]{36}))?$/);
      if(approvalRoute&&['GET','POST'].includes(request.method)){
        requireThat(approvalRequests,'APPROVAL_UNAVAILABLE','Private native-review preparation is unavailable.');const input=request.method==='POST'?await body(request):null,story=view().stories.find(s=>s.id===decodeURIComponent(approvalRoute[1]));requireThat(story,'STORY_NOT_FOUND','Open an existing story.');
        if(request.method==='POST'){requireThat(!approvalRoute[2],'INVALID_APPROVAL_REQUEST','Prepare a new immutable review request.');json(response,201,{approvalRequest:approvalRequests.prepare(story,input),productionApplied:false});}
        else{requireThat(approvalRoute[2],'INVALID_APPROVAL_REQUEST','Choose a prepared review request.');response.setHeader('Content-Disposition','attachment; filename="'+story.id+'-native-review-request.json"');json(response,200,approvalRequests.download(story,approvalRoute[2]));}return;
      }
      const captionAction=url.pathname.match(/^\/api\/stories\/([^/]+)\/caption\/(prepare|confirm)$/);
      if(captionAction&&request.method==='POST'){
        requireThat(captionPilot,'CAPTION_POLICY_DISABLED','The caption pilot is not configured.');const id=decodeURIComponent(captionAction[1]),readStory=()=>view().stories.find(s=>s.id===id),story=readStory();requireThat(story,'STORY_NOT_FOUND','Open an existing story.');const input=await body(request);
        const proposal=captionAction[2]==='prepare'?await captionPilot.prepare(story,input):await captionPilot.confirm(story,input,{readStory});json(response,captionAction[2]==='confirm'?202:201,{proposal,productionApplied:false});return;
      }
      const captionRoute=url.pathname.match(/^\/api\/stories\/([^/]+)\/caption\/(generate|use|versions)$/);
      if(captionRoute&&['GET','POST'].includes(request.method)){
        const story=view().stories.find(s=>s.id===decodeURIComponent(captionRoute[1]));requireThat(story,'STORY_NOT_FOUND','Open an existing story.');if(captionRoute[2]==='versions'){requireThat(request.method==='GET','METHOD_NOT_ALLOWED','Read saved caption versions.');json(response,200,{versions:captionVersions(story,research?.workspaceRequests()||[],drafts)});return;}requireThat(request.method==='POST','METHOD_NOT_ALLOWED','Use the story caption action.');const input=await body(request);
        if(captionRoute[2]==='generate'){requireThat(engine,'ENGINE_NOT_CONFIGURED','Caption generation requires a separately authorized native connection.');const job=await engine.generateCaption(story,input);json(response,202,{job,scope:'draft_only',productionApplied:false});return;}
        requireThat(input&&Object.keys(input).every(k=>['sourceRevision','workingVersion','candidateId','versionId','confirm'].includes(k))&&!story.localDraft?.stale&&input.sourceRevision===story.revision&&input.workingVersion===(story.localDraft?.version||0),'EDIT_CONFLICT','The story changed. Reload and review the generated caption before using it.');
        const result=input.versionId?captionVersions(story,research?.workspaceRequests()||[],drafts).find(v=>v.id===input.versionId):story.captionGeneration?.result;
        requireThat(result&&(input.versionId||input.candidateId===result.candidateId)&&result.applicable!==false,'INVALID_ENGINE_RESULT','Choose an exact saved version supported by the current source revision.');
        const current=story.localDraft?.caption??story.caption??'';
        requireThat(!current.trim()||input.versionId&&input.confirm==='replace_after_review','CAPTION_ALREADY_SAVED','Review the version and explicitly choose to use it. Your current caption remains in history.');
        // Ensure even an untouched recorded caption remains recoverable before explicit replacement.
        let expected=input.workingVersion;if(current.trim()&&expected===0){drafts.save(story,{baseRevision:story.revision,expectedVersion:0,caption:current});expected=1;}
        const draft=drafts.save(story,{baseRevision:story.revision,expectedVersion:expected,caption:result.caption},{captionSource:{kind:result.kind||'generated',versionId:result.id,sourceRevision:story.revision,candidateId:result.candidateId||result.captionSource?.candidateId||null,executionId:result.executionId||result.captionSource?.executionId||null,recovery:result.recovery||result.captionSource?.recovery||null,founderEditedBeforeSelection:result.captionSource?(result.captionSource.founderEditedBeforeSelection===true||result.captionSource.caption!==result.caption):false,caption:result.caption}});
        json(response,200,{draft,resultIdentity:{versionId:result.id,candidateId:result.candidateId||null,executionId:result.executionId||null,recovery:result.recovery||null},scope:'local_only',productionApplied:false,publicationApproved:false});return;
      }
      const founderRoute=url.pathname.match(/^\/api\/editorial\/reviews\/([^/]+)$/);
      if(founderRoute&&request.method==='POST'){requireThat(founderReviews,'RESEARCH_UNAVAILABLE','Private review is unavailable.');const workspace=view(),story=workspace.stories.find(s=>s.id===decodeURIComponent(founderRoute[1]));let followUp=null;const review=founderReviews.record(story,await body(request),{afterSave:value=>{const direction=founderFollowUp(story,value);if(direction)followUp=research.create(direction,workspace.stories);}});json(response,200,{review,followUp,productionApplied:false,publicationApproved:false});return;}
      if(url.pathname==='/api/photography/hunts'&&request.method==='POST'){requireThat(photography,'RESEARCH_UNAVAILABLE','Private research is unavailable.');const input=await body(request);photography.indexNative(source.snapshot);const hunt=photography.create(input);json(response,201,{hunt,productionApplied:false});return;}
      if(url.pathname==='/api/photography/references'&&request.method==='POST'){requireThat(photography,'RESEARCH_UNAVAILABLE','Private research is unavailable.');json(response,201,photography.saveReference(await body(request)));return;}
      const nativePhotoRoute=url.pathname.match(/^\/api\/photography\/hunts\/([a-f0-9-]{36})\/n8n-packet$/);
      if(nativePhotoRoute&&request.method==='POST'){requireThat(photography,'RESEARCH_UNAVAILABLE','Private research is unavailable.');json(response,200,{packet:photography.exportNative(nativePhotoRoute[1],await body(request)),productionApplied:false});return;}
      if(url.pathname==='/api/photography/n8n-results'&&request.method==='POST'){requireThat(photography,'RESEARCH_UNAVAILABLE','Private research is unavailable.');json(response,200,photography.importNative(await body(request,512*1024)));return;}
      const photoRoute=url.pathname.match(/^\/api\/photography\/(hunts|decisions)\/([^/]+)$/);
      if(photoRoute&&photoRoute[1]==='hunts'&&request.method==='GET'){requireThat(photography,'RESEARCH_UNAVAILABLE','Private research is unavailable.');json(response,200,{hunt:photography.get(decodeURIComponent(photoRoute[2]),Number(url.searchParams.get('offset')||0))});return;}
      if(photoRoute&&request.method==='POST'){requireThat(photography,'RESEARCH_UNAVAILABLE','Private research is unavailable.');const input=await body(request),id=decodeURIComponent(photoRoute[2]);if(photoRoute[1]==='decisions'){json(response,200,photography.decide(id,input));return;}const hunt=await photography.resume(id,input.pages??1);json(response,200,{hunt,productionApplied:false,rightsGranted:false});return;}
      if(url.pathname==='/api/research/themes'&&request.method==='POST'){requireThat(themes,'RESEARCH_UNAVAILABLE','Private themes are unavailable.');json(response,200,{theme:themes.save(await body(request)),scope:'local_only',productionApplied:false});return;}
      if(request.method==='GET'&&(url.pathname==='/api/workspace'||/^\/api\/stories\/[^/]+$/.test(url.pathname)))await bufferConnection?.inspect?.();
      if (url.pathname === '/api/workspace' && request.method === 'GET') { json(response, 200, view({summary:url.searchParams.get('summary')==='1'})); return; }
      if (url.pathname === '/api/research/requests' && request.method === 'POST') {
        requireThat(research, 'RESEARCH_UNAVAILABLE', 'The private research request store is unavailable.');
        const input = await body(request); const workspace = view();
        requireThat(!input.idempotencyKey||!isPhotoOperation(input.idempotencyKey),'PHOTO_SCOPE_MISMATCH','Photo assessments remain in their private photo receipt.');
        const resolved=resolvePresetRequest(input,workspace.researchPresets,input.idempotencyKey?research.get(input.idempotencyKey):null);
        json(response, 201, { request: research.create(resolved.input, workspace.stories, {reuseDefault:true,preset:resolved.preset,editorialDiscovery:request.headers['x-mildincident-discovery']==='founder-brief-v14'}), scope: 'local_only', productionApplied: false }); return;
      }
      if (url.pathname === '/api/research/engine/refresh' && request.method === 'POST') {
        requireThat(engine,'ENGINE_NOT_CONFIGURED','Private development engine connection is unavailable.');
        if(delivery){const state=await delivery.tick();requireThat(state.state==='connected','ENGINE_NETWORK_UNCERTAIN','Research delivery is temporarily unavailable; cached work is preserved.');}else await engine.refresh();json(response,200,{engine:engine.status(),productionApplied:false});return;
      }
      const sequenceApply=url.pathname.match(/^\/api\/stories\/([^/]+)\/sequence-proposals\/apply$/);
      if(sequenceApply&&request.method==='POST'){
        const input=await body(request),id=decodeURIComponent(sequenceApply[1]);let story=view().stories.find(s=>s.id===id);requireThat(story,'STORY_NOT_FOUND','Open an existing story.');
        if(input.optionId==='curated-sequence'){const option=story.sourceSequencePlan.options.find(o=>o.id===input.optionId);requireThat(option&&previews,'EDIT_CONFLICT','The private-image proposal is no longer available.');for(const slide of option.slides){const asset=story.media.find(a=>a.id===slide.assetId);requireThat(asset?.localPreview,'PREVIEW_NOT_FOUND','A proposed private image is unavailable.');await previews.readPreview(story.id,asset.id,asset.localPreview.sha256);}story=view().stories.find(s=>s.id===id);}
        const patch=sourceSequenceDraft(story,story.sourceSequencePlan,input),draft=drafts.save(story,patch);json(response,200,{draft,selectionApplied:true,productionApplied:false});return;
      }
      const storyAction=url.pathname.match(/^\/api\/research\/requests\/([a-f0-9-]{36})\/generation\/(prepare|confirm)$/);
      const storyProgress=url.pathname.match(/^\/api\/research\/requests\/([a-f0-9-]{36})\/generation\/status$/);
      if(storyProgress&&request.method==='GET'){
        const p=captionPilot?.raw(storyProgress[1]);requireThat(p?.operation==='story'&&!isPhotoOperation(p.id),'RESEARCH_REQUEST_NOT_FOUND','Open an existing story-generation request.');
        let observation=null;if(p.confirmedAt&&engine){try{if(delivery)observation=await delivery.tick({maxAgeMs:10000});else await engine.refresh();}catch{observation={state:'unavailable'};}}
        json(response,200,{proposal:captionPilot.storyStatus(p.id),delivery:observation?{state:observation.state}:null,readOnly:true,productionApplied:false});return;
      }
      if(storyAction&&request.method==='POST'){
        requireThat(captionPilot,'CAPTION_POLICY_DISABLED','Founder-confirmed generation is unavailable.');const input=await body(request);
        const proposal=storyAction[2]==='prepare'?await captionPilot.prepareStory(storyAction[1],input):await captionPilot.confirmStory(storyAction[1],input);
        json(response,storyAction[2]==='prepare'?201:202,{proposal,productionApplied:false});return;
      }
      const engineMatch=url.pathname.match(/^\/api\/research\/requests\/([a-f0-9-]{36})\/engine\/(queue|start|review|evidence)$/);
      if(engineMatch && request.method==='POST'){
        requireThat(engine,'ENGINE_NOT_CONFIGURED','Private development engine connection is unavailable.');
        requireThat(!isPhotoOperation(engineMatch[1]),'PHOTO_SCOPE_MISMATCH','This route cannot start or disclose a private photo assessment.');
        const input=await body(request);let job;
        requireThat(!['queue','start'].includes(engineMatch[2])||engine.client?.connection?.executionScope!=='draft_only','CAPTION_SCOPE_MISMATCH','Use the exact story caption action for a drafting-only authorization.');
        if(['queue','start'].includes(engineMatch[2]))requireThat(!captionPilot?.raw(engineMatch[1]),'CAPTION_SCOPE_MISMATCH','Use the reviewed founder action for policy requests.');
        if(['queue','start'].includes(engineMatch[2]))requireThat(!research.engineJob(engineMatch[1])?.editorialContext?.captionImprovement,'CAPTION_SCOPE_MISMATCH','Confirm policy caption actions through their exact story.');
        if(engineMatch[2]==='queue'){requireThat(input&&Object.keys(input).length===0,'INVALID_RESEARCH_REQUEST','Queue requires only a saved request identity.');job=await engine.queue(engineMatch[1]);}
        else if(engineMatch[2]==='start'){requireThat(input&&Object.keys(input).every(k=>k==='expectedVersion'),'INVALID_RESEARCH_REQUEST','Unsupported start fields.');job=await engine.start(engineMatch[1],input.expectedVersion);}
        else if(engineMatch[2]==='evidence'){requireThat(Object.keys(input).length===0,'INVALID_RESEARCH_REQUEST','Evidence inspection takes no caller URLs or execution IDs.');job=await engine.captureEvidence(engineMatch[1]);}
        else job=engine.review(engineMatch[1],input);
        json(response,engineMatch[2]==='start'?202:200,{job,scope:'development_only',productionApplied:false});return;
      }
      const requestMatch = url.pathname.match(/^\/api\/research\/requests\/([a-f0-9-]{36})\/events$/);
      if (requestMatch && request.method === 'POST') {
        requireThat(research, 'RESEARCH_UNAVAILABLE', 'The private research request store is unavailable.');
        requireThat(!isPhotoOperation(requestMatch[1]),'PHOTO_SCOPE_MISMATCH','Photo assessments remain in their private photo receipt.');
        const input = await body(request); const workspace = view();
        json(response, 200, { request: research.event(requestMatch[1], input, workspace.stories), scope: 'local_only', productionApplied: false }); return;
      }
      if (url.pathname === '/api/refresh' && request.method === 'POST') {
        source.refresh().catch(() => {}); // Failure is exposed by next workspace read, never logged with secrets.
        json(response, 202, { refreshing: true, productionChanges: 0 }); return;
      }
      const previewMatch = url.pathname.match(/^\/api\/stories\/(CON-[A-Za-z0-9_-]{1,120})\/assets\/([^/]{1,1200})\/(preview|review|original)$/);
      if (previewMatch) {
        requireThat(previews, 'PREVIEW_UNAVAILABLE', 'The private preview store is unavailable.');
        const storyId = previewMatch[1];
        let assetId;
        try { assetId = decodeURIComponent(previewMatch[2]); } catch { throw new HandoffError('INVALID_PREVIEW_SCOPE', 'Invalid image reference.'); }
        const findAsset = () => {
          const story = view({storyId,mediaOnly:request.method==='GET'}).stories.find(s => s.id === storyId);
          requireThat(story && story.media.filter(m => m.id === assetId).length === 1, 'STORY_NOT_FOUND', 'An exact existing story/image record is required.');return {story,asset:story.media.find(m=>m.id===assetId)};
        };
        findAsset();
        if (previewMatch[3]==='original') {
          requireThat(request.method==='GET','METHOD_NOT_ALLOWED','Use the scoped private original download.');
          const {asset}=findAsset(),hash=url.searchParams.get('sha256');
          requireThat(asset.localPreview?.originalSha256 && asset.localPreview.originalSha256===hash,
            'PREVIEW_NOT_FOUND','Open the current saved photograph before downloading its original.');
          const {bytes,preview}=await previews.readOriginal(storyId,assetId,asset.localPreview.sha256);
          requireThat(preview.originalSha256===hash,'EDIT_CONFLICT','The saved file changed. Reopen it before downloading.');
          const format=preview.originalFormat;
          response.writeHead(200,{'Content-Type':ORIGINAL_IMAGE_TYPES[format],'Content-Length':bytes.length,
            'Cache-Control':'no-store','Content-Disposition':`attachment; filename="private-original.${format==='jpeg'?'jpg':format}"`});
          response.end(bytes);return;
        }
        if (previewMatch[3] === 'review') {
          requireThat(request.method === 'POST', 'METHOD_NOT_ALLOWED', 'Use the local review action.');
          const input=await body(request),{story,asset}=findAsset();let context=null;
          const scoped=['sourceRevision','workingVersion','previewSha256'].some(k=>Object.hasOwn(input,k));
          if(scoped){requireThat(input.sourceRevision===story.revision&&input.workingVersion===(story.localDraft?.version||0)&&input.previewSha256===(asset.localPreview?.sha256||''),'EDIT_CONFLICT','This story or preview changed. Reopen the image before reviewing.');const photographicResearch=imageFeedbackProvenance(asset);context={subject:story.subject||story.title,sourceRevision:story.revision,workingVersion:story.localDraft?.version||0,sourceUrl:asset.sourceUrl||'',previewSha256:asset.localPreview?.sha256||null,...(photographicResearch?{photographicResearch}:{})};}
          if(input.basis==='project_relevance'){requireThat(scoped&&asset.localPreview&&input.previewSha256===asset.localPreview.sha256,'INVALID_IMAGE_REVIEW','Inspect the exact saved image before keeping it as relevant.');await previews.readOriginal(storyId,assetId,input.previewSha256);}
          const reviewInput={...input};for(const k of ['sourceRevision','workingVersion','previewSha256'])delete reviewInput[k];
          json(response, 200, { review: previews.saveReview(storyId, assetId, reviewInput,{context}), scope: 'local_only', rightsGranted: false, productionApplied: false }); return;
        }
        if (request.method === 'GET') {
          const size=url.searchParams.get('size');requireThat(size===null||['320','640'].includes(size),'INVALID_PREVIEW_SIZE','Choose a supported private thumbnail size.');
          const result = size?await previews.readThumbnail(storyId,assetId,url.searchParams.get('hash')??undefined,Number(size)):await previews.readPreview(storyId, assetId, url.searchParams.get('hash') ?? undefined);
          response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': result.bytes.length,
            'Cache-Control': url.searchParams.has('hash') ? 'private, max-age=300, immutable' : 'no-store',
            'Content-Disposition': 'inline; filename="private-review-preview.jpg"' });
          response.end(result.bytes); return;
        }
        if (request.method === 'POST') {
          requireThat(request.headers['x-mildincident-preview-declaration'] === 'private_review_only', 'PREVIEW_DECLARATION_REQUIRED', 'Confirm private review only; an upload does not prove provenance or rights.');
          requireThat(!access||previewUploads<1,'PREVIEW_BUSY','Another photograph is being processed. Retry after it finishes.');previewUploads++;try{
          const bytes = await imageBody(request);
          findAsset(); // Source may have refreshed while the file was uploaded.
          let originalName;
          try { originalName = decodeURIComponent(String(request.headers['x-mildincident-filename'] || 'private-review-image')); }
          catch { throw new HandoffError('INVALID_PREVIEW_NAME', 'The file name is not valid.'); }
          const preview = await previews.save({ storyId, assetId, bytes, originalName,
            contentType: String(request.headers['content-type'] || '').split(';')[0], declaration: request.headers['x-mildincident-preview-declaration'] });
          json(response, 200, { assetId, preview, scope: 'local_only', rightsGranted: false, productionApplied: false }); return;
          }finally{previewUploads--;}
        }
      }
      const match = url.pathname.match(/^\/api\/stories\/(CON-[A-Za-z0-9_-]{1,120})(?:\/(organization|draft|proposal|production-packet(?:\/check)?|draft\/history|draft\/rebase))?$/);
      if (match) {
        const [, id, operation] = match;
        const story = view({storyId:id}).stories.find(s => s.id === id);
        requireThat(story, 'STORY_NOT_FOUND', 'Existing story was not found in the source snapshot.');
        if (!operation && request.method === 'GET') { json(response, 200, story); return; }
        if(operation==='organization'&&request.method==='PATCH'){const organization=drafts.organize(story,await body(request));json(response,200,{organization,scope:'local_only',productionApplied:false});return;}
        if (operation === 'draft' && request.method === 'PATCH') {
          const input = await body(request);
          const current = view().stories.find(s => s.id === id);
          requireThat(current, 'STORY_NOT_FOUND', 'Story was removed from the source snapshot.');
          const draft = drafts.save(current, input);
          const updated = view().stories.find(s => s.id === id);
          json(response, 200, { draft: { ...draft, stale: false }, intelligence: updated.intelligence, musicRecommendations: updated.musicRecommendations, editorialDirection: updated.editorialDirection, editorialAudit:updated.editorialAudit, readiness:updated.readiness, sourceSequencePlan:updated.sourceSequencePlan, editorialPackage:updated.editorialPackage, photoVision:updated.photoVision, productionPreparation:updated.productionPreparation, productionDecisions:updated.productionDecisions, approvalRequest:updated.approvalRequest, scope: 'local_only', productionApplied: false }); return;
        }
        if (operation === 'draft/history' && request.method === 'GET') { json(response, 200, { versions: drafts.history(id), scope: 'local_only' }); return; }
        if (operation === 'draft/rebase' && request.method === 'POST') {
          const input = await body(request);
          const current = view().stories.find(s => s.id === id);
          requireThat(current, 'STORY_NOT_FOUND', 'Story was removed from the source snapshot.');
          const draft = drafts.rebase(current, input);
          const updated = view().stories.find(s => s.id === id);
          json(response, 200, { draft: { ...draft, stale: false }, intelligence: updated.intelligence, musicRecommendations: updated.musicRecommendations, editorialDirection: updated.editorialDirection, editorialAudit:updated.editorialAudit, readiness:updated.readiness, sourceSequencePlan:updated.sourceSequencePlan, editorialPackage:updated.editorialPackage, photoVision:updated.photoVision, productionPreparation:updated.productionPreparation, productionDecisions:updated.productionDecisions, approvalRequest:updated.approvalRequest, scope: 'local_only', productionApplied: false }); return;
        }
        if(operation==='production-packet/check'&&request.method==='POST'){const input=await body(request);const current=view().stories.find(s=>s.id===id);requireThat(current,'STORY_NOT_FOUND','Story is no longer available.');json(response,200,validatePacketImport(input.packet,prepareProductionPacket(current)));return;}
        if(operation==='production-packet'&&request.method==='GET'){response.setHeader('Content-Disposition',`attachment; filename="${id}-production-review.json"`);json(response,200,prepareProductionPacket(story));return;}
        if (operation === 'proposal' && request.method === 'GET') {
          response.setHeader('Content-Disposition', `attachment; filename="${id}-local-proposal.json"`);
          json(response, 200, drafts.proposal(story)); return;
        }
      }
      if (url.pathname.startsWith('/api/')) { json(response, 404, { error: { code: 'API_NOT_FOUND', message: 'This action is not implemented. No production changes were made.' } }); return; }
      if (!['GET', 'HEAD'].includes(request.method)) { json(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Unsupported operation.' } }); return; }
      const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      requireThat(!pathname.includes('..') && !pathname.includes('\\') && !pathname.includes('\0'), 'INVALID_PATH', 'Invalid static path.');
      const filename = path.join(webRoot, pathname);
      const ext = path.extname(filename);
      requireThat(Object.hasOwn(CONTENT_TYPES, ext), 'FILE_NOT_FOUND', 'Static file not found.');
      let data;
      try {
        const root = await fs.realpath(webRoot);
        const actual = await fs.realpath(filename);
        const relative = path.relative(root, actual);
        requireThat(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative), 'FILE_NOT_FOUND', 'Static file not found.');
        data = await fs.readFile(actual);
      } catch { throw new HandoffError('FILE_NOT_FOUND', 'Static file not found.'); }
      response.writeHead(200, { 'Content-Type': CONTENT_TYPES[ext] });
      response.end(request.method === 'HEAD' ? undefined : data);
    } catch (error) {
      const code = error instanceof HandoffError ? error.code : 'LOCAL_ERROR';
      const message = error instanceof HandoffError ? error.message : 'The local operation did not complete. No production changes were made.';
      const status = code==='PREVIEW_BUSY'?429:['INVALID_HOST', 'INVALID_ORIGIN', 'INTENT_REQUIRED'].includes(code) ? 403 :
        ['STALE_SOURCE', 'STALE_LOCAL_DRAFT', 'EDIT_CONFLICT', 'GENERATION_NOT_APPROVED', 'ENGINE_ALREADY_DISPATCHED'].includes(code) ? 409 :
          ['STORY_NOT_FOUND', 'DRAFT_NOT_FOUND', 'FILE_NOT_FOUND', 'PREVIEW_NOT_FOUND', 'LOCAL_PREVIEW_MISSING', 'RESEARCH_REQUEST_NOT_FOUND','PHOTO_REQUEST_NOT_FOUND'].includes(code) ? 404 : ['SOURCE_UNAVAILABLE','ENGINE_NOT_CONFIGURED','ENGINE_NETWORK_UNCERTAIN'].includes(code) ? 503 : 400;
      if (!response.headersSent) json(response, status, { error: { code, message } });
      else response.end();
    }
  });
  server.once('close',()=>draftLedger?.close());
  server.studioPhotoJobs=photoJobs;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {startWorkspace}=await import('./runtime.js');
  await startWorkspace({createServer:createWorkspaceServer});
}
