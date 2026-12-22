const source=require('node:fs').readFileSync(__dirname+'/index.html','utf8')
const rank=require('node:vm').runInNewContext(source.slice(source.indexOf('function rank('),source.indexOf('const pack='))+';rank')
const assert=require('node:assert/strict')
const rows=Array.from({length:30},(_,id)=>({id,topic:Math.floor(id/10)+1,state:'new'}))
function simulate(adaptive){
 const items=structuredClone(rows),events=[]
 for(let n=0;n<12;n++){
  const x=adaptive?rank(items,events)[0]:items.find(i=>i.state==='new')
  x.state=x.topic===1?'lead':'pass'
  events.push({id:x.id,topic:x.topic})
 }
 return events.map(e=>e.topic)
}
const a=simulate(false),b=simulate(true)
assert.equal(new Set(b).size,3)
assert(b.filter(x=>x===1).length>b.filter(x=>x===2).length)
assert.equal(rank(rows,[])[0].id,0)
console.log('Source order',a.join(''),'adaptive',b.join(''))
