// Editorial connections apply to reviewed catalogue photos only. A raw
// search hit may borrow the same title without showing the same scene.
type Frame={id:string;topic:string;artist:string;state:string;edition:string;source?:string;raw?:boolean;beat?:string;shoot?:string};
const sets:[string,string,string[]][]=[
 ['Global','A city seen through a frame',['Through the glass','Berlin · Window','Rooftop swimming','Transit design']],
 ['Global','Where the lights stay on after dark',['Neon','Seoul','Osaka · 2007','Tokyo Auto Salon','Roller disco','Las Vegas','Pachinko']],
 ['Global','How a room becomes a dance floor',['Roller disco','Buenos Aires','Dance floor','The Soul Partners','DJ booth']],
 ['Global','The things we used to hold to hear a song',['Record digging','Boomboxes','Home listening','Turntables']],
 ['Global','The lunch rush from both sides of the counter',['Taiwan · Night market','Dabbawalas','Australia Dairy Company']],
 ['Global','Where a stranger sits next to you',['Havana','Rizal','Transit design','Air KBZ']],
 ['Global','The choreography of a crowded beach',['Apúlia','Surfing','Beach sport','Kitesurfing']],
 ['Global','Dressing for the crowd',['Cat Woman','Harajuku denizens','Coney Island Mermaid Parade','Love in duplicate','Harajuku · 1985','Harajuku','Street style','Carnival costume']],
 ['Global','The rink before and after dark',['The Hague · Roller rink','Roller disco','Roller derby']],
 ['Global','Where the room ends and the street begins',['Berlin · Window','East Side · New York','Havana']],
 ['Brasil','Da banca de CDs ao palco',['Baile funk em CD','MC Dricka','Ensaio do Monobloco','Olodum · 2010']],
 ['Brasil','O tamanho da gente em duas gravuras de 1835',['Baía do Rio · 1835','Rio · Mata de 1835']],
 ['Brasil','O Rio entre a gravura e a fotografia',['Baía do Rio · 1835','Copacabana · 1947','Ipanema','Copacabana']],
 ['Brasil','A cidade vira quadra',['V-Wang','Futebol no viaduto','Skate na marquise','Skate brasileiro','Salvador · Humaitá','Futebol de areia','Pista de skate']],
 ['Brasil','A sala antes da primeira cena',['Recife · São Luiz','Teatro Oficina','Cine Brasília','Estúdio Abelardo Barbosa']],
 ['Brasil','Um corpo no palco, outro na rua',['Milton Nascimento','Ana Frango Elétrico','Olinda · Frevo','MC Dricka','Olodum · 2010','Maracatu']],
 ['Brasil','As curvas que desenham a cidade',['Edifício Itália','Copan por dentro','Copan','Niterói','Brasília · 2006','Niemeyer']],
 ['Brasil','O que a maré deixa na areia',['Copa','Paracuru','Beira-Mar','Ipanema','Copacabana · 1947']],
 ['Brasil','Fitas, promessas e festa no Pará',['Marajó · Mestre Piticaia','Belém · Círio de Nazaré','Círio · 2010','Mestre Piticaia']],
 ['Brasil','Quem escreve nas paredes?',['UFPB','Porta de aço','São Paulo','Grafite']],
 ['Brasil','O palco começa no figurino',['Carmen Miranda','Caetano Veloso','Gal Costa','MC Dricka','Alessandra Maestrini']]
];
export function assemble(edition:string,frames:Frame[]){
 const saved=frames.filter(x=>x.edition===edition&&!x.raw&&['keep','lead'].includes(x.state));
 const proposals=sets.filter(([e])=>e===edition).flatMap(([,angle,topics])=>{
  const group:Frame[]=[];
  const candidates=saved.filter(x=>topics.includes(x.topic)).sort((a,b)=>
    Number(b.state==='lead')-Number(a.state==='lead')||topics.indexOf(a.topic)-topics.indexOf(b.topic));
  for(const x of candidates){
   if(group.length===3)break;
   if(!group.some(y=>x.id===y.id||x.topic===y.topic||x.artist===y.artist||x.shoot&&x.shoot===y.shoot||x.source&&x.source===y.source))group.push(x);
  }
  if(group.length<2)return [];
  return [{angle,ids:group.map(x=>x.id),score:group.filter(x=>x.state==='lead').length*4+group.length+new Set(group.map(x=>x.beat)).size/4}];
 });
 return proposals.sort((a,b)=>b.score-a.score)[0];
}

// Transfer feedback to related subjects without drowning out exploration.
export function taste(edition:string,history:Partial<Frame>[]){
 const votes=new Map<string,number>();
 for(const [e,,topics] of sets){
  if(e!==edition)continue;
  let positives=0, negatives=0;
  for(const x of history){
   if(x.edition&&x.edition!==edition||x.raw||!x.topic||!topics.includes(x.topic))continue;
   if(x.state==='lead')positives+=2;
   if(x.state==='keep')positives++;
   if(x.state==='pass')negatives++;
  }
  const boost=.32*(positives-negatives)/(4+positives+negatives);
  for(const t of topics)votes.set(t,(votes.get(t)||0)+boost);
 }
 return (topic:string)=>Math.max(-.28,Math.min(.28,votes.get(topic)||0));
}
