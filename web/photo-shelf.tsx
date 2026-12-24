import React, { useEffect, useState } from 'react';
import { ArrowUpRight, ArrowRight } from 'lucide-react';
import { api } from './api.ts';

type Frame = { id:string; url:string; topic:string; artist:string; source:string;
  hook:string; brief:string; beat:string; raw?:boolean; saved:boolean };
type Snapshot = { kept:number; remaining:number; drafts:number; photos:Frame[] };

export function PhotoShelf({edition,compact,choose,busy}:{
  edition:string; compact:boolean; choose:(brief:string)=>void; busy:boolean
}) {
  const [data,setData]=useState<Snapshot>();
  const [failed,setFailed]=useState<string[]>([]);
  const [offline,setOffline]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const [offset,setOffset]=useState(0);
  const [onlySaved,setOnlySaved]=useState(false);
  const [finding,setFinding]=useState(false);
  const [notice,setNotice]=useState('');
  const [batch,setBatch]=useState<string[]>([]);
  async function findMore(){
    setFinding(true);setNotice('Searching for new photos…');
    try{
      const {ids,searched}=await api<{ids:string[];searched:number}>('/vault/refill/'+edition,{method:'POST'});
      if(!ids.length){setNotice('No new matches. Try again to check other collections.');return}
      const result=await api<Snapshot>('/vault/overview/'+edition);
      setData(result);setOffline(false);setOffset(0);setOnlySaved(false);setExpanded(true);setBatch(ids);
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
  return <section className="photo-shelf" aria-label="Photo review">
    <div className="shelf-actions">
      {compact && <button className="button quiet" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?'Hide previews':'Show previews'}</button>}
      <button type="button" disabled={busy||finding} className="button primary" onClick={findMore}>{finding?'Finding…':'Find more photos'}</button>
      <a href={path}>Review photos {data && <span>{data.remaining}</span>} <ArrowUpRight size={16}/></a>
      <a href={path+'&view=saved'}>Saved {data?.kept}</a>
      <a href={path+'&view=ideas'}>Drafts {data?.drafts}</a>
    </div>
    {notice&&<p role="status" className="note">{notice}</p>}
    {compact&&!expanded?null:offline?<p className="note">Open Vault to retry the photo selection.</p>:
    <div className="edit-board">
      <div className="edit-tools"><h2>Story leads</h2>
        {data?.photos.some(p=>p.saved)&&<button aria-pressed={onlySaved} onClick={()=>{setOnlySaved(!onlySaved);setOffset(0)}}>{onlySaved?'All leads':'From saves'}</button>}
        {pool.length>4&&<button onClick={()=>setOffset(start+4>=pool.length?0:start+4)}>{start+4>=pool.length?'First set':'Next set'} <ArrowRight size={14}/></button>}
      </div>
      <div className="edit-grid">
        {photos.map(photo=><div className="edit-frame" key={photo.id}>
          <a href={path+'&photo='+photo.id} title={photo.artist}>
            <img alt="" src={photo.url} referrerPolicy="no-referrer" onError={()=>setFailed(ids=>[...ids,photo.id])}/>
            <span className="eyebrow">{photo.topic}{photo.raw?' · Search result':''}{photo.saved?' · Saved':''}</span>
            <strong>{photo.hook}</strong>
          </a>
          <div><button disabled={busy} onClick={()=>choose(photo.brief+' '+photo.source)}>Use angle <ArrowRight size={14}/></button>
            <a href={photo.source} title={photo.artist} rel="noreferrer" target="_blank">Source <ArrowUpRight size={13}/></a></div>
        </div>)}
      </div>
      {!photos.length&&<p className="note">{!data?'Loading the edit…':'No more leads in this selection. Open Saved or write a brief below.'}</p>}
    </div>}
  </section>;
}
