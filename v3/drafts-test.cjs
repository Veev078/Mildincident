const {chromium}=require('playwright'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MI_CHROMIUM||undefined})
 try{
 const open=async()=>{
  const p=await browser.newPage({viewport:{width:390,height:844}})
  p.setDefaultTimeout(5000)
  await p.goto(pathToFileURL(process.cwd()+'/Review.html').href)
  await p.waitForSelector('figure img')
  return p
 }
 const p=await open()
 const click=async label=>{
  await p.getByText(label,{exact:true}).first().click()
  await p.waitForFunction(()=>!document.querySelector('main').inert)
 }
 await click('Show editorial line')
 assert.ok(await p.innerText('figure span'))
 for(let i=0;i<4;i++)await click('Save →')
 await p.locator('nav button').last().click()
 await click('Start draft')
 const ids=await p.evaluate(()=>drafts[0].frames)
 await click('Swap 1 ↔ 2')
 await p.fill('textarea','Check dates and credits')
 await click('Save draft')
 const brief=p.waitForEvent('download');await click('Download brief')
 const txt=require('node:fs').readFileSync(await (await brief).path(),'utf8')
 const urls=await p.evaluate(()=>drafts[0].frames.map(id=>items.find(x=>x.id===id).source))
 assert(txt.includes('Check dates and credits')&&txt.includes(urls[0])&&txt.indexOf(urls[1])>txt.indexOf(urls[0]))
 await p.reload()
 await p.waitForSelector('figure img')
 const check=async page=>{
  const d=await page.evaluate(()=>drafts[0])
  assert.equal(d.note,'Check dates and credits')
  assert.deepEqual(d.frames,[ids[1],ids[0],...ids.slice(2)])
  assert.equal(await page.evaluate(()=>items[0].showLine),true)
 }
 await check(p)
 const file=p.waitForEvent('download');await p.locator('#export').click()
 const q=await open()
 await q.setInputFiles('#json',await (await file).path())
 await q.waitForFunction(()=>drafts.length===1&&!document.querySelector('main').inert)
 await check(q)
 await q.selectOption('select','Global')
 await q.waitForFunction(()=>!document.querySelector('main').inert)
 assert.equal(await q.evaluate(()=>drafts.length),0)
 console.log('Line preference, draft ordering, persistence, transfer and isolation passed')
 }finally{await browser.close()}
})()
