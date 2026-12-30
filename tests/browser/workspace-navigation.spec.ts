import {test,expect} from '@playwright/test';

test('navigation fits phone, tablet and desktop and Vault keeps the active edition',async({page})=>{
 await page.route('https://**/*',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>'}));
 await page.goto('/discover');
 await page.getByLabel('Studio password').fill('fixture-browser-password');
 await page.getByRole('button',{name:'Sign in'}).click();
 await page.locator('.shelf-actions').waitFor();
 const check=async()=>{
  for(const width of [320,390,768,1024,1280]){
   await page.setViewportSize({width,height:844});
   await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
 };
 await check();
 await page.goto('/vault');
 await expect(page.locator('#sync')).toHaveText('Synced');
 await expect(page.locator('header select')).toHaveValue('Global');
 await check();
 await page.locator('header select').selectOption('Brasil');
 await expect(page).toHaveURL(/edition=Brasil/);
 await page.getByRole('link',{name:'Studio',exact:true}).click();
 await expect(page.getByRole('combobox',{name:'Publication',exact:true})).toHaveValue('mildincident-brasil');
 for(const name of ['Studio','Archive','Intelligence','Insights','Discover']){
  await page.getByRole('navigation',{name:'Workspace'}).getByRole('link',{name,exact:true}).click();
  await expect(page.locator('main h1').first()).toContainText(name);
  await check();
 }
});
