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
 await expect(page.getByText(/4 added to review/)).toBeVisible();
 const read=()=>page.evaluate(async()=>await (await fetch('/api/vault/Brasil')).json());
 const old=await read();
 let kept=0;
 for(const x of old.data.items)if(x.hook)x.state=kept++<8?'keep':'pass';
 const write=()=>page.evaluate(async old=>(await fetch('/api/vault/Brasil',{method:'PUT',headers:{'Content-Type':'application/octet-stream','X-MI-Action':'1','If-Match':old.revision},body:JSON.stringify(old.data)})).status,old);
 expect(await write()).toBe(200);
 await page.reload();
 await expect(page.getByText(/Review photos 0/)).toBeVisible();
 await fill.click();
 await expect(page.getByText(/4 added to review/)).toBeVisible();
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
