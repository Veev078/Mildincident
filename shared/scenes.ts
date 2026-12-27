// These are editorial references. The photo search only receives a fixed query.
export type Scene={id:string;title:string;via:string;url:string;beat:string;query:string;related:string[]};
export const scenes:Record<string,Scene[]>={
 Global:[
 {id:'fruits',title:'Harajuku street portraits',via:'Pinterest',url:'https://www.pinterest.com/pin/615937686584593845/',beat:'style',query:'tokyo street fashion',related:['Harajuku denizens','Cat Woman']},
 {id:'night',title:'Shinjuku after dark',via:'r/analog',url:'https://www.reddit.com/r/analog/comments/17x228z/nights_in_shinjuku_cinestill_800t400d_canon_new/',beat:'street',query:'tokyo night cinestill',related:[]},
 {id:'nyc',title:'New York on four wheels',via:'Jenkem',url:'https://www.jenkemmag.com/home/2022/10/05/capturing-the-grit-of-nyc-on-film-with-photographer-jacob-consenstein/',beat:'play',query:'new york skateboarding',related:[]},
 {id:'portraits',title:'Portraits and songs',via:'BOOOOOOOM',url:'https://www.booooooom.com/projects/portraits-songs/',beat:'sound',query:'musician portrait backstage',related:[]},
 {id:'grain',title:'Skate spots in black and white',via:'r/analog',url:'https://www.reddit.com/r/analog/comments/18i4qjm/10_skateboarding_shots_on_blackwhite_film_35mm120/',beat:'play',query:'skateboarding black white film',related:[]},
 {id:'rooms',title:'The bedroom as a pinboard',via:'Jenkem',url:'https://www.jenkemmag.com/home/2018/05/15/look-inside-skateboarders-bedrooms/',beat:'space',query:'bedroom wall posters',related:[]}
 ],
 Brasil:[
 {id:'fluxo',title:'Do fluxo da rua ao funk',via:'ZUM',url:'https://revistazum.com.br/entrevistas/do-fluxo-da-rua-do-funk/',beat:'sound',query:'baile funk',related:['Baile funk em CD']},
 {id:'rio',title:'Carnaval carioca em filme',via:'r/analog',url:'https://www.reddit.com/r/analog/comments/1ro33oe/carnaval_in_rio_de_janeiro_nikon_f3_28mm_gold200/',beat:'style',query:'carnaval rio de janeiro bloco',related:[]},
 {id:'onda',title:'O Rio na linha da água',via:'Pinterest',url:'https://www.pinterest.com/pin/727683252337205370/',beat:'nature',query:'rio de janeiro surf',related:['Copa']},
 {id:'sp',title:'A turma do skate em São Paulo',via:'Jenkem',url:'https://www.jenkemmag.com/home/2025/05/20/meet-the-sao-paulo-crew-making-waves-in-we-have-to-do-it-again/',beat:'play',query:'sao paulo skate',related:['V-Wang']},
 {id:'rua',title:'São Paulo a pé',via:'r/saopaulo',url:'https://www.reddit.com/r/saopaulo/comments/18gz2w3/como_eu_vejo_s%C3%A3o_paulo/',beat:'street',query:'sao paulo street photography',related:[]},
 {id:'baile',title:'A pista do baile carioca',via:'Pinterest',url:'https://www.pinterest.com/pin/in-pictures-rios-baile-funk-culture--169236898485867404/',beat:'sound',query:'funk carioca baile',related:[]}
 ]
};
