import json,urllib.parse,urllib.request,subprocess,re,html,os
from pathlib import Path
from PIL import Image, ImageOps
def fetch(url):
 return subprocess.check_output(['curl','-fsS','--max-filesize','15000000','--max-time','20','-A','Mildincident/0.1 (https://github.com/Veev078/Mildincident)',url])
def category(name):
 q=dict(action='query',generator='categorymembers',gcmtitle='Category:'+name,gcmtype='file',gcmlimit=35,prop='imageinfo',iiprop='url|extmetadata|size',iiurlwidth=800,format='json')
 d=json.loads(fetch('https://commons.wikimedia.org/w/api.php?'+urllib.parse.urlencode(q)))
 if 'error' in d:raise ValueError(d['error']['code'])
 return list(d.get('query',{}).get('pages',{}).values())
import io,hashlib,sys,concurrent.futures
def candidate(pair):
 n,x=pair
 i=x['imageinfo'][0]
 m=i['extmetadata']
 def val(k):return html.unescape(re.sub('<[^>]*>','',m.get(k,{}).get('value',''))).strip()
 lic=val('LicenseShortName')
 if not re.fullmatch('CC BY [234]\\.0|CC0',lic) or min(i['width'],i['height'])<900 or not urllib.parse.urlparse(i['url']).path.lower().endswith(('.jpg','.jpeg')):return
 if not val('Artist') or not val('LicenseUrl') or not i.get('thumburl'):return
 return dict(topic=n,name=x['title'][5:],source=i['descriptionurl'],artist=val('Artist'),license=lic,terms=val('LicenseUrl'),url=i['thumburl'],original=i['url'])
def download(row):
 try:
  url=row['url']
  if urllib.parse.urlparse(url).hostname not in ('upload.wikimedia.org','thumb.wikimedia.org'):return
  try:b=fetch(url)
  except subprocess.CalledProcessError:
   if not row['original'].startswith('https://upload.wikimedia.org/'):return
   b=fetch(row['original'])
  pic=Image.open(io.BytesIO(b))
  if pic.format!='JPEG' or pic.width*pic.height>40000000:return
  pic=ImageOps.exif_transpose(pic).convert('RGB');pic.thumbnail((850,850))
  row['id']=hashlib.sha256(pic.tobytes()).hexdigest()
  pic.save('media/'+row['id']+'.jpg',quality=85)
  return row
 except Exception as e: print(str(e)[:60],file=sys.stderr)
if __name__=='__main__':
 Path('media').mkdir(exist_ok=True)
 rows=[]
 for n in sys.argv[1:]:
  path=Path(n+'.json')
  data=json.loads(path.read_text()) if path.exists() else category(n)
  valid=list(filter(None,(candidate((n,x)) for x in data)))
  rows+=valid[::max(1,len(valid)//7)][:8]
 with concurrent.futures.ThreadPoolExecutor(3) as pool:
  results=list(filter(None,pool.map(download,rows)))
 Path('results.json').write_text(json.dumps(results))
 print(len(rows),len(results))
