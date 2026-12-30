import {scenes} from '../shared/scenes.ts';
import {photoMix,validMix} from '../shared/photo-mix.ts';
import React, { useEffect, useState } from 'react';
import { ArrowUpRight, ArrowRight } from 'lucide-react';
import { api } from './api.ts';

type Frame = { id:string; url:string; topic:string; artist:string; source:string;
  hook:string; brief:string; beat:string; raw?:boolean; saved:boolean };
type Snapshot = { pairing?:{format:string;angle:string;ids:string[]}; kept:number; remaining:number; drafts:number; photos:Frame[] };

export function PhotoShelf({edition,compact,choose,busy}:{
  edition:string; compact:boolean; choose:(brief:string)=>void; busy:boolean
}) {
  const [data,setData]=useState<Snapshot>();
  const [failed,setFailed]=useState<string[]>([]);
  const [offline,setOffline]=useState(false);
  const [offset,setOffset]=useState(0);
  const [onlySaved,setOnlySaved]=useState(false);
  const [finding,setFinding]=useState(false);
  const [notice,setNotice]=useState('');
  const [batch,setBatch]=useState<string[]>([]);
  const storageKey='mi-photo-mixes-'+edition;
  type Mix={name:string;keys:string[]};
  const [presets,setPresets]=useState<Mix[]>(()=>{
    try{
      const list=JSON.parse(localStorage.getItem(storageKey)||'[]');
      return list.filter((p:Mix)=>typeof p?.name==='string'&&validMix(p.keys).length).slice(0,10);
    }catch{return []}
  });
  const [mix,setMix]=useState<string[]>([]);
  const [editing,setEditing]=useState(false);
  const [name,setName]=useState('');
  const same=(p:Mix)=>validMix(p.keys).join()===validMix(mix).join();
  const selected=presets.find(same);
  const summary=selected?.name||(!mix.length?'Wide mix':mix.length===1?photoMix[mix[0] as keyof typeof photoMix]:mix.length+' themes');
  const saveMix=(next:Mix[])=>{
    try{localStorage.setItem(storageKey,JSON.stringify(next));setPresets(next);setName('')}
    catch{setNotice('Browser storage unavailable. This mix still works for this visit.')}
  };
  const [reference,setReference]=useState(0);
  const options=scenes[edition]||[];
  const scene=options[reference%options.length];
  async function findMore(direction?:string,anchor?:string){
    setEditing(false);
    setFinding(true);setNotice('Searching for new photos…');
    try{
      const {ids,searched}=await api<{ids:string[];searched:number}>('/vault/refill/'+edition,{method:'POST',body:anchor?{anchor}:direction?{scene:direction}:{mix}});
      if(!ids.length){setNotice(anchor?'No new companion found. Keep the save or try a different angle.':direction?'No new photos for this reference. Try the next one.':'No fresh matches. Try Wide mix or check another set.');return}
      const result=await api<Snapshot>('/vault/overview/'+edition);
      setData(result);setOffline(false);setOffset(0);setOnlySaved(false);setBatch(ids);
      setNotice(ids.length+' added to review · '+(ids.length-searched)+' curated · '+searched+' search results');
    }catch(e){setNotice(e instanceof Error?e.message:'Search unavailable. Please try again.')}
    finally{setFinding(false)}
  }
  const path='/vault?edition='+edition;
  useEffect(()=>{
    const controller=new AbortController();
    const refresh=()=>api<Snapshot>('/vault/overview/'+edition,{signal:controller.signal})
      .then(value=>{setData(value);setOffline(false)})
      .catch(()=>{if(!controller.signal.aborted)setOffline(true)});
    void refresh();
    window.addEventListener('focus',refresh);
    return ()=>{controller.abort();window.removeEventListener('focus',refresh)};
  },[edition]);
  const pool=(data?.photos??[]).filter(p=>!failed.includes(p.id)&&(!onlySaved||p.saved));
  const order=(id:string)=>batch.includes(id)?batch.indexOf(id):batch.length;
  pool.sort((a,b)=>order(a.id)-order(b.id));
  const start=offset<pool.length?offset:0;
  const photos=pool.slice(start,start+4);
  const suggested=data?.pairing;
  const pair=suggested?.ids.map(id=>pool.find(p=>p.saved&&p.id===id)).filter((p):p is Frame=>!!p)??[];
  return <section className="photo-shelf" aria-label="Photo review">
    <div className="shelf-actions">

      <button type="button" className="mix-toggle" aria-expanded={editing} onClick={()=>setEditing(!editing)}>{summary} ▾</button>
      <button type="button" disabled={busy||finding} className="button primary" onClick={()=>findMore()}>{finding?'Finding…':'Find more photos'}</button>
      <a className="review-link" href={path}>Review photos {data && <span>{data.remaining}</span>} <ArrowUpRight size={16}/></a>
      <a href={path+'&view=saved'}>Saved {data?.kept}</a>
      <a href={path+'&view=ideas'}>Drafts {data?.drafts}</a>
      {compact&&<a href="#ideas-heading">Story ideas ↓</a>}
    </div>
    {editing&&<div className="mix-panel">
      <div><strong>Next photo search</strong><button onClick={()=>setEditing(false)}>Done</button></div>
      <p>Leave it wide open or pick a few themes. Saved mixes stay on this browser for {edition}.</p>
      <div>
        <button aria-pressed={!mix.length} onClick={()=>setMix([])}>Wide mix</button>
        {presets.map(p=><button key={p.name} aria-pressed={same(p)} onClick={()=>setMix(validMix(p.keys))}>{p.name}</button>)}
      </div>
      <div>{Object.entries(photoMix).map(([key,label])=><button key={key} aria-pressed={mix.includes(key)}
        onClick={()=>setMix(old=>old.includes(key)?old.filter(x=>x!==key):[...old,key])}>{label}</button>)}</div>
      {mix.length>0&&(selected?<button onClick={()=>saveMix(presets.filter(p=>p!==selected))}>Remove saved mix</button>:
        <form onSubmit={e=>{e.preventDefault();if(name.trim()&&presets.length<10&&!presets.some(p=>p.name===name.trim()))saveMix([...presets,{name:name.trim(),keys:mix}])}}>
          <input aria-label="Mix name" placeholder="Name this mix (optional)" maxLength={26} value={name} onChange={e=>setName(e.target.value)}/>
          <button disabled={!name.trim()||presets.length>=10||presets.some(p=>p.name===name.trim())}>Save mix</button>
        </form>)}
    </div>}
    {notice&&<p role="status" className="note">{notice}</p>}
      {!offline && suggested && pair.length===suggested.ids.length && <a className="saved-pair" href={path+'&view=saved&compose=1&sequence='+suggested.ids.join(',')+'&angle='+encodeURIComponent(suggested.angle)}>
        <span>{pair.map(p=><img key={p.id} src={p.url} alt={p.topic} referrerPolicy="no-referrer"/>)}</span>
        <div><small>{suggested.format} · {pair.length} slides</small><strong>{suggested.angle}</strong></div>
        <b>Review sequence →</b>
      </a>}
    {suggested&&pair.length===suggested.ids.length&&<details className="sequence-evidence">
      <summary>Review sources and open questions</summary>
      <ol>{pair.map(p=><li key={p.id}><a href={p.source} target="_blank" rel="noreferrer">{p.topic} · {p.artist} <ArrowUpRight size={13}/></a>
        <p>{p.brief}</p></li>)}</ol>
    </details>}
    {offline?<p className="note">Open Vault to retry the photo selection.</p>:
    <div className="edit-board">
      <div className="edit-tools"><h2>{onlySaved?'Saved photos':'Photo picks'}</h2>
        {pool.length>4&&<span className="page-count" aria-live="polite">{start+1}–{start+photos.length} of {pool.length}</span>}
        {start>0&&<button onClick={()=>setOffset(Math.max(0,start-4))}>Previous set</button>}
        {!!data?.kept&&<a href={path+"&view=saved&compose=1"}>Build post →</a>}
        {data?.photos.some(p=>p.saved)&&<button aria-pressed={onlySaved} onClick={()=>{setOnlySaved(!onlySaved);setOffset(0)}}>{onlySaved?'All leads':'From saves'}</button>}
        {pool.length>4&&<button onClick={()=>setOffset(start+4>=pool.length?0:start+4)}>{start+4>=pool.length?'First set':'Next set'} <ArrowRight size={14}/></button>}
      </div>
      <div className="edit-grid">
        {photos.map(photo=><div className="edit-frame" key={photo.id}>
          <a href={path+'&photo='+photo.id} title={photo.artist} aria-label={"Review "+photo.topic+" by "+photo.artist}>
            <img alt="" src={photo.url} referrerPolicy="no-referrer" onError={()=>setFailed(ids=>[...ids,photo.id])}/>
            <span className="eyebrow">{photo.topic}{photo.raw?' · Research only':''}{photo.saved?' · Saved':''}</span>
            <strong>{photo.hook}</strong>
          </a>
          {photo.saved&&!photo.raw&&<button type="button" disabled={busy||finding}
            onClick={()=>findMore(undefined,photo.id)}>Find companion photos</button>}
          <div><button title="Use this photo as a research brief" disabled={busy} onClick={()=>choose(photo.brief+' '+photo.source)}>Use angle <ArrowRight size={14}/></button>
            <a href={photo.source} title={photo.artist} aria-label={"Review "+photo.topic+" by "+photo.artist} rel="noreferrer" target="_blank">{photo.source.includes('flickr.com/')?'Flickr':photo.source.startsWith('https://www.artic.edu/')?'Art Institute':'Commons'} <ArrowUpRight size={13}/></a></div>
        </div>)}
      </div>
      {!photos.length&&<p className="note">{!data?'Loading the edit…':'No more leads in this selection. Open Saved or write a brief below.'}</p>}
    </div>}
    {scene&&<div className="scene-strip">
      <a href={scene.url} target="_blank" rel="noopener noreferrer"><span>Inspiration · {scene.via}</span> {scene.title} <ArrowUpRight size={14}/></a>
      <button disabled={busy||finding} onClick={()=>findMore(scene.id)}>Find similar photos</button>
      <button disabled={finding} onClick={()=>setReference(reference+1)}>Next reference →</button>
    </div>}
  </section>;
}
