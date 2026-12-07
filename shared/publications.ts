import { z } from 'zod';

const language = z.enum(['en', 'pt-BR', 'es', 'fr']);
export const globalPublication = 'mildincident';
export const brazilPublication = 'mildincident-brasil';

export const publicationProfile = z.object({
  name: z.string().trim().min(1).max(70),
  language,
  researchLanguages: z.array(language).min(1).max(4),
  audience: z.string().trim().max(360),
  identity: z.string().trim().max(500),
  music: z.string().trim().max(420),
  accent: z.enum(['oxblood', 'copper', 'olive', 'indigo']),
  slideContrast: z.enum(['paper', 'ink']),
  slideAlignment: z.enum(['left', 'center', 'right']),
}).strict();
export type PublicationProfile = z.infer<typeof publicationProfile>;
export type PublicationSettings = PublicationProfile & { revision: number };

export function publicationDefaults(id: string, name: string): PublicationProfile {
  const brazil = id === brazilPublication;
  return {
    name, language: brazil ? 'pt-BR' : 'en', researchLanguages: brazil ? ['pt-BR', 'en'] : ['en'],
    audience: brazil ? 'Leitores brasileiros e lusófonos que reconhecem as cenas, os sons e os hábitos do país.'
      : 'Curious readers of a contemporary international culture magazine.',
    identity: brazil ? 'Revista brasileira de cultura visual. Escreva de dentro da cultura, com curiosidade, memória e humor discreto.'
      : 'A visually curious international magazine about overlooked cultural details, familiar objects and surprising creative choices.',
    music: brazil ? 'Explore cenas regionais, gerações e gravações menos óbvias. Deixe a imagem orientar textura e ritmo.'
      : 'Choose specific recordings for texture, scene, pace or a thoughtful contrast.',
    accent: brazil ? 'copper' : 'oxblood', slideContrast: 'paper', slideAlignment: 'left',
  };
}
