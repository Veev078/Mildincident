const {chromium}=require('playwright'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MI_CHROMIUM||undefined})
 try{
 const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
 p.setDefaultTimeout(5000)
 await p.goto(pathToFileURL(process.cwd()+'/Review.html').href)
 const ready=()=>p.waitForFunction(()=>!document.querySelector('main').inert)
 const input=async data=>{
  await p.setInputFiles('#json',{name:'picks.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  await ready()
 }
 for(const edition of ['Brasil','Global']){
  await p.selectOption('select',edition);await ready()
  const batch=await p.evaluate(()=>items.map(({id,topic,artist,shoot})=>({id,topic,artist,shoot})))
  assert.equal(new Set(batch.map(i=>i.shoot)).size,batch.length)
  await input({edition:'wrong',items:[]});assert.match(await p.innerText('#status'),/matching/)
  const data={edition,items:[{id:batch[0].id,state:'lead'},{id:'f'.repeat(64),state:'keep',topic:batch[0].topic}]}
  await input(data);await input(data)
  assert.deepEqual(await p.evaluate(()=>[prior.length,events.length]),[1,1])
  await p.click('#undo');await ready()
  const topics=[]
  for(let n=batch.length;n>0;n--){
   await p.getByText('Review '+n,{exact:true}).waitFor()
   await p.locator('figure img').evaluate(i=>i.decode())
   topics.push(await p.innerText('.name'))
   const b=p.getByText('Save →',{exact:true})
   assert((await b.boundingBox()).y+50<844)
   await b.tap();await ready()
  }
  assert.equal(new Set(topics.slice(0,10)).size,10)
  await p.locator('nav button').last().click()
  const sequences=await p.evaluate(()=>proposals(items).map(([a,g])=>g.map(x=>x.artist)))
  assert(sequences.some(s=>s.length===3))
  assert(sequences.every(g=>new Set(g).size===g.length))
  assert.equal(await p.locator('section h2').count(),sequences.length)
  await p.reload();await ready();await p.selectOption('select',edition);await ready()
  assert.equal(await p.evaluate(()=>items.filter(i=>i.state==='keep').length),batch.length)
  console.log(edition,batch.length,'decoded',new Set(topics).size,'themes',sequences.length,'ideas')
 }
 }finally{await browser.close()}
})()
