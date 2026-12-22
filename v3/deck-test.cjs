const count=Number(process.argv[2]||12)
const {chromium}=require('playwright'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MI_CHROMIUM||undefined})
 try{
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
 page.setDefaultTimeout(3500)
 await page.goto(pathToFileURL(process.cwd()+'/Review.html').href)
 for(const edition of ['Brasil','Global']){
  await page.selectOption('select',edition)
  await page.getByText('Review '+count+'',{exact:true}).waitFor()
  const topic=await page.evaluate(()=>document.querySelector('section summary').textContent.split(' · ')[0])
  for(let n=count;n>0;n--){
   await page.getByText('Review '+n,{exact:true}).waitFor()
   await page.locator('figure img').evaluate(i=>i.decode())
   const match=(await page.innerText('section summary')).startsWith(topic+' · ')
   const btn=page.getByText(n===count?'★ Build':match?'Save →':'← Pass',{exact:true})
   assert((await btn.boundingBox()).y+50<844)
   await btn.tap()
  }
  await page.getByText('Leads 1',{exact:true}).tap()
  await page.getByText('Opening',{exact:true}).waitFor()
  console.log(edition,topic,'frames decoded, three-frame proposal ready')
 }
 }finally{await browser.close()}
})()
