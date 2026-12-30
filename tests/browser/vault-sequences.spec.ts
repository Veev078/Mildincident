import {test,expect} from '@playwright/test';
import {unzipSync,strFromU8} from 'fflate';
import {readFile} from 'node:fs/promises';
import reserve from '../../v3/refills.json' with {type:'json'};

for(const [edition,topics] of [
 ['Global',['Taiwan · Night market','Dabbawalas','Australia Dairy Company']],
 ['Brasil',['Edifício Itália','Brasília · 2006','Niterói']]
] as const){
 test(edition+' mobile companion search, selection and three-slide fixture ZIP',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.route('https://**/*',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"/>'}));
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button',{name:'Sign in'}).click();
  await page.getByRole('combobox',{name:'Publication',exact:true}).selectOption(edition==='Global'?'mildincident':'mildincident-brasil');
  await expect(page.locator('.shelf-actions a').first()).toHaveAttribute('href',new RegExp(edition));
  const frames=topics.map(topic=>reserve.find(x=>x.topic===topic)!);
  const path='/api/vault/'+edition;
  const snapshot=async()=>await (await page.request.get(path)).json();
  const put=async({revision,data}:any)=>{
   const r=await page.request.put(path,{headers:{'Content-Type':'application/octet-stream','X-MI-Action':'1','If-Match':revision},data:Buffer.from(JSON.stringify(data))});
   expect(r.status()).toBe(200);
  };
  const before=await snapshot();
  before.data??={prior:[],items:[],signals:[],drafts:[],events:[],refs:[]};
  before.data.items=[{...frames[0],state:'lead',refill:true}];
  await put(before);
  await page.reload();
  await page.locator('.shelf-actions').waitFor();
  await page.getByRole('button',{name:'From saves'}).click();
  await page.getByRole('button',{name:'Find companion photos'}).first().click();
  await expect(page.getByText(/added to review/)).toBeVisible();
  const after=await snapshot();
  for(const f of frames.slice(1)){
   const item=after.data.items.find((x:any)=>x.id===f.id);
   expect(item).toBeTruthy();
   item.state='keep';
  }
  await put(after);
  await page.reload();
  const proposal=page.locator('.saved-pair');
  await expect(proposal).toContainText('3 slides');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.locator('.sequence-evidence summary').click();
  await expect(page.locator('.sequence-evidence li')).toHaveCount(3);
  await page.locator('.sequence-evidence').screenshot({path:'.local/'+edition+'-sources.png'});
  await proposal.click();
  await expect(page.locator('.sequence button')).toHaveCount(3);
  await page.getByRole('button',{name:/Open in Studio/}).click();
  await expect(page).toHaveURL(/studio\/vault-/);
  await page.getByLabel('Instagram caption').fill('Fixture · '+edition);
  await page.getByRole('button',{name:'Save changes'}).click();
  await expect(page.getByRole('button',{name:'Download post ZIP'})).toBeEnabled();
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:'.local/'+edition+'-studio.png'});
  await expect(page.locator('.stage img').first()).toBeVisible();
  await page.locator('.carousel').screenshot({path:'.local/'+edition+'-carousel.png'});
  const pending=page.waitForEvent('download',{timeout:10000});
  await page.getByRole('button',{name:'Download post ZIP'}).click();
  const zip=unzipSync(await readFile(await (await pending).path()));
  expect(Object.keys(zip).filter(x=>x.endsWith('.jpg')).sort()).toEqual(['01.jpg','02.jpg','03.jpg']);
  for(const f of frames)expect(strFromU8(zip['notes.txt'])).toContain(f.source);
 });
}

test('manual six-frame handoff retains all selected originals and rejects a seventh',async({page})=>{
 await page.goto('/discover');
 await page.getByLabel('Studio password').fill('fixture-browser-password');
 await page.getByRole('button',{name:'Sign in'}).click();
 await page.locator('.shelf-actions').waitFor();
 const path='/api/vault/Global';
 const {revision,data}=await (await page.request.get(path)).json();
 const photos=reserve.filter(x=>x.edition==='Global'&&x.source.includes('commons.wikimedia.org')).slice(0,7);
 const headers={'X-MI-Action':'1'};
 const snapshot={...data,prior:[],items:photos.map(x=>({...x,state:'keep',refill:true})),signals:[],drafts:[],events:[],refs:[]};
 expect((await page.request.put(path,{headers:{...headers,'Content-Type':'application/octet-stream','If-Match':revision},data:Buffer.from(JSON.stringify(snapshot))})).ok()).toBeTruthy();
 const build=(n:number)=>page.request.post('/api/vault/build/Global',{headers,data:{ids:photos.slice(0,n).map(x=>x.id)}});
 expect((await build(7)).status()).toBe(400);
 const response=await build(6);
 expect(response.status(),await response.text()).toBe(200);
 const {id}=await response.json();
 const {story,assets}=await (await page.request.get('/api/brands/mildincident/stories/'+id)).json();
 expect(story.media.slides.map((slide:any)=>assets.find((a:any)=>slide.id===a.id).source)).toEqual(photos.slice(0,6).map(x=>x.source));
});
