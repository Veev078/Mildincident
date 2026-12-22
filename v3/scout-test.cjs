const {chromium}=require('playwright'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MI_CHROMIUM||undefined})
 try{
 const p=await browser.newPage({viewport:{width:390,height:844}})
 p.setDefaultTimeout(4000)
 await p.goto(pathToFileURL(process.cwd()+'/Review.html').href)
 await p.waitForSelector('figure')
 assert.deepEqual(await p.evaluate(()=>{
  const source='a.example',pool=[['Photography','https://a.example/new'],['Film','https://b.example/']]
  const history=Array.from({length:5},(_,id)=>({id,state:'pass',publication:source}))
  const sample=h=>stories(pool,[],photoStats(h)).result
  const votes=[{host:source,keep:true,title:'Film',url:'https://a.example/past'}]
  const test=stories([['Design','https://c.example/'],['Film','https://d.example/']],votes)
  return [sample(history.slice(0,4))[0].cool,sample(history)[1].cool,sample(history)[0].host,test.result[0].host]
 }),[false,true,'b.example','d.example'])
 await p.click('#inbox > summary')
 await p.getByText('Keep link',{exact:true}).first().click()
 await p.click('#scout article summary')
 const form=p.locator('#scout form')
 await form.getByPlaceholder('Subject').fill('Street portrait')
 await form.getByPlaceholder('Photographer').fill('Test credit')
 await form.getByPlaceholder('Original HTTPS link').fill('https://example.com/original')
 await form.locator('select').selectOption({index:1})
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 const img=await p.locator('figure img').screenshot()
 const wait=p.waitForEvent('filechooser')
 await form.locator('button').click()
 await (await wait).setFiles({name:'synthetic.png',mimeType:'image/png',buffer:img})
 await p.getByText('Street portrait',{exact:true}).waitFor()
 await p.getByText('Save →',{exact:true}).click()
 await p.waitForFunction(()=>!document.querySelector('main').inert)
 await p.reload();await p.waitForSelector('figure')
 assert(await p.evaluate(()=>signals.length===1&&photoStats(items).get(signals[0].host).saves===1))
 await p.selectOption('header select','Global')
 await p.waitForFunction(()=>!document.querySelector('main').inert)
 assert(await p.evaluate(()=>signals.length===0))
 console.log('Scout ordering, source cooldown, related leads, attribution, mobile layout, persistence and edition separation passed')
 }finally{await browser.close()}
})()
