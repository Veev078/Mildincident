import React, { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { api } from './api.ts';

type Snapshot = {
  kept: number; remaining: number; drafts: number;
  photos: { id: string; url: string; topic: string; artist: string }[];
};

export function PhotoShelf({ edition, compact }: { edition: string; compact: boolean }) {
  const [data, setData] = useState<Snapshot>();
  const [failed, setFailed] = useState<string[]>([]);
  const [offline, setOffline] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const path = '/vault?edition=' + edition;
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => api<Snapshot>('/vault/overview/' + edition, { signal: controller.signal })
      .then(value => { setData(value); setOffline(false); })
      .catch(() => { if (!controller.signal.aborted) setOffline(true); });
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); };
  }, [edition]);
  const photos = data?.photos.filter(photo => !failed.includes(photo.id)).slice(0, 4);
  return <section className="photo-shelf" aria-label="Photo review">
    <div className="shelf-actions">
      {compact && <button className="button quiet" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded ? "Hide previews" : "Show previews"}</button>}
      <a className="button primary" href={path}>Review photos {data && <span>{data.remaining}</span>} <ArrowUpRight size={16}/></a>
      <a href={path + '&view=saved'}>Saved {data?.kept}</a>
      <a href={path + '&view=ideas'}>Drafts {data?.drafts}</a>
    </div>
    {compact && !expanded ? null : offline ? <p className="note">Photo counts unavailable. Open Vault to retry.</p> :
      photos?.length ? <div className="shelf-strip">{photos.map(photo =>
        <a key={photo.id} href={path + '&photo=' + photo.id} title={photo.artist}>
          <img alt="" src={photo.url} referrerPolicy="no-referrer" onError={() => setFailed(ids => [...ids,photo.id])}/>
          <span>{photo.topic} <ArrowUpRight size={15}/></span>
        </a>)}</div> :
        <p className="note">{!data ? 'Loading photos…' : data.remaining ? 'Open Vault to review the remaining photos.' : 'Review complete. Open Saved to revisit your picks or Drafts to build a sequence.'}</p>}
  </section>;
}
