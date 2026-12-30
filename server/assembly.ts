// Editorial connections apply to reviewed catalogue photos only. A raw
// search hit may borrow the same title without showing the same scene.
type Frame={id:string;topic:string;artist:string;state:string;edition:string;source?:string;raw?:boolean;beat?:string;shoot?:string;name?:string;brief?:string};
const sets:[string,string,string[]][]=[
 ['Global','A city seen through a frame',['Through the glass','Berlin · Window','Rooftop swimming','Transit design']],
 ['Global','Where the lights stay on after dark',['Neon','Seoul','Osaka · 2007','Tokyo Auto Salon','Roller disco','Las Vegas','Pachinko']],
 ['Global','How a room becomes a dance floor',['Roller disco','Buenos Aires','Dance floor','The Soul Partners','DJ booth']],
 ['Global','The things we used to hold to hear a song',['Record digging','Boomboxes','Home listening','Turntables']],
 ['Global','How a meal travels from stall to lunchbox to table',['Taiwan · Night market','Dabbawalas','Australia Dairy Company']],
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
 ['Brasil','A cidade vista da calçada, da praça e debaixo do museu',['Edifício Itália','Copan por dentro','Copan','Niterói','Brasília · 2006','Niemeyer']],
 ['Brasil','O que a maré deixa na areia',['Copa','Paracuru','Beira-Mar','Ipanema','Copacabana · 1947']],
 ['Brasil','Fitas, promessas e festa no Pará',['Marajó · Mestre Piticaia','Belém · Círio de Nazaré','Círio · 2010','Mestre Piticaia']],
 ['Brasil','Quem escreve nas paredes?',['UFPB','Porta de aço','São Paulo','Grafite']],
 ['Brasil','O palco começa no figurino',['Carmen Miranda','Caetano Veloso','Gal Costa','MC Dricka','Alessandra Maestrini']]
];
// Match individual record descriptions, independently of the search term.
// A proposal needs different visual roles, not repeated hits for one word.
const studies=[
 {edition:'Global',angle:'Where does the work of feeding a city happen?',roles:[
  /\bstall\b|street vendor/i,/lunchbox|dabbaw|delivery network/i,/restaurant|\bdiner\b|sandwich/i]},
 {edition:'Brasil',angle:'Como muda a escala da cidade quando a câmera se aproxima?',roles:[
  /fachada|calçada/i,/pombal|praça dos três poderes/i,/sob o MAC|museu MAC/i]}
];
function evidence(x:Frame){return [x.name,x.brief].filter(Boolean).join(' ')}
export function editorialAngles(x:Frame){
 if(x.raw)return [];
 return [...sets.filter(([e,,topics])=>e===x.edition&&topics.includes(x.topic)).map(([,angle])=>angle),
  ...studies.filter(s=>s.edition===x.edition&&s.roles.some(role=>role.test(evidence(x)))).map(s=>s.angle)];
}
export function assemble(edition:string,frames:Frame[]){
 const saved=frames.filter(x=>x.edition===edition&&!x.raw&&['keep','lead'].includes(x.state));
 const studiesHere=studies.filter(s=>s.edition===edition);
 const proposals=sets.filter(([e])=>e===edition).flatMap(([,angle,topics])=>{
  const group:Frame[]=[];
  const candidates=saved.filter(x=>topics.includes(x.topic)).sort((a,b)=>
    Number(b.state==='lead')-Number(a.state==='lead')||topics.indexOf(a.topic)-topics.indexOf(b.topic));
  for(const x of candidates){
   if(group.length===6)break;
   if(!group.some(y=>x.id===y.id||x.topic===y.topic||x.artist===y.artist||x.shoot&&x.shoot===y.shoot||x.source&&x.source===y.source))group.push(x);
  }
  if(group.length<2)return [];
  const format=group.length===2?'Comparison in development':
   new Set(group.map(x=>x.beat)).size>1?'Cultural story':'Photo essay';
  return [{angle,format,ids:group.map(x=>x.id),score:Number(group.length>=3)*30+group.filter(x=>x.state==='lead').length*4+group.length+new Set(group.map(x=>x.beat)).size/4}];
 });
 for(const study of studiesHere){
  const series:Frame[]=[];
  for(const role of study.roles){
   const frame=saved.filter(x=>x.source&&role.test(evidence(x))&&!series.some(y=>
    x.id===y.id||x.artist===y.artist||x.source===y.source||x.topic===y.topic||x.shoot&&x.shoot===y.shoot))
    .sort((a,b)=>Number(b.state==='lead')-Number(a.state==='lead'))[0];
   if(frame)series.push(frame);
  }
  if(series.length===study.roles.length)proposals.push({angle:study.angle,format:'Visual study',
   ids:series.map(x=>x.id),score:40+series.filter(x=>x.state==='lead').length*4});
 }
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

// Only public catalogue topics can seed external requests. Never send notes,
// uploaded filenames or user-entered story angles to a search provider.
export function companions(edition:string,anchor:{topic:string;beat:string;source:string}){
 const connections=sets.filter(([e,,topics])=>e===edition&&topics.includes(anchor.topic));
 const related=[...new Set(connections.flatMap(([, ,topics])=>topics))].filter(t=>t!==anchor.topic);
 return {id:'anchor',url:anchor.source,via:'Vault',title:connections[0]?.[1]||anchor.topic,
  beat:anchor.beat,query:anchor.topic.replaceAll(' · ',' '),related};
}
