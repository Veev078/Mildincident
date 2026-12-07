import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { KnowledgeEntry, KnowledgeInput, KnowledgeUse } from '../shared/knowledge.ts';
import { brazilPublication } from '../shared/publications.ts';
import { AppError } from './errors.ts';

const norm = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
const terms = (value: string) => new Set(norm(value).split(' ').filter(word => word.length >= 4));
const prefix = 'knowledge-v3/';
type Builtin = KnowledgeInput & { scope: string };

const common = { provenance: 'MILDINCIDENT editorial practice, reviewed December 2026', confidence: 'medium' as const };
const audienceReport = 'Muse · Brasil Audience & Cultural Intelligence · December 7, 2026';
const memeReport = 'Muse · Brasil Instagram & Meme Creative Intelligence · December 7, 2026';
const photographyReport = 'Muse · Brasil Story Discovery & Photography Playbook · December 7, 2026';
const integrationReport = 'Muse · Brasil AI Integration Brief · December 7, 2026';
const defaults: Builtin[] = [
  { ...common, scope: 'universal', title: 'Familiar detail, surprising use', kind: 'mechanism', basis: 'editorial guidance',
    note: 'Start on a recognizable object, habit or sound. Find its unexpected documented use, a concrete creative choice or a contradiction readers can picture. A fascinating historical story can stand on its own.',
    limitations: 'These are commissioning preferences. They do not establish audience performance.', uses: ['discovery', 'writing'], tags: [] },
  { ...common, scope: 'universal', title: 'A frame with a job', kind: 'mechanism', basis: 'editorial guidance',
    note: 'Use a strong documentary frame on its own when it carries the story. Add a second image for evidence or contrast. Make an overlay short and accurate; it may create recognition, curiosity or an emotional turn.',
    limitations: 'Only verified originals and applicable asset rights establish what can be exported.', uses: ['photography', 'discovery'], tags: [] },
  { ...common, scope: 'publication/' + brazilPublication, provenance: audienceReport, title: 'Português de dentro da cena', kind: 'language', basis: 'editorial guidance',
    note: 'Escreva para quem conhece o Brasil. Comece com uma ação, fala ou detalhe visível. Preserve termos locais e evite explicar costumes familiares como se o público estivesse visitando o país.',
    limitations: 'Use gíria só quando couber na voz da cena e na fonte.', uses: ['discovery', 'writing'], tags: [] },
  { ...common, scope: 'publication/' + brazilPublication, provenance: integrationReport, title: 'Cenas locais e memória digital', kind: 'mechanism', basis: 'editorial guidance',
    note: 'Alterne territórios de cultura popular, futebol, estética, memória digital, música e cotidiano. Pesquise publicações locais e os próprios criadores em português, incluindo cenas do Norte, Nordeste, Centro-Oeste e Sul.',
    limitations: 'Observe a cobertura regional ao longo de vários lotes. Exemplos de humor orientam mecanismos, jamais reprodução de posts.', uses: ['discovery', 'photography'], tags: [] },
  { ...common, scope: 'publication/' + brazilPublication, provenance: photographyReport, title: 'Futebol vivido e documentado', kind: 'source', basis: 'editorial guidance',
    note: 'Para futebol de bairro, procure o nome do campeonato, time, campo, organizador, data e fotógrafo. Considere o quadro amplo como contexto quando o local e a atividade forem demonstráveis. Preserve a distinção entre jogo, torcida e encenação.',
    limitations: 'O nome da cidade não demonstra que a foto mostra a partida.', uses: ['discovery', 'photography'], tags: ['futebol', 'várzea', 'campeonato', 'torcida'] },
  { ...common, scope: 'publication/' + brazilPublication, provenance: memeReport, title: 'Humor de reconhecimento', kind: 'experiment', basis: 'hypothesis',
    note: 'Use ironia discreta quando o fato faz a graça. Um bordão pode orientar a estrutura de uma história; apure a origem, a circulação e o contexto antes de atribuí-lo. Uma lembrança compartilhada precisa de geração, lugar e objeto específicos.',
    limitations: 'Uma amostra de curtidas não mede envio, alcance ou causalidade; material viral continua sujeito a direitos.', uses: ['discovery', 'writing'], tags: ['humor', 'meme', 'internet', 'nostalgia', 'digital', 'memória'] },
  { ...common, scope: 'publication/' + brazilPublication, provenance: integrationReport, title: 'A capa tem leitura própria', kind: 'mechanism', basis: 'editorial guidance',
    note: 'Teste a primeira imagem em tela pequena, sem depender da legenda. Um detalhe reconhecível, uma expressão ou contraste visual já pode carregar a capa. Use legenda legível e fontes claras. Nomeie a prática e o lugar com precisão.',
    limitations: 'Uma pergunta literal e um número fixo de frases são opções de edição.', uses: ['photography', 'writing'], tags: [] },
  { ...common, scope: 'publication/' + brazilPublication, provenance: audienceReport, title: 'Leitura móvel e alcance regional',
    kind: 'evidence', basis: 'documented evidence',
    note: 'A síntese de 18 estudos descreve consumo móvel e mostra por que a redação deve considerar leitores fora das capitais, fontes identificáveis e imagens legíveis em telas pequenas.',
    limitations: 'Evidência secundária; cobertura regional desigual e sem pesquisa primária com leitores desta publicação.', uses: ['writing', 'photography'], tags: [] },
  { ...common, scope: 'publication/' + brazilPublication, provenance: memeReport, title: 'As métricas públicas têm limites',
    kind: 'evidence', basis: 'documented evidence',
    note: 'A avaliação observou curtidas e seguidores em janelas curtas. Use referências como pistas de forma, reconhecimento e linguagem; evite apresentar uma hipótese estética como desempenho comprovado.',
    limitations: 'Sem acesso a alcance, compartilhamentos ou salvamentos; janelas, idades dos posts e colaborações diferem.', uses: ['discovery', 'writing'],
    tags: ['humor', 'meme', 'viral', 'reels', 'instagram'] },
  { ...common, scope: 'publication/' + brazilPublication, provenance: photographyReport, title: 'A trilha segue a cena e o ritmo', kind: 'experiment', basis: 'hypothesis',
    note: 'Experimente gravações de samba, MPB, funk, pagode, rap, forró, manguebeat, axé, tecnobrega e cenas eletrônicas regionais. Use a relação com lugar ou textura e considere artistas menos óbvios.',
    limitations: 'Hipótese criativa. Verificar a gravação no catálogo; disponibilidade no Instagram pode variar.', uses: ['music'], tags: [] },
];

export class KnowledgeStore {
  readonly db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }

  scopes(brand: string, preset?: string) {
    return [...(preset ? ['preset/' + brand + '/' + preset] : []), 'publication/' + brand, 'universal'];
  }

  list(brand: string, preset?: string) {
    const scopes = this.scopes(brand, preset);
    const statement = this.db.prepare('SELECT value FROM workspace_meta WHERE key>=? AND key<? ORDER BY key LIMIT 100');
    return scopes.flatMap(scope => {
      const key = prefix + scope + '/';
      const saved = statement.all(key, key + '\uffff').map(row => JSON.parse(String(row.value)) as KnowledgeEntry);
      const seeded = defaults.filter(entry => entry.scope === scope).map((entry, index) => ({ ...entry, id: 'foundation-' + index, updatedAt: '' }));
      return [...new Map([...seeded, ...saved].map(entry => [entry.id, entry])).values()];
    });
  }

  add(scope: string, input: KnowledgeInput) {
    const fingerprint = createHash('sha256').update(input.kind + '|' + norm(input.note)).digest('hex');
    const entry: KnowledgeEntry = { ...input, id: fingerprint, scope, updatedAt: new Date().toISOString() };
    const saved = this.db.prepare('INSERT OR IGNORE INTO workspace_meta (key,value) VALUES (?,?)').run(prefix + scope + '/' + fingerprint, JSON.stringify(entry));
    if (!saved.changes) throw new AppError(409, 'knowledge_duplicate', 'This note already exists in the selected scope.');
    return entry;
  }

  remove(scope: string, id: string) {
    const result = this.db.prepare('DELETE FROM workspace_meta WHERE key=?').run(prefix + scope + '/' + id);
    if (!result.changes) throw new AppError(404, 'knowledge_missing', 'This knowledge note is unavailable.');
  }

  context(brand: string, preset: string, use: KnowledgeUse, query: string) {
    const tokens = terms(query);
    const scopes = this.scopes(brand, preset);
    return this.list(brand, preset).filter(entry => entry.uses.includes(use)).flatMap(entry => {
      const matches = [...terms(entry.tags.join(' '))].filter(token => tokens.has(token)).length;
      if (entry.tags.length && !matches) return [];
      return [{ entry, rank: matches * 4 + scopes.length - scopes.indexOf(entry.scope) }];
    }).sort((a, b) => b.rank - a.rank || b.entry.updatedAt.localeCompare(a.entry.updatedAt)).slice(0, 5)
      .map(({ entry }) => ({ kind: entry.kind, basis: entry.basis, note: entry.note, provenance: entry.provenance,
        limitations: entry.limitations, confidence: entry.confidence }));
  }
}
