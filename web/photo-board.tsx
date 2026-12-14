import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ExternalLink, Image, Plus, X } from 'lucide-react';
import { visualMedia, type Asset, type Media, type PermissionInput, type PrivatePermissionInput } from '../shared/domain.ts';
import { plannableVisual, visibleVisual, visualLibrarySection, visualRole } from '../shared/production.ts';
import { allowsUnmodifiedReproduction, shareAlikeVersion } from '../server/rights.ts';

type PermissionRequest = PermissionInput | PrivatePermissionInput;

export const photoPath = (endpoint: string, asset: Asset, media?: Media) => {
  const base = '/api' + endpoint + '/assets/' + asset.id;
  if (!media) return base + '/thumbnail';
  const slide = media.slides.find(slide => slide.id === asset.id);
  const query = new URLSearchParams({ frame: media.frame, x: String(slide?.x ?? 50), y: String(slide?.y ?? 50) });
  if (slide?.fit) query.set('fit', slide.fit);
  return base + '/preview?' + query;
};
export const hasPreview = visibleVisual;


export function AssetImage({ src, alt, lazy = false, style }: { src: string; alt: string; lazy?: boolean; style?: React.CSSProperties }) {
  const [failed, setFailed] = useState('');
  return failed === src ? <span className="image-unavailable"><Image size={17} /> Preview unavailable</span>
    : <img src={src} alt={alt} style={style} loading={lazy ? 'lazy' : 'eager'} decoding="async" onError={() => setFailed(src)} />;
}

function photoStatus(asset: Asset) {
  if (asset.eligibility.status === 'ready') return /CC BY|permission|social reuse/i.test(asset.eligibility.credit)
    ? 'Attribution required' : 'Ready to publish';
  if (asset.eligibility.status === 'attention') return 'Review required';
  if (visualLibrarySection(asset) === 'permission') return 'Permission required';
  return hasPreview(asset) ? 'Research preview' : 'Source reference';
}

function OriginalLink({ asset, children }: { asset: Asset; children: React.ReactNode }) {
  return asset.source.startsWith('https://') ? <a href={asset.source} target="_blank" rel="noreferrer">{children} <ExternalLink size={12} /></a> : null;
}

export function PreviewCredit({ asset }: { asset: Asset }) {
  const shareAlike = shareAlikeVersion(asset.rights.license);
  const license = allowsUnmodifiedReproduction(asset) ? 'CC BY-ND 4.0' : shareAlike ? 'CC BY-SA ' + shareAlike : '';
  return <>{asset.creator && <>{asset.creditRole === 'courtesy' ? 'Courtesy of ' : ''}{asset.creator} · </>}
    <OriginalLink asset={asset}>Source</OriginalLink>
    {license && <> · <a href={asset.rights.license} target="_blank" rel="noreferrer">{license}</a></>}</>;
}

export function PhotoTile({ asset, endpoint, selected, slot, disabled, recommended, replacing, toggle, inspect }: {
  asset: Asset; endpoint: string; selected: boolean; disabled: boolean; recommended: boolean; replacing: boolean;
  slot?: number;
  toggle: () => void; inspect: () => void;
}) {
  const preview = hasPreview(asset);
  const action = (replacing ? 'Use ' : selected ? 'Remove ' : 'Add ') + asset.title +
    (replacing ? ' as replacement' : selected ? ' from carousel' : ' to carousel');
  return <article className={'photo-card board-tile' + (selected ? ' is-selected' : '')}>
    <div className="board-tile-media">
      <button type="button" className={'board-inspect' + (asset.eligibility.edits ? '' : ' full-frame')} onClick={inspect} aria-label={'Inspect ' + asset.title}>
        {preview ? <AssetImage src={photoPath(endpoint, asset)} alt={asset.title} lazy />
          : <span className="board-placeholder"><Image size={23} aria-hidden="true" /><span>Source only</span><strong>{asset.sourceName}</strong></span>}
      </button>
      {slot !== undefined && <span className="board-cover">{slot === 0 ? 'Cover' : slot + 1}</span>}
      {recommended && slot !== 0 && <span className="board-cover is-suggested">Suggested cover</span>}
      {(selected || plannableVisual(asset)) && <button type="button" className="board-toggle" aria-label={action} title={action} aria-pressed={replacing ? undefined : selected}
        disabled={disabled} onClick={toggle}>{selected && !replacing ? <Check size={18} /> : <Plus size={18} />}</button>}
    </div>
    <div className="board-tile-caption">
      <h3><button type="button" title={asset.title} onClick={inspect}>{asset.title}</button></h3>
      <div className="board-tile-meta"><span>{visualRole(asset)}</span><span data-ready={asset.eligibility.status === 'ready'}>{photoStatus(asset)}</span>
        {!preview && <OriginalLink asset={asset}>Original</OriginalLink>}</div>
      {preview && asset.eligibility.status !== 'ready' && <p className="board-credit"><PreviewCredit asset={asset} /></p>}
    </div>
  </article>;
}

export function PhotoInspection({ asset, endpoint, brand, selected, disabled, locked, searching, close, toggle, cover, like, alternatives, comparisons,
  compareCover, dismiss, onPermission, onPending }: {
  asset: Asset; endpoint: string; brand: string; selected: boolean; disabled: boolean; locked: boolean; searching: boolean;
  close: () => void; toggle: () => void; cover: () => void; like: () => void; alternatives: () => void;
  comparisons: Asset[]; compareCover: (asset: Asset) => void; dismiss: () => void;
  onPermission: (request: PermissionRequest) => Promise<void>; onPending: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [comparison, setComparison] = useState('');
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => node.close();
  }, []);
  const preview = hasPreview(asset);
  const ready = asset.eligibility.status === 'ready';
  const section = visualLibrarySection(asset);
  const size = asset.originalSize || asset;
  const contribution = asset.visualRelation?.contribution;
  const match = contribution === 'illustration' ? 'Illustrative reference' : contribution === 'comparison' ? 'Documented comparison' :
    asset.relevance === 'contextual' && asset.verifiedContext && asset.vision ? (contribution === 'culture' ? 'Verified cultural context' : 'Verified contextual photography') :
      asset.relevance === 'exact' && (asset.hasImage || asset.vision) ? (contribution === 'documentary' ? 'Documentary match' : 'Confirmed subject') : 'Source reference';
  const original = '/api' + endpoint + '/assets/' + asset.id + '/original';
  const other = comparisons.find(candidate => candidate.id === comparison);
  return <dialog ref={dialog} className="photo-inspection" aria-labelledby="photo-inspection-title" onCancel={close} onClick={event => {
    if (event.target === event.currentTarget) close();
  }}>
    <div className="photo-inspection-body">
      <div className="panel-heading"><h2 id="photo-inspection-title">{asset.title}</h2>
        <button type="button" className="button icon quiet" aria-label="Close photo inspection" autoFocus onClick={close}><X size={20} /></button></div>
      <div className={other ? 'inspection-pair' : ''}><div className="inspection-visual">
        {preview ? <AssetImage src={ready ? original : photoPath(endpoint, asset)} alt={asset.title} />
          : <div className="stage-source"><Image size={29} aria-hidden="true" /><strong>Source placeholder</strong>
            <span>{asset.creator || asset.sourceName}</span><OriginalLink asset={asset}>Open original source</OriginalLink></div>}
      </div>{other && <div className="inspection-visual">
        <AssetImage src={other.eligibility.status === 'ready' ? '/api' + endpoint + '/assets/' + other.id + '/original' : photoPath(endpoint, other)} alt={other.title} />
      </div>}</div>
      <div className="inspection-details">
        <p className="inspection-credit">{match} · {photoStatus(asset)} · <PreviewCredit asset={asset} /></p>
        {plannableVisual(asset) && !locked && <div className="button-row">
          <button type="button" className="button primary" disabled={disabled} onClick={toggle}>{selected ? 'Remove from carousel' : 'Add to carousel'}</button>
          <button type="button" className="button quiet" disabled={disabled} onClick={cover}>Set as cover</button>
        </div>}
        {preview && comparisons.length > 0 && <div className="inspection-compare">
          <label>Compare photograph<select value={comparison} onChange={event => setComparison(event.target.value)}>
            <option value="">Choose an alternative</option>
            {comparisons.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.title}</option>)}
          </select></label>
          {other && <><p className="inspection-credit">{other.title} · <PreviewCredit asset={other} /></p>
            {!locked && plannableVisual(other) && <button className="button quiet" onClick={() => compareCover(other)}>Set alternative as cover</button>}</>}
        </div>}
        <details className="sources"><summary>Evidence and permissions</summary>
          <p>{asset.eligibility.reason}</p>
          {asset.rights.preview && <p><strong>Preview permission</strong><span>{asset.rights.preview.statement}</span></p>}
          {size.width > 0 && size.height > 0 && <p>{size.width} × {size.height}{asset.visualType ? ' · ' + visualMedia[asset.visualType] : ''}</p>}
          {asset.articleFrame && <p><strong>Frame caption</strong><span>{asset.articleFrame.caption}</span><span>Article published {asset.articleFrame.publishedOn}</span></p>}
          {asset.matchNote && <p>{asset.matchNote}</p>}
          {asset.visualEdit && <p>{asset.visualEdit}</p>}
          {asset.rights.url.startsWith('https://') && asset.rights.statement &&
            <p><a href={asset.rights.url} target="_blank" rel="noreferrer">Reuse evidence <ExternalLink size={12} /></a><span>{asset.rights.statement}</span></p>}
          {asset.creatorContact && /^(https:\/\/|mailto:)/i.test(asset.creatorContact) &&
            <p><a href={asset.creatorContact} target="_blank" rel="noreferrer">Creator contact <ExternalLink size={12} /></a></p>}
          {!locked && <div className="button-row">
            <button type="button" className="button quiet" disabled={searching} onClick={like}>More like this</button>
            {!ready && <button type="button" className="button quiet" disabled={searching} onClick={alternatives}>Find eligible alternatives</button>}
            <button type="button" className="button quiet" disabled={selected && !asset.dismissed} onClick={dismiss}>{asset.dismissed ? 'Restore to board' : 'Reject for this story'}</button>
          </div>}
          {section === 'permission' && asset.imageUrl && !locked &&
            <DocumentedPermission asset={asset} brand={brand} onPermission={onPermission} onPending={onPending} />}
        </details>
      </div>
    </div>
  </dialog>;
}

function DocumentedPermission({ asset, brand, onPermission, onPending }: {
  asset: Asset; brand: string; onPermission: (input: PermissionRequest) => Promise<void>; onPending: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState(asset.imageUrl ? 'public' : 'email');
  const [submitting, setSubmitting] = useState(false);
  const [language, setLanguage] = useState<'en' | 'pt-BR'>('en');
  const [copyStatus, setCopyStatus] = useState('');
  const shareAlike = /\/licenses\/by-sa\//i.test(asset.rights.license);
  const draft = `Hello, could you grant ${brand} permission to crop and publish “${asset.title}” (${asset.imageUrl || asset.source}) in an organic Instagram post? Please confirm you hold the rights to this exact image, the public credit you want, and any expiry date. If you also permit paid Instagram promotion, please state that separately.` + (shareAlike
    ? ' Please also confirm that the grant covers Instagram’s transferable and sublicensable platform license for this use.' : '');
  const portuguese = 'Olá! Você autoriza ' + brand + ' a recortar e publicar a imagem “' + asset.title + '” (' +
    (asset.imageUrl || asset.source) + ') em uma publicação orgânica no Instagram? Confirme se detém os direitos sobre esta imagem e informe o crédito e a validade da autorização. Caso permita impulsionamento, indique isso separadamente.' +
    (shareAlike ? ' Confirme também se a autorização abrange a licença transferível e sublicenciável do Instagram para esse uso.' : '');
  const requestText = useRef<HTMLTextAreaElement>(null);
  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = new FormData(event.currentTarget);
    setSubmitting(true);
    const holder = String(body.get('holder'));
    const grant = String(body.get('grant'));
    try {
      if (source === 'public') await onPermission({ url: String(body.get('url')), holder, grant });
      else await onPermission({ kind: 'private', channel: source === 'email' ? 'email' : 'direct-message', holder, grant,
        attribution: String(body.get('attribution')), use: body.get('paid') ? 'organic-and-paid' : 'organic',
        receivedOn: String(body.get('receivedOn')), expiresOn: String(body.get('expiresOn') || '') || null, verifiedSender: true });
    }
    finally { setSubmitting(false); }
  }
  return <div className="photo-permission">
    <details className="sources"><summary>Draft a permission request</summary>
      <label>Request language<select value={language} onChange={event => { setLanguage(event.target.value as typeof language); setCopyStatus(''); }}>
        <option value="en">English</option><option value="pt-BR">Português brasileiro</option></select></label>
      <label>Editable request<textarea ref={requestText} key={language} rows={4} defaultValue={language === 'pt-BR' ? portuguese : draft} onChange={() => setCopyStatus('')} /></label>
      <div className="button-row"><button className="button quiet" type="button" onClick={async () => {
        if (!requestText.current) return;
        try { await navigator.clipboard.writeText(requestText.current.value); setCopyStatus('Request copied.'); }
        catch { requestText.current.select(); setCopyStatus('Request selected for copying.'); }
      }}>Copy request</button>
        {asset.permissionPendingAt ? <span className="note">Pending since {asset.permissionPendingAt.slice(0, 10)}</span>
          : <button className="button quiet" type="button" onClick={onPending}>Mark permission pending</button>}</div>
      {copyStatus && <span className="note" role="status">{copyStatus}</span>}
    </details>
    <button className="button quiet" aria-expanded={open} onClick={() => setOpen(!open)}>Add documented permission</button>
    {open && <form className="small-form" onSubmit={record}>
      <label>Permission source<select value={source} onChange={event => setSource(event.target.value)}>
        {asset.imageUrl && <option value="public">Public page</option>}<option value="email">Private email</option><option value="direct-message">Private message</option>
      </select></label>
      {source === 'public' && <label>Permission page<input name="url" type="url" required /></label>}
      <label>Rights holder<input name="holder" defaultValue={asset.creator} required maxLength={180} /></label>
      <label>Exact grant language<textarea name="grant" rows={3} required minLength={40} maxLength={source === 'public' ? 1100 : 3000} /></label>
      {source !== 'public' && <>
        <p className="note">Paste the rights holder’s reply naming this image, the brand and permitted use. The reply stays in Studio.</p>
        <label>Public credit<input name="attribution" required maxLength={230} /></label>
        <div className="form-columns"><label>Received<input name="receivedOn" type="date" required /></label>
          <label>Expires <span className="note">if applicable</span><input name="expiresOn" type="date" /></label></div>
        <label className="check"><input name="paid" type="checkbox" /> The grant expressly includes paid Instagram promotion</label>
        <label className="check"><input name="verifiedSender" type="checkbox" required /> I confirmed the sender controls the rights to this exact image.</label>
      </>}
      <button className="button" disabled={submitting}>Check permission</button>
    </form>}
  </div>;
}
