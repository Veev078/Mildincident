from pathlib import Path
import json,base64,sys
root=Path(__file__).parent
text=(root/'index.html').read_text()
rows=[]
if len(sys.argv)>1:
 for i in json.loads(Path(sys.argv[1]).read_text()):
  b=(Path('media')/(i['id']+'.jpg')).read_bytes()
  i.update(src='data:image/jpeg;base64,'+base64.b64encode(b).decode(),state='new')
  rows.append(i)
text=text.replace('/*PACK*/[]',json.dumps(rows).replace('<',r'\u003c'))
if len(sys.argv)>2:
 text=text.replace('/*FEEDS*/{}',json.dumps(json.loads(Path(sys.argv[2]).read_text())).replace('<',r'\u003c'))
Path('Review.html').write_text(text)
