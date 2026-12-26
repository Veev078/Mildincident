import sharp from 'sharp';

// Retain only a tiny luminance signature for duplicate checks. A centre
// sample also catches a different upload with slightly tighter framing.
export async function photoPrint(bytes:Buffer){
 const data=await sharp(bytes,{limitInputPixels:12000000}).resize(20,20,{fit:'fill'}).greyscale().raw().toBuffer();
 return data.toString('base64');
}
export function samePhoto(a?:string,b?:string){
 if(!a||!b)return false;
 if(a===b)return true;
 if(a.length!==536||b.length!==536)return false;
 const x=Buffer.from(a,'base64'),y=Buffer.from(b,'base64');
 if(x.length!==400||y.length!==400)return false;
 function close(left:Buffer,right:Buffer,inset:number){
  let error=0;
  for(let i=0;i<400;i++){
   const coord=(n:number)=>inset+(n+.5)*(20-inset*2)/20-.5;
   const u=coord(i%20),v=coord(Math.floor(i/20)),s=Math.floor(u),t=Math.floor(v);
   const k=s+t*20,dx=u-s,dy=v-t;
   const p=inset===0?left[i]:(1-dy)*((1-dx)*left[k]+dx*left[k+1])+dy*((1-dx)*left[k+20]+dx*left[k+21]);
   error+=Math.abs(p-right[i]);
   if(error>400*(inset?6:4))return false;
  }
  return true;
 }
 return close(x,y,0)||close(x,y,1)||close(y,x,1);
}
