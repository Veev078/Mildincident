import React, { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Aperture, ArrowDownRight, ArrowLeft, ArrowRight, BarChart3, Compass, FolderOpen, Images, LogOut } from 'lucide-react';
import '@fontsource-variable/inter';
import '@fontsource/instrument-serif';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource/ibm-plex-mono/400.css';
import './style.css';
import type { Bootstrap, Story } from '../shared/domain.ts';
import { api, brandPath, message, RequestError } from './api.ts';
import { Discover } from './discover.tsx';
import { Studio } from './studio.tsx';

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

function NavLink({ to, active, onNavigate, children }: { to: string; active?: boolean; onNavigate: (path: string) => void; children: ReactNode }) {
  return <a href={to} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}
    onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) { event.preventDefault(); onNavigate(to); } }}>{children}</a>;
}

function Archive({ stories, navigate, pick, review }: { stories: Story[]; navigate: (path: string) => void; pick: (id: string) => void; review: (story: Story) => void }) {
  return <main className="page secondary-page" id="main-content">
    <div className="page-heading"><div><h1>Archive<span>.</span></h1><p>Stories and decisions from this workspace.</p></div><button className="button" onClick={() => navigate('/discover')}><Compass size={16} /> Discover stories</button></div>
    {stories.length === 0 ? <section className="empty compact"><FolderOpen size={28} /><h2>Your archive is empty</h2><p>Stories appear here after the first discovery run.</p></section>
      : <section className="archive-list" aria-label="Stories">
        {stories.map(story => <article key={story.id} className="archive-row">
          <div><span className="eyebrow">{story.idea.date} · {story.idea.place}</span><h2>{story.idea.title}</h2></div>
          <span className={'pill ' + (story.status === 'approved' ? 'ready' : '')}>{story.status === 'approved' ? 'In Studio' : story.status === 'declined' ? 'Skipped' : story.creative.savedForLater ? 'Saved for later' : 'Idea'}</span>
          {story.status === 'approved' ? <button className="button icon" aria-label={'Open ' + story.idea.title} onClick={() => pick(story.id)}><ArrowDownRight size={18} /></button> : story.status === 'candidate' ? <button className="button" onClick={() => review(story)}>Review idea <ArrowDownRight size={16} /></button> : <span />}
        </article>)}
      </section>}
  </main>;
}

function WorkspaceApp({ data, loggedOut }: { data: Bootstrap; loggedOut: () => void }) {
  const [path, setPath] = useState(window.location.pathname);
  const [brand, setBrand] = useState(() => data.brands.some(brand => brand.id === localStorage.getItem('mi-brand')) ? localStorage.getItem('mi-brand')! : data.brands[0].id);
  const [stories, setStories] = useState<Story[]>([]);
  const [loadError, setLoadError] = useState('');
  const currentBrand = data.brands.find(item => item.id === brand)!;
  const active = path.split('/')[1] || 'discover';
  const id = path.split('/')[2];
  const hasStudio = stories.some(item => item.status === 'approved');

  function navigate(next: string) {
    if (next !== window.location.pathname) window.history.pushState({}, '', next);
    setPath(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  const popstate = () => setPath(window.location.pathname);
  useEffect(() => {
    window.addEventListener('popstate', popstate);
    return () => window.removeEventListener('popstate', popstate);
  }, []);
  useEffect(() => {
    let alive = true;
    setLoadError('');
    api<Story[]>(brandPath(brand) + '/stories').then(value => { if (alive) setStories(value); })
      .catch(error => { if (alive) setLoadError(message(error)); });
    return () => { alive = false; };
  }, [brand]);

  const pick = (id: string) => navigate('/studio/' + id);
  function updateStory(story: Story) {
    setStories(current => current.some(item => item.id === story.id && item.revision > story.revision)
      ? current : [story, ...current.filter(item => item.id !== story.id)]);
  }
  function switchBrand(id: string) {
    localStorage.setItem('mi-brand', id);
    setStories([]);
    setBrand(id);
    navigate('/discover');
  }
  async function logout() {
    try { await api('/session', { method: 'DELETE' }); loggedOut(); }
    catch (error) { setLoadError(message(error)); }
  }
  const studioLink = '/studio' + (hasStudio ? '/' + stories.find(item => item.status === 'approved')!.id : '');
  return <>
    <a href="#main-content" className="skip">Skip to editor</a>
    <header className="topbar"><div className="topbar-inner">
      <NavLink to="/discover" onNavigate={navigate}><Wordmark /></NavLink>
      <nav aria-label="Workspace">
        <NavLink to="/discover" active={active === 'discover'} onNavigate={navigate}><Compass size={16} /> Discover</NavLink>
        <NavLink to={studioLink} active={active === 'studio'} onNavigate={navigate}><Images size={16} /> Studio</NavLink>
        <NavLink to="/archive" active={active === 'archive'} onNavigate={navigate}><FolderOpen size={16} /> Archive</NavLink>
        <NavLink to="/insights" active={active === 'insights'} onNavigate={navigate}><BarChart3 size={16} /> Insights</NavLink>
      </nav>
      <div className="workspace-tools">
        {data.fixture && <span className="fixture-label">Fixture mode</span>}
        {data.brands.length > 1 && <select aria-label="Brand" value={brand} onChange={event => switchBrand(event.target.value)}>
          {data.brands.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>}
        <button className="button icon logout" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={16} /></button>
      </div>
    </div></header>
    {loadError && <p className="page error" role="alert">{loadError}</p>}
    {active === 'discover' && <Discover key={brand} data={data} brand={brand} stories={stories}
      onIdeas={results => setStories(current => [...results, ...current.filter(story => !results.some(item => item.id === story.id))])}
      onUpdate={updateStory} onOpen={pick} />}
    {active === 'studio' && id && <Studio key={brand + '/' + id} id={id} brand={currentBrand} data={data} onUpdate={updateStory} onBack={() => navigate('/discover')} />}
    {active === 'studio' && !id && <main className="page secondary-page" id="main-content"><div className="page-heading"><div><h1>Studio<span>.</span></h1><p>Compose the caption and carousel.</p></div></div>
      <section className="empty compact"><Images size={30} /><h2>Select a story to edit</h2><button className="button primary" onClick={() => navigate('/discover')}>Open Discover <ArrowRight size={16} /></button></section></main>}
    {active === 'archive' && <Archive stories={stories} navigate={navigate} pick={pick} review={story => { localStorage.setItem('mi-discover-preset:' + brand, story.presetId); navigate('/discover'); }} />}
    {active === 'insights' && <main className="page secondary-page" id="main-content"><div className="page-heading"><div><h1>Insights<span>.</span></h1></div></div>
      <section className="empty compact"><BarChart3 size={29} /><h2>No post observations yet</h2><p>This workspace tracks V2 stories. Published-post metrics are unavailable.</p></section></main>}
    {!['discover', 'studio', 'archive', 'insights'].includes(active) && <main className="page secondary-page" id="main-content">
      <section className="empty compact"><h1>Page unavailable</h1><button className="button" onClick={() => navigate('/discover')}><ArrowLeft size={16} /> Discover</button></section></main>}
  </>;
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
