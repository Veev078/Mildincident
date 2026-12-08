import { normalized } from './providers/sources.ts';

// These phrases make a concrete claim about who acted or what a creator intended.
// A visual resemblance, a metaphor or an internal pitch cannot establish them.
const riskyClaims = [
  { label: 'a religious officiant', claim: /\b(priest|clergyman|padre|sacerdot\w*|bispo|pretre|eveque|cure)\b/,
    support: /\b(priest|clergy|bishop|padre|sacerdot\w*|bispo|prete\w*|eveque|cure)\b/ },
  { label: 'a religious blessing', claim: /\b(benze\w*|bless\w*|abenc\w*|bendi\w*)\b/,
    support: /\b(benze\w*|bless\w*|abenc\w*|bendi\w*)\b/ },
  { label: 'specific creator intent', claim: /\b(on purpose|purposefully|deliberately|intentionally|look(?:s|ed)? deliberate|designed specifically to|designed to make|de proposito|de caso pensado|intencionalmente|feito para dificultar|concu pour rendre|a proposito|deliberadamente)\b/,
    support: /\b(intent(?:s|ion\w*)?|intend(?:s|ed|ing)?|in order to|the aim was|the goal was|on purpose|wanted to|propos\w*|objetivo|quis|pretend\w*|pour que|a fin de)\b/ },
  { label: 'a popularity or viral claim', claim: /\b(went viral|became an overnight sensation|sold out in minutes|viralizou|viralizo|devenu viral)\b/,
    support: /\b(viral\w*|million views|milhoes de visualizacoes|sold out|esgot\w*|vendu)\b/ },
];

export function unsupportedClaims(copy: string, evidence: string[]) {
  const text = normalized(copy);
  const sources = normalized(evidence.join(' '));
  return riskyClaims.filter(item => item.claim.test(text) && !item.support.test(sources)).map(item => item.label);
}

export function cleanAudienceCopy(copy: string) {
  return copy
    .replace(/\s*\(\s*\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)\s*\)/gi, '')
    .replace(/\s*\[(?:source|fonte|fuente|[^\]\s]+\.[a-z]{2,})\]\(https?:\/\/[^\s)]+\)/gi, '')
    .replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/gi, '$1')
    .trim();
}
