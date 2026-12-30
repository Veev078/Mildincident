import React, { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Library, Aperture, ArrowDownRight, ArrowLeft, ArrowRight, BarChart3, BookOpen, Compass, FolderOpen, Images, LogOut } from 'lucide-react';
import '@fontsource-variable/inter';
import '@fontsource/instrument-serif';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource/ibm-plex-mono/400.css';
import './style.css';
import { preparationActive, type Bootstrap, type Story } from '../shared/domain.ts';
import { api, brandPath, message, RequestError } from './api.ts';
import { Intelligence } from './intelligence.tsx';
import { Insights } from './usage.tsx';
import { Discover } from './discover.tsx';
import { Studio } from './studio.tsx';
import { StoryThumbnail, storyPitch } from './story-preview.tsx';

const currentLocation = () => window.location.pathname + window.location.search;

function mergeStories(current: Story[], incoming: Story[]) {
  const byId = new Map(current.map(story => [story.id, story]));
  for (const story of incoming) {
    if ((byId.get(story.id)?.revision ?? -1) <= story.revision) byId.set(story.id, story);
  }
  return [...byId.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function Wordmark() {
  return <span className="wordmark"><Aperture size={23} strokeWidth={1.8} aria-hidden="true" />MILDINCIDENT<span className="wordmark-dot">.</span></span>;
}

function SignIn({ connected }: { connected: (data: Bootstrap) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api('/session', { method: 'POST', body: { password } });
      connected(await api<Bootstrap>('/bootstrap'));
    } catch (error) { setError(message(error)); } finally { setLoading(false); }
  }
  return <main className="login">
    <section className="login-cover"><Wordmark /><div className="login-type"><span>Editorial</span><span>Studio<em>.</em></span></div></section>
    <section className="login-form">
      <Wordmark />
      <h1>Sign in</h1>
      <p>Open your private editorial workspace.</p>
      <form onSubmit={submit}>
        <label htmlFor="password">Studio password</label>
        <input id="password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button primary" disabled={loading}>Sign in <ArrowRight size={16} /></button>
      </form>
    </section>
  </main>;
}

function NavLink({ to, active, className = '', label, onNavigate, children }: {
  to: string; active?: boolean; className?: string; label?: string; onNavigate: (path: string) => void; children: ReactNode;
}) {
  return <a href={to} className={active ? 'active ' + className : className} aria-current={active ? 'page' : undefined} aria-label={label}
    onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) { event.preventDefault(); onNavigate(to); } }}>{children}</a>;
}

type TrashPlan = { count: number; blocked: number; token: string };

// A fixed cutover keeps the previous collection accessible on every device.
function previousStory(story: Story) {
  return ['mildincident', 'mildincident-brasil'].includes(story.brandId) &&
    Date.parse(story.createdAt) < Date.parse('2026-12-22T15:43:00Z');
}

function StoryList({ mode, brand, stories, pending, loadError, retry, navigate, onUpdate, onRemove }: {
  mode: 'archive' | 'studio'; stories: Story[]; pending: boolean; loadError: string; retry: () => void;
  brand: string; navigate: (path: string) => void; onUpdate: (story: Story) => void; onRemove: (brand: string, ids: string[]) => void;
}) {
  const [trash, setTrash] = useState(false);
  const [confirmation, confirm] = useState<string>();
  const [purgeConfirmation, confirmPurge] = useState<string>();
  const [plan, setPlan] = useState<TrashPlan>();
  const [keepPass, setKeepPass] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const archive = mode === 'archive';
  const [presetFilter, setPresetFilter] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [since, setSince] = useState('');
  const [search,setSearch]=useState('');
  const [previous, setPrevious] = useState(false);
  const previousCount = stories.filter(s => !s.trashedAt && previousStory(s)).length;
  function collection(view: 'now' | 'old' | 'trash') {
    setTrash(view === 'trash'); setPrevious(view === 'old');
    setSearch(''); setPresetFilter(''); setSince(''); setStateFilter(''); resetConfirmation();
  }
  const workspaceList = stories.filter(story => archive ?
    (trash ? Boolean(story.trashedAt) : !story.trashedAt && previousStory(story) === previous) :
    !previousStory(story) &&
    !story.trashedAt && story.status === 'approved' && story.handoffState !== 'verified');
  const trashCount = stories.filter(story => story.trashedAt).length;
  const brandRoute = brandPath(brand);
  function resetConfirmation() {
    confirm(undefined);
    confirmPurge(undefined);
    setPlan(undefined);
    setKeepPass(false);
  }
  async function move(story: Story, action: 'trash' | 'restore' | 'return') {
    setBusy(story.id); setError(''); setNotice('');
    const route = brandPath(story.brandId) + '/stories/' + story.id;
    try {
      const updated = await api<Story>(route + '/lifecycle', { method: 'POST', body: { revision: story.revision, action } });
      onUpdate(updated);
      resetConfirmation();
    } catch (problem) {
      setError(message(problem));
      if (problem instanceof RequestError && problem.status === 409) retry();
    } finally { setBusy(undefined); }
  }
  async function reviewTrash() {
    setBusy('@trash'); setError(''); setNotice(''); resetConfirmation();
    try { setPlan(await api<TrashPlan>(brandRoute + '/trash/purge')); }
    catch (problem) { setError(message(problem)); }
    finally { setBusy(undefined); }
  }
  async function purge(story?: Story) {
    setBusy(story?.id ?? '@trash'); setError(''); setNotice('');
    try {
      const input = story ? { revision: story.revision } : { token: plan?.token };
      const route = story ? '/stories/' + story.id + '/purge' : '/trash/purge';
      const { ids } = await api<{ ids: string[] }>(brandRoute + route, { method: 'POST', body: { ...input, confirm: true, keepPass } });
      onRemove(brand, ids);
      setNotice(ids.length === 1 ? 'Story permanently deleted.' : `${ids.length} stories permanently deleted.`);
      resetConfirmation();
    } catch (problem) {
      setError(message(problem));
      if (problem instanceof RequestError && problem.status === 409) {
        resetConfirmation();
        retry();
      }
    } finally { setBusy(undefined); }
  }
  const passOption = <label className="check"><input type="checkbox" checked={keepPass} onChange={event => setKeepPass(event.target.checked)} />
    Keep a private count of existing Not for me feedback</label>;
  const status = (story: Story) => {
    if (story.handoffState === 'verified') return 'Buffer draft verified';
    if (story.handoffState && story.handoffState !== 'rejected') return 'Buffer verification pending';
    if (story.status === 'declined') return 'Skipped';
    if (story.status === 'candidate') return story.creative.savedForLater ? 'Saved for later' : 'Idea';
    if (preparationActive(story.creative.preparation)) return 'Preparing';
    if (story.caption.trim() && story.media.slides.length) return 'Ready for review';
    if (story.caption.trim() || story.media.slides.length) return 'In progress';
    return 'Needs photos and caption';
  };
  const normalize=(value:string)=>value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
  const list = workspaceList.filter(story => normalize([story.idea.title,story.idea.subject,story.idea.place,story.preset.name].join(' ')).includes(normalize(search.trim())))
    .filter(story => !archive || ((!presetFilter || story.presetId === presetFilter) &&
    (!stateFilter || status(story) === stateFilter) && (!since || story.createdAt.slice(0, 10) >= since)));
  return <main className="page secondary-page archive-page" id="main-content">
    <div className="page-heading"><h1>{archive ? 'Archive' : 'Studio'}<span>.</span></h1>
      <NavLink to="/discover" onNavigate={navigate}><Compass size={16} /> Discover stories</NavLink></div>
    {archive && (previous || previousCount > 0 || trash || trashCount > 0) && <div className="tab-list archive-tabs" aria-label="Archive filter">
      <button aria-pressed={!trash && !previous} disabled={Boolean(busy)} onClick={() => collection('now')}>Stories</button>
      {(previousCount > 0 || previous) && <button aria-pressed={previous} disabled={Boolean(busy)} onClick={() => collection('old')}>Previous stories · {previousCount}</button>}
      <button aria-pressed={trash} disabled={Boolean(busy)} onClick={() => collection('trash')}>Trash {trashCount}</button>
    </div>}
    {!!workspaceList.length&&<div className="story-search">
      <input type="search" aria-label="Search stories" placeholder="Search by title, subject, place or preset" value={search} onChange={e=>setSearch(e.target.value)}/>
      <span role="status">{list.length} of {workspaceList.length}</span>
      {(search||presetFilter||stateFilter||since)&&<button className="button quiet" onClick={()=>collection(trash?'trash':previous?'old':'now')}>Clear filters</button>}
    </div>}
    {archive && !trash && workspaceList.length > 0 && <div className="archive-filters">
      <label>Preset<select value={presetFilter} onChange={event => setPresetFilter(event.target.value)}>
        <option value="">All</option>{[...new Map(workspaceList.map(story => [story.presetId, story.preset.name]))].map(([id, name]) =>
          <option key={id} value={id}>{name}</option>)}</select></label>
      <label>Production state<select value={stateFilter} onChange={event => setStateFilter(event.target.value)}>
        <option value="">All</option>{[...new Set(workspaceList.map(status))].map(state => <option key={state}>{state}</option>)}</select></label>
      <label>Created since<input type="date" value={since} onChange={event => setSince(event.target.value)} /></label>
    </div>}
    {(error || loadError) && <div className="error" role="alert">{error || loadError} <button className="button quiet" onClick={retry}>Reload stories</button></div>}
    {notice && <p className="note" role="status">{notice}</p>}
    {archive && trash && trashCount > 0 && <div className="archive-purge">
      <button className="button quiet" disabled={Boolean(busy)} onClick={reviewTrash}>Empty Trash</button>
      {plan && <div className="archive-confirm" role="group" aria-label="Confirm Empty Trash">
        {plan.count > 0 && <p>Permanently delete {plan.count === 1 ? '1 story' : `${plan.count} stories`} and their local images and drafts? This cannot be undone.</p>}
        {plan.blocked > 0 && <p>{plan.blocked === 1 ? 'One story will stay' : `${plan.blocked} stories will stay`} in Trash until Studio or Buffer verification is complete.</p>}
        {plan.count > 0 && <>{passOption}<button className="button" disabled={Boolean(busy)} onClick={() => purge()}>Confirm permanent deletion</button></>}
        <button className="button quiet" disabled={Boolean(busy)} onClick={resetConfirmation}>Cancel</button>
      </div>}
    </div>}
    {pending && list.length === 0 ? <p className="note" role="status">Loading stories…</p>
      : list.length === 0 && !loadError ? <section className="empty compact"><FolderOpen size={28} />
        <h2>{search?'No matching stories':archive ? trash ? 'Trash is empty' : workspaceList.length ? 'No stories match these filters' : previous ? 'No previous stories' : previousCount ? 'No new stories yet' : 'Your archive is empty' : 'No posts in production'}</h2>
        <p>{search?'Try a different title or clear the filters.':archive ? previousCount && !previous && !trash ? 'Your earlier work is under Previous stories.' : 'Saved stories appear here.' : 'Choose an idea in Discover or build a post from saved photos.'}</p>
        {!archive&&!search&&['mildincident','mildincident-brasil'].includes(brand)&&
          <a className="button primary" href={'/vault?view=saved&compose=1&edition='+(brand==='mildincident'?'Global':'Brasil')}>Choose saved photos <ArrowRight size={15}/></a>}
        </section>
      : <section className="archive-list" aria-label={archive ? 'Stories' : 'Posts in production'}>
        {list.map(story => <article key={story.id} className="archive-row">
          <StoryThumbnail story={story} className="archive-thumbnail" placeholder decorative />
          <div className="archive-copy">
            <div className="archive-meta"><span className="eyebrow">{story.preset.name}</span><span className="pill">{status(story)}</span></div>
            <h2>{story.idea.title}</h2><p>{storyPitch(story.idea, 40)}</p>
          </div>
          <div className="archive-action button-row">
            {story.trashedAt ? <button className="button" disabled={Boolean(busy)} onClick={() => move(story, 'restore')}>Restore</button>
              : story.status === 'approved' ? <NavLink className="button" to={'/studio/' + story.id} label={'Open ' + story.idea.title + ' in Studio'}
                onNavigate={navigate}>{archive ? 'Open in Studio' : 'Continue'} <ArrowDownRight size={15} /></NavLink>
              : story.status === 'candidate' ? <NavLink className="button" label={'Review ' + story.idea.title}
                to={'/discover?story=' + encodeURIComponent(story.id)} onNavigate={navigate}>Review idea <ArrowDownRight size={15} /></NavLink> : null}
            {archive && !story.trashedAt && <button className="button quiet" disabled={Boolean(busy)} onClick={() => { resetConfirmation(); confirm(story.id); }}>Move to Trash</button>}
            {archive && story.trashedAt && (!story.handoffState || ['verified', 'rejected'].includes(story.handoffState)) &&
              <button className="button quiet" disabled={Boolean(busy)} onClick={() => { resetConfirmation(); confirmPurge(story.id); }}>Delete permanently</button>}
            {!archive && (!story.handoffState || story.handoffState === 'rejected') && <button className="button quiet" disabled={busy === story.id || preparationActive(story.creative.preparation)}
              onClick={() => move(story, 'return')}>Return to Discover</button>}
          </div>
          {confirmation === story.id && <div className="archive-confirm" role="group" aria-label="Confirm move to Trash">
            <p>Move this story to Trash? You can restore it here.</p>
            <button className="button" disabled={busy === story.id} onClick={() => move(story, 'trash')}>Confirm move</button>
            <button className="button quiet" disabled={busy === story.id} onClick={() => confirm(undefined)}>Cancel</button>
          </div>}
          {purgeConfirmation === story.id && <div className="archive-confirm" role="group" aria-label="Confirm permanent deletion">
            <p>Permanently delete this story and its local images and draft? This cannot be undone.</p>
            {story.handoffState === 'verified' && <p>The verified receipt will be kept.</p>}
            {story.feedback?.reaction === 'pass' && passOption}
            <button className="button" disabled={Boolean(busy)} onClick={() => purge(story)}>Confirm permanent deletion</button>
            <button className="button quiet" disabled={Boolean(busy)} onClick={resetConfirmation}>Cancel</button>
          </div>}
        </article>)}
      </section>}
  </main>;
}

function WorkspaceApp({ data, loggedOut }: { data: Bootstrap; loggedOut: () => void }) {
  const [location, setLocation] = useState(currentLocation);
  const [brand, setBrand] = useState(() => data.brands.some(brand => brand.id === localStorage.getItem('mi-brand')) ? localStorage.getItem('mi-brand')! : data.brands[0].id);
  // Persist the first workspace choice too, before the first manual switch.
  useEffect(()=>{if(!localStorage.getItem('mi-brand'))localStorage.setItem('mi-brand',brand)},[brand]);
  const activeBrand = useRef(brand);
  const [stories, setStories] = useState<Story[]>([]);
  const [loadingStories, setLoadingStories] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const removed = useRef(new Set<string>());
  const [publications, setPublications] = useState(data.brands);
  const currentBrand = publications.find(item => item.id === brand)!;
  const [path, search] = location.split('?');
  const active = path.split('/')[1] || 'discover';
  const id = path.split('/')[2];

  function navigate(next: string) {
    if (next !== currentLocation()) window.history.pushState({}, '', next);
    setLocation(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  useEffect(() => {
    const popstate = () => setLocation(currentLocation());
    window.addEventListener('popstate', popstate);
    return () => window.removeEventListener('popstate', popstate);
  }, []);
  useEffect(() => {
    const request = new AbortController();
    const known = new Set(stories.map(story => story.id));
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(18000)]);
    setLoadingStories(true);
    setLoadError('');
    api<Story[]>(brandPath(brand) + '/stories', { signal }).then(value => {
      if (!request.signal.aborted && activeBrand.current === brand) {
        const currentIds = new Set(value.map(story => story.id));
        setStories(current => mergeStories(current.filter(story => currentIds.has(story.id) || !known.has(story.id)),
          value.filter(story => !removed.current.has(brand + '/' + story.id))));
      }
    }).catch(() => { if (!request.signal.aborted) setLoadError('Saved stories could not be loaded.'); })
      .finally(() => { if (!request.signal.aborted) setLoadingStories(false); });
    return () => request.abort();
  }, [brand, loadAttempt]);

  const pick = (id: string) => navigate('/studio/' + id);
  function updateStories(results: Story[]) {
    setStories(current => mergeStories(current, results.filter(story => story.brandId === activeBrand.current &&
      !removed.current.has(story.brandId + '/' + story.id))));
  }
  const updateStory = (story: Story) => updateStories([story]);
  function removeStories(brand: string, ids: string[]) {
    const deleted = new Set(ids);
    for (const id of ids) {
      const key = brand + '/' + id;
      removed.current.add(key);
      try { sessionStorage.removeItem('mi-studio-edits:' + key); } catch { /* Browser storage is optional. */ }
    }
    if (activeBrand.current === brand) setStories(current => current.filter(story => !deleted.has(story.id)));
  }
  const reloadStories = () => setLoadAttempt(attempt => attempt + 1);
  function switchBrand(id: string) {
    localStorage.setItem('mi-brand', id);
    activeBrand.current = id;
    setStories([]);
    setBrand(id);
    navigate('/discover');
  }
  async function logout() {
    try { await api('/session', { method: 'DELETE' }); loggedOut(); }
    catch (error) { setLoadError(message(error)); }
  }
  return <div className={'publication-shell accent-' + (currentBrand.settings?.accent || 'oxblood')}>
    <a href="#main-content" className="skip">Skip to editor</a>
    <header className="topbar"><div className="topbar-inner">
      <NavLink to="/discover" onNavigate={navigate}><Wordmark /></NavLink>
      <nav aria-label="Workspace">
        <NavLink to="/discover" active={active === 'discover'} onNavigate={navigate}><Compass size={16} /> Discover</NavLink>
        {['mildincident', 'mildincident-brasil'].includes(brand) && <a href={'/vault?edition=' + (brand === 'mildincident' ? 'Global' : 'Brasil')}><Library size={16} />Vault</a>}
        <NavLink to="/studio" active={active === 'studio'} onNavigate={navigate}><Images size={16} /> Studio</NavLink>
        <NavLink to="/archive" active={active === 'archive'} onNavigate={navigate}><FolderOpen size={16} /> Archive</NavLink>
        <NavLink to="/intelligence" active={active === 'intelligence'} onNavigate={navigate}><BookOpen size={16} /> Intelligence</NavLink>
        <NavLink to="/insights" active={active === 'insights'} onNavigate={navigate}><BarChart3 size={16} /> Insights</NavLink>
      </nav>
      <div className="workspace-tools">
        {data.fixture && <span className="fixture-label">Fixture mode</span>}
        <label className="publication-picker"><span className="sr-only">Publication</span><select value={brand} onChange={event => switchBrand(event.target.value)}>
          {publications.map(item => <option key={item.id} value={item.id}>{item.id==='mildincident'&&item.name==='MILDINCIDENT'?'Global':item.name}</option>)}
        </select></label>
        <button className="button icon logout" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={16} /></button>
      </div>
    </div></header>
    {loadError && active !== 'archive' && <div className="page error" role="alert">{loadError} <button className="button quiet" onClick={reloadStories}>Reload stories</button></div>}
    {active === 'discover' && <Discover key={brand} data={data} publication={currentBrand} brand={brand} stories={stories.filter(story => !story.trashedAt && (!previousStory(story) || story.id === new URLSearchParams(search).get('story')))}
      reviewing={new URLSearchParams(search).get('story')} onIdeas={updateStories}
      onUpdate={updateStory} onOpen={id => { if (currentLocation() === location && activeBrand.current === brand) pick(id); }} />}
    {active === 'studio' && id && <Studio key={brand + '/' + id} id={id} brand={currentBrand} data={data} publications={publications} onUpdate={updateStory}
      onBack={reviewId => navigate('/discover' + (reviewId ? '?story=' + encodeURIComponent(reviewId) : ''))} />}
    {(active === 'archive' || active === 'studio' && !id) && <StoryList key={active + '/' + brand} mode={active === 'archive' ? 'archive' : 'studio'}
      brand={brand} stories={stories} pending={loadingStories} loadError={loadError} retry={reloadStories} navigate={navigate} onUpdate={updateStory} onRemove={removeStories} />}
    {active === 'intelligence' && <Intelligence key={brand} publication={currentBrand} vision={data.providers.vision} buffer={data.providers.draft}
      updated={settings => setPublications(items => items.map(item => item.id === brand ? { ...item, name: settings.name, settings } : item))}
      bound={draftTarget => setPublications(items => items.map(item => item.id === brand ? { ...item, draftTarget } : item))}
      created={value => { setPublications(items => [...items, value]); switchBrand(value.id); navigate('/intelligence'); }} />}
    {active === 'insights' && <Insights key={brand} publication={currentBrand} />}
    {!['discover', 'studio', 'archive', 'intelligence', 'insights'].includes(active) && <main className="page secondary-page" id="main-content">
      <section className="empty compact"><h1>Page unavailable</h1><button className="button" onClick={() => navigate('/discover')}><ArrowLeft size={16} /> Discover</button></section></main>}
  </div>;
}

function App() {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  function loggedOut() { setData(null); setStatus('login'); }
  useEffect(() => {
    api<Bootstrap>('/bootstrap').then(ready).catch(error => {
      if (error instanceof RequestError && error.status === 401) loggedOut();
      else { setError(message(error)); setStatus('error'); }
    });
    window.addEventListener('mi-session-expired', loggedOut);
    return () => window.removeEventListener('mi-session-expired', loggedOut);
  }, []);
  function ready(data: Bootstrap) { setData(data); setStatus('ready'); }
  if (status === 'loading') return <main className="startup"><Wordmark /><p role="status">Opening the editorial workspace…</p></main>;
  if (status === 'error') return <main className="startup"><Wordmark /><p className="error" role="alert">{error}</p><button className="button" onClick={() => window.location.reload()}>Retry</button></main>;
  if (!data) return <SignIn connected={ready} />;
  return <WorkspaceApp data={data} loggedOut={loggedOut} />;
}

createRoot(document.getElementById('root')!).render(<App />);
