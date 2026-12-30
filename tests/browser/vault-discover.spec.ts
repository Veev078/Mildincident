import { test, expect } from '@playwright/test';

test('past stories remain reachable while new photos open in the matching edition', async ({page})=>{
  await page.route('https://**/*', route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>'}));
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button',{name:'Sign in'}).click();
  await page.locator('.shelf-actions').waitFor();
  await page.evaluate(async()=>{
    const r=await fetch('/api/brands/mildincident/sourced-story',{method:'POST',headers:{'Content-Type':'application/json','X-MI-Action':'1'},body:JSON.stringify({
      presetId:'art-design',direction:'',title:'Prior collection example',subject:'Painted ticket',kind:'object',date:'1981',place:'Fixture City',
      angle:'A printmaker kept a lightly inked proof.',sourceTitle:'Original register',source:'https://example.org/register',evidence:'The register identifies the retained proof.'
    })});
    if(!r.ok)throw Error('Missing example');
  });
  await page.route('**/api/brands/*/stories', async route=>{
    const response=await route.fetch();
    const rows=await response.json();
    await route.fulfill({json:rows.map((s:any)=>({...s,createdAt:'2026-11-01T00:00:00Z'}))});
  });
  await page.reload();
  await page.getByRole('link',{name:'Archive',exact:true}).click();
  const past=page.getByRole('button',{name:/Previous stories/});
  await expect(past).toBeVisible();
  await expect(page.getByText('Prior collection example')).toHaveCount(0);
  await past.click();
  await expect(page.getByText('Prior collection example')).toBeVisible();
  await page.getByRole('link',{name:'Discover',exact:true}).click();
  await page.getByRole('combobox',{name:'Publication',exact:true}).selectOption('mildincident-brasil');
  const photo=page.locator('.edit-frame > a').first();
  await expect(photo).toHaveAttribute('href',/edition=Brasil/);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  const topic=await photo.locator('.eyebrow').textContent();
  await expect(page.getByLabel(/Custom direction/)).toBeHidden();
  await page.getByRole('button',{name:'Use angle'}).first().click();
  await expect(page.getByLabel(/Custom direction/)).toHaveValue(/.{40}/);
  await expect(page.getByLabel('Discovery preference',{exact:true})).toHaveValue('visual-first');
  await photo.click();
  await expect(page.locator('.name')).toHaveText(topic!);
  await expect(page.locator('header select')).toHaveValue('Brasil');
});

test('refill after an empty Brasil queue preserves decisions and isolates editions',async({page})=>{
 await page.route('https://**/*',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'}));
 await page.setViewportSize({width:390,height:844});
 await page.goto('/discover');
 await page.getByLabel('Studio password').fill('fixture-browser-password');
 await page.getByRole('button',{name:'Sign in'}).click();
 await page.getByRole('combobox',{name:'Publication',exact:true}).selectOption('mildincident-brasil');
 const fill=page.getByRole('button',{name:'Find more photos'});
 await expect(page.locator('.shelf-actions a').first()).toHaveAttribute('href',/Brasil/);
 await fill.click();
 await expect(page.getByText(/16 added to review/)).toBeVisible();
 const read=()=>page.evaluate(async()=>await (await fetch('/api/vault/Brasil')).json());
 const old=await read();
 let kept=0;
 for(const x of old.data.items)if(x.hook)x.state=kept++<8?'keep':'pass';
 const write=()=>page.evaluate(async old=>(await fetch('/api/vault/Brasil',{method:'PUT',headers:{'Content-Type':'application/octet-stream','X-MI-Action':'1','If-Match':old.revision},body:JSON.stringify(old.data)})).status,old);
 expect(await write()).toBe(200);
 await page.reload();
 await expect(page.getByText(/Review photos 0/)).toBeVisible();
 await fill.click();
 await expect(page.getByText(/[1-9][0-9]* added to review/)).toBeVisible();
 await expect(page.getByText(/Saved 8/)).toBeVisible();
 const current=await read();
 expect(current.data.items.slice(0,old.data.items.length)).toEqual(old.data.items);
 expect(new Set(current.data.items.map((x:any)=>x.id)).size).toBe(current.data.items.length);
 expect(await write()).toBe(409);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await page.locator('.edit-frame > a').first().click();
 await page.getByRole('button',{name:/Save →/}).click();
 await expect(page.locator('#sync')).toHaveText('Synced');
 expect((await read()).data.items.filter((x:any)=>x.state==='keep')).toHaveLength(9);
 expect(await page.evaluate(async()=>(await (await fetch('/api/vault/Global')).json()).revision)).toBe('0');
});

test('save a photo mix, reopen it and restrict new photos by edition',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.route('https://**/*',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'}));
 await page.goto('/discover');
 await page.getByLabel('Studio password').fill('fixture-browser-password');
 await page.getByRole('button',{name:'Sign in'}).click();
 const publication=page.getByRole('combobox',{name:'Publication',exact:true});
 await publication.selectOption('mildincident');
 const toggle=page.locator('.mix-toggle');
 await toggle.click();
 await page.getByRole('button',{name:'Lost history'}).click();
 await page.getByRole('button',{name:'Food rituals'}).click();
 await page.getByLabel('Mix name').fill('After hours');
 await page.getByRole('button',{name:'Save mix'}).click();
 await page.reload();
 await toggle.click();
 await page.getByRole('button',{name:'After hours'}).click();
 await page.getByRole('button',{name:'Find more photos'}).click();
 await expect(page.getByText(/added to review/)).toBeVisible();
 const added=await page.evaluate(async()=>(await (await fetch('/api/vault/Global')).json()).data.items.filter((x:any)=>x.refill).map((x:any)=>x.beat));
 expect(added).toContain('food');
 expect(added).toContain('archive');
 expect(added.every((x:string)=>['food','archive'].includes(x))).toBeTruthy();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await publication.selectOption('mildincident-brasil');
 await expect(toggle).toContainText('Wide mix');
 await toggle.click();
 await expect(page.getByText('After hours')).toHaveCount(0);
});

test('build an ordered mobile Studio post from saves and reopen safely',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.route('https://**/*',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'}));
 await page.goto('/discover');
 await page.getByLabel('Studio password').fill('fixture-browser-password');
 await page.getByRole('button',{name:'Sign in'}).click();
 await page.locator('.mix-toggle').waitFor();
 const picks=await page.evaluate(async()=>{
  const path='/api/vault/Global';
  const {data,revision}=await (await fetch(path)).json();
  const saved=data.items.filter((x:any)=>x.hook&&x.source.includes('commons.wikimedia.org/wiki/File:')).slice(0,2);
  for(const x of saved)x.state='keep';
  const result=await fetch(path,{method:'PUT',headers:{'Content-Type':'application/octet-stream','X-MI-Action':'1','If-Match':revision},body:JSON.stringify(data)});
  if(!result.ok)throw Error(await result.text());
  return saved.reverse();
 });
 expect(picks).toHaveLength(2);
 await page.goto('/vault?edition=Global&view=saved&compose=1');
 for(const x of picks)await page.locator('.grid button').filter({hasText:x.topic}).first().click();
 await page.getByLabel('Story angle').fill('Two ways of seeing');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await page.getByRole('button',{name:/Open in Studio/}).click();
 await expect(page).toHaveURL(/studio\/vault-/, {timeout:6000});
 await expect(page.getByText('Two ways of seeing').first()).toBeVisible();
 const id=page.url().split('/').pop()!;
 const w=await (await page.request.get('/api/brands/mildincident/stories/'+id)).json();
 expect(w.story.media.slides.map((s:any)=>w.assets.find((a:any)=>a.id===s.id).source)).toEqual(picks.map((x:any)=>x.source));
 const retry=(edition:string)=>page.evaluate(async({edition,ids})=>{
  const r=await fetch('/api/vault/build/'+edition,{method:'POST',headers:{'X-MI-Action':'1','Content-Type':'application/json'},body:JSON.stringify({ids})});
  return [r.status,(await r.json()).id];
 },{edition,ids:picks.map((x:any)=>x.id)});
 expect(await retry('Global')).toEqual([200,id]);
 expect((await retry('Brasil'))[0]).toBe(409);
});

test('a suggested sequence reaches a checked ZIP without delivery',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.route('https://**/*',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'}));
 await page.goto('/discover');
 await page.getByLabel('Studio password').fill('fixture-browser-password');
 await page.getByRole('button',{name:'Sign in'}).click();
 await page.getByRole('combobox',{name:'Publication',exact:true}).selectOption('mildincident');
 const records=(await import('../../v3/refills.json',{with:{type:'json'}})).default.filter(x=>x.edition==='Global'&&x.source.includes('artic.edu'));
 const ok=await page.evaluate(async records=>{
  const url='/api/vault/Global';
  const snapshot=await (await fetch(url)).json();
  const revision=snapshot.revision;
  const data=snapshot.data??{items:[],events:[],prior:[],refs:[],signals:[],drafts:[]};
  for(const frame of records)data.items=data.items.filter((x:any)=>x.id!==frame.id);
  for(const x of data.items)x.state='pass';
  data.items.push(...records.map(x=>({...x,refill:true,state:'keep'})));
  return (await fetch(url,{method:'PUT',headers:{'Content-Type':'application/octet-stream','X-MI-Action':'1','If-Match':revision},body:JSON.stringify(data)})).ok;
 },records);
 expect(ok).toBe(true);
 await page.reload();
 const pair=page.locator('.saved-pair');
 await expect(pair).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await pair.click();
 await expect(page.locator('.sequence button')).toHaveCount(2);
 await page.getByRole('button',{name:/Open in Studio/}).click();
 await expect(page.getByLabel('Story angle')).toHaveCount(0);
 const download=page.getByRole('button',{name:'Download post ZIP'});
 await expect(download).toBeDisabled();
 await page.getByLabel('Instagram caption').fill('Sunlight falls in stripes.');
 await page.getByRole('button',{name:'Save changes'}).click();
 const stale=await page.evaluate(async()=>{
  const id=location.pathname.split('/').pop();
  const url='/api/brands/mildincident/stories/'+id;
  const w=await (await fetch(url)).json();
  const r=await fetch(url+'/package',{method:'POST',headers:{'X-MI-Action':'1','Content-Type':'application/json'},body:JSON.stringify({revision:w.story.revision+1})});
  return r.status;
 });
 expect(stale).toBe(409);
 const pending=page.waitForEvent('download',{timeout:10000});
 await download.click();
 const {readFile}=await import('node:fs/promises');
 const {unzipSync,strFromU8}=await import('fflate');
 const zip=unzipSync(await readFile(await (await pending).path()));
 expect(Object.keys(zip).sort()).toEqual(['01.jpg','02.jpg','caption.txt','notes.txt']);
 expect(strFromU8(zip['caption.txt'])).toContain('Sunlight falls in stripes.');
 expect(strFromU8(zip['caption.txt'])).toContain('CC BY');
 expect(strFromU8(zip['notes.txt'])).toContain(records[0].source);
 expect(zip['01.jpg'][0]).toBe(255);
});

test('mobile reference changes direction without leaving Discover',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto('/discover');
 await page.getByLabel('Studio password').fill('fixture-browser-password');
 await page.getByRole('button',{name:'Sign in'}).click();
 const link=page.locator('.scene-strip a');
 const show=page.getByRole('button',{name:'Show previews'});
 await page.locator('.shelf-actions').waitFor();
 if(await show.isVisible())await show.click();
 await expect(link).toBeVisible();
 const first=await link.getAttribute('href');
 await page.getByText('Next reference →').click();
 await expect(link).not.toHaveAttribute('href',first!);
 const response=page.waitForResponse(r=>r.url().includes('/api/vault/refill/'));
 await page.getByText('Find similar photos').click();
 expect((await response).status()).toBe(200);
 await expect(page.getByText(/No new photos for this reference/)).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
});
