const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MI_CHROMIUM||undefined});
 try{
 for(const width of [390,1440]){
 const p=await browser.newPage({viewport:{width,height:844},hasTouch:true});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(pathToFileURL(__dirname+'/index.html').href);
 const click=t=>p.getByText(t,{exact:true}).click({timeout:3000});
 await p.waitForSelector('h1');
 const files=[];
 for(const color of ['red','blue','green']){
 const src=await p.evaluate(c=>{const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');ctx.fillStyle=c;ctx.fillRect(0,0,300,150);return canvas.toDataURL()},color);
 files.push({name:color+'.png',mimeType:'image/png',buffer:Buffer.from(src.split(',')[1],'base64')})
 }
 await p.locator('input[type=file]').setInputFiles([...files,files[0]]);
 await p.waitForSelector('figure img');
 assert.match(await p.innerText('#status'),/3 added · 1 duplicates/);
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 const box=await p.locator('figure img').boundingBox();
 await p.mouse.move(box.x+110,box.y+70);await p.mouse.down();await p.mouse.move(box.x+210,box.y+70);await p.mouse.up();
 await p.getByText('Review 2').waitFor({timeout:3000});
 await click('★ Build');await click('← Pass');await click('↶ Undo');await click('← Pass');
 p.on('dialog',d=>d.accept());await click('Clear passed previews');
 await p.waitForFunction(()=>document.querySelector('#clear').hidden);
 await p.reload();await click('Vault 2');assert.equal(await p.locator('.grid img').count(),2);
 await click('Leads 1');assert.equal(await p.locator('.grid img').count(),1);
 const download=p.waitForEvent('download');await click('Export picks');
 const result=JSON.parse(require('fs').readFileSync(await (await download).path()));
 assert.deepEqual(result.items.map(i=>i.state),['keep','lead']);assert(!JSON.stringify(result).includes('data:image'));
 await p.selectOption('select','Global');await click('Vault 0');
 assert.deepEqual(errors,[]);console.log(width,'passed');await p.close()
 }
 }finally{await browser.close()}
})()
