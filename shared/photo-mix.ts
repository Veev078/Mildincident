export const photoMix = {
  style:'People & style', screen:'Film & TV', sound:'Music & nightlife', street:'Street life',
  design:'Objects & design', space:'Architecture', food:'Food rituals', play:'Play & sport', nature:'Land & water', archive:'Lost history'
};
export function validMix(value:unknown):string[]{
 return Array.isArray(value)?Object.keys(photoMix).filter(key=>value.includes(key)):[];
}
