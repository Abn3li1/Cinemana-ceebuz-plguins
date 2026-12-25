// The picture size of an MPEG-TS piece, read from its H.264 header (SPS), for playlists that state no resolution.
// build.mjs puts this file in front of the plugins that need it. Same code as Reelora's ts-size.mjs.
function tsSize(bytes){
 const streams=new Map();
 for(let p=0;p+188<=bytes.length&&bytes[p]===0x47;p+=188){
  const control=bytes[p+3]>>4&3;if(!(control&1))continue;
  const from=p+4+(control===3?1+bytes[p+4]:0);if(from>=p+188)continue;
  const pid=(bytes[p+1]&31)<<8|bytes[p+2];
  if(!streams.has(pid))streams.set(pid,[]);
  const out=streams.get(pid);for(let i=from;i<p+188;i++)out.push(bytes[i]);
 }
 for(const data of streams.values())for(let i=0;i+8<data.length;i++){
  if(data[i]||data[i+1]||data[i+2]!==1||(data[i+3]&31)!==7)continue;
  const size=spsSize(data.slice(i+4,i+132));if(size)return size;
 }
 return null;
}
function spsSize(raw){
 const b=[];for(let i=0;i<raw.length;i++){if(i>1&&raw[i]===3&&!raw[i-1]&&!raw[i-2])continue;b.push(raw[i])}
 let at=24;const bit=()=>{if(at>=b.length*8)throw Error('Short SPS');const v=b[at>>3]>>7-(at&7)&1;at++;return v};
 const bits=n=>{let v=0;while(n--)v=v*2+bit();return v};
 const ue=()=>{let z=0;while(!bit())if(++z>31)throw Error('Bad SPS');return 2**z-1+bits(z)};
 const se=()=>{const v=ue();return v&1?(v+1)/2:-v/2};
 try{
  ue();let chroma=1;
  if([100,110,122,244,44,83,86,118,128].includes(b[0])){
   chroma=ue();if(chroma===3)bit();ue();ue();bit();
   if(bit())for(let i=0;i<(chroma===3?12:8);i++)if(bit()){let last=8,next=8;for(let j=0;j<(i<6?16:64);j++){if(next)next=(last+se()+256)%256;last=next||last}}
  }
  ue();const order=ue();if(!order)ue();else if(order===1){bit();se();se();for(let n=ue();n>0;n--)se()}
  ue();bit();
  let width=(ue()+1)*16,height=(ue()+1)*16;const frames=bit();if(!frames){height*=2;bit()}bit();
  if(bit()){const x=chroma===1||chroma===2?2:1,y=(chroma===1?2:1)*(2-frames);width-=(ue()+ue())*x;height-=(ue()+ue())*y}
  return width>=160&&width<=8192&&height>=90&&height<=4400?{width,height}:null;
 }catch{return null}
}

// Quality (1080, 720…) of a media playlist's piece at the given share of its length; 0 when it cannot be read.
async function pieceQuality(playlist, url, headers, share) {
  try {
    const pieces = String(playlist).split('\n').map(l => l.trim()).filter(l => l && l.charAt(0) !== '#');
    if (!pieces.length) return 0;
    const res = await fetch(new URL(pieces[Math.floor(pieces.length * share)], url).href, { headers: Object.assign({}, headers, { 'Range': 'bytes=0-131071' }) });
    if (!res.ok) return 0;
    const size = tsSize(new Uint8Array(await res.arrayBuffer()).subarray(0, 131072));
    return size ? cardWidthQuality(size.width) : 0;
  } catch (e) { return 0; }
}
