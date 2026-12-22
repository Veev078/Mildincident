"""Bounded, link-only collection. Refresh while building a new deck."""
from pathlib import Path
from urllib.parse import urlparse
import html,json,re,sys
from xml.etree import ElementTree as ET
from collect import fetch
feeds=[
 ('Global','IGNANT','https://www.ignant.com/feed/'),
 ('Global','BOOOOOOOM','https://www.booooooom.com/feed/'),
 ('Brasil','Escotilha','https://escotilha.com.br/feed/'),
 ('Brasil','Bula','https://www.revistabula.com/feed/'),
 ('Brasil','Trip','https://revistatrip.uol.com.br/rss'),
 ('Brasil','B9','https://www.b9.com.br/feed/'),
 ('Brasil','TMDQA','https://www.tenhomaisdiscosqueamigos.com/feed/'),
 ('Global','Colossal','https://www.thisiscolossal.com/feed/')]
def links(raw,source):
 if len(raw)>2000000 or b'<!DOCTYPE' in raw.upper():raise ValueError('unsafe feed')
 seen=set();choices=[]
 for item in ET.fromstring(raw).findall('.//item')[:40]:
  url=item.findtext('link','').strip()
  title=html.unescape(item.findtext('title','')).strip()
  u=urlparse(url)
  if not title or u.scheme!='https' or u.netloc!=urlparse(source).netloc or url in seen:continue
  seen.add(url)
  score=len(re.findall(r'fotograf|photo|design|fashion|moda|cinema|históric|archive|street|skate|arquitet|imag|estilo|pavilion|carnaval|futebol|document|veste|trilha|commercial|comercial|film|artista|artist|diretor|nolan|spielberg|personagem|fantasia|galeria|gallery|show|documentário|arte |retrato',title.lower()))
  if score:choices.append((score,title,url))
 return sorted(choices,key=lambda x:-x[0])[:5]
if __name__=='__main__':
 output={'Brasil':[],'Global':[]}
 for edition,name,url in feeds:
  try:
   raw=Path(sys.argv[1],urlparse(url).hostname+'.xml').read_bytes() if len(sys.argv)>1 else fetch(url)
   for _,title,link in links(raw,url):output[edition].append([name+' · '+title,link])
  except Exception as exc:print(name,type(exc).__name__,file=sys.stderr)
 Path('leads.json').write_text(json.dumps(output))
