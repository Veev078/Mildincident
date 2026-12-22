document.querySelector('form').onsubmit=async e=>{
 e.preventDefault()
 const b=document.querySelector('button'),msg=document.querySelector('[role=status]')
 b.disabled=true
 try{
  const r=await fetch('/api/session',{method:'POST',headers:{'Content-Type':'application/json','x-mi-action':'1'},body:JSON.stringify({password:document.querySelector('input').value})})
  if(r.ok)location.reload()
  else msg.textContent=r.status===429?'Too many attempts. Try again in five minutes.':'Check your Studio password.'
 }catch{msg.textContent='Could not reach Studio. Try again.'}finally{b.disabled=false}
}
