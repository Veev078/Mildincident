import type { DiscoveryRequest, Idea, PhotoEvidence } from '../../shared/domain.ts';
import type { DiscoveryDirection, ScoutLead } from '../editorial-selection.ts';
import { canPreview, imageRights } from '../rights.ts';
import { normalized } from './sources.ts';

export function visualTerritories(request: DiscoveryRequest, proposed: DiscoveryDirection[] = [], leads: ScoutLead[] = []) {
  const explicit = request.direction.trim();
  const prior = new Set((request.history || []).flatMap(item => [item.subject, ...(item.aliases || [])]).map(normalized));
  const terms = new Map<string, string>();
  const add = (term: string) => {
    const query = term.trim().slice(0, 110);
    const key = normalized(query);
    if (key.length < 5 || key.split(' ').length > 8 || prior.has(key) || terms.has(key)) return false;
    terms.set(key, query);
    return true;
  };
  const pillars = new Set<string>();
  for (const seed of proposed) {
    if (!pillars.has(seed.pillar) && add(seed.query)) pillars.add(seed.pillar);
  }
  if (explicit && !terms.size) return [explicit.slice(0, 110)];
  for (const lead of leads.filter(lead => lead.visualSource)) {
    if (terms.size >= 3) break;
    add(lead.subject);
  }
  if (!terms.size) {
    const context = request.preset.geography.split(',')[0]?.trim();
    for (const topic of request.preset.topics) {
      if (terms.size >= 3) break;
      add([topic.split(/[,;/]/)[0], context].filter(Boolean).join(' '));
    }
  }
  return [...terms.values()].slice(0, 4);
}

export function commissioningAccess(record: PhotoEvidence) {
  if (!record.imageUrl || record.pageContextOnly || record.visualRelation?.role === 'reference') return null;
  const proof = { ...record, relevance: 'exact' as const, vision: true };
  if (imageRights(proof, true).status === 'ready') return 'publish';
  return canPreview(proof) ? 'preview' : null;
}

export function frameSubject(record: PhotoEvidence): Idea {
  return { title: record.title, subject: record.title, kind: record.visualType === 'artwork' ? 'artwork' : 'object', aliases: [],
    date: record.date, place: '', context: [],
    angle: record.description || record.title, sources: [],
    visuals: { note: 'A distinctive visual detail visible in the original frame.', leads: [], strength: 'limited' } };
}
