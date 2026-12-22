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
