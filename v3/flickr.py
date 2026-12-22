"""Bounded local research. Inspect records before packaging."""
import concurrent.futures,hashlib,io,json,re,sys
from pathlib import Path
from urllib.parse import urlencode
from PIL import Image,ImageOps
from collect import fetch

def discover(q):
 url='https://api.openverse.org/v1/images/?'+urlencode(dict(q=q,license='by',source='flickr',page_size=15))
 return json.loads(fetch(url))['results']

def verify(job):
 topic,i=job
 page=i['foreign_landing_url']
 match=re.fullmatch(r'https://www\.flickr\.com/photos/[-\w@.]+/(\d+)/?',page)
 if not match or not i.get('creator') or i.get('mature') or i.get('license')!='by':return
 try:
  doc=fetch(page).decode('utf8','replace')
  terms='https://creativecommons.org/licenses/by/2.0/'
  if not re.search(r'href="'+re.escape(terms)+r'[^"]*"[^>]*rel="license\b',doc):return
  img=re.search(r'<meta property="og:image" content="([^"]+)"',doc)
  if not img or not re.fullmatch(r'https://live\.staticflickr\.com/\d+/'+match[1]+r'_[a-z0-9_]+\.jpg',img[1]):return
  raw=fetch(img[1])
  pic=Image.open(io.BytesIO(raw))
  if pic.format!='JPEG' or min(pic.size)<450 or pic.width*pic.height>20000000:return
  pic=ImageOps.exif_transpose(pic).convert('RGB');pic.thumbnail((920,920))
  key=hashlib.sha256(pic.tobytes()).hexdigest()
  pic.save('media/'+key+'.jpg',quality=88)
  return dict(id=key,topic=topic,name=i.get('title') or match[1],artist=i['creator'],creatorPage=i.get('creator_url'),source=page,license='CC BY 2.0',terms=terms,url=img[1],via='Openverse / Flickr')
 except Exception as e:print('Skipped',match[1],type(e).__name__,file=sys.stderr)

if __name__=='__main__':
 Path('media').mkdir(exist_ok=True)
 jobs=[];seen=set()
 for topic in sys.argv[1:9]:
  cache=Path('query-'+topic+'.json') if re.fullmatch(r'[\w +]+',topic) else None
  data=json.loads(cache.read_text())['results'] if cache and cache.exists() else discover(topic)
  per={}
  for i in data:
   if i['foreign_landing_url'] in seen or per.get(i['creator'],0)>=3:continue
   seen.add(i['foreign_landing_url']);per[i['creator']]=per.get(i['creator'],0)+1
   jobs.append((topic,i))
   if sum(per.values())>=8:break
 with concurrent.futures.ThreadPoolExecutor(4) as executor:
  records={r['id']:r for r in executor.map(verify,jobs) if r}
 Path('results.json').write_text(json.dumps(list(records.values())))
 print(len(jobs),len(records))
