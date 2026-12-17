const sharp = require("sharp");
const host="https://hubsoft-erp-customer-content.s3.sa-east-1.amazonaws.com/";
async function fingerprint(buffer){
 const pixels=await sharp(buffer,{limitInputPixels:24000000}).rotate().resize(9,9,{fit:"fill"}).greyscale().raw().toBuffer();
 if(Math.max(...pixels)-Math.min(...pixels)<12)return "blank";
 // Horizontal and vertical gradients resist resizing and JPEG recompression.
 const bytes=Buffer.alloc(16);
 for(let i=0;i<64;i++){
  const p=i+Math.floor(i/8);
  if(pixels[p]>pixels[p+1])bytes[i>>3]|=1<<(i%8);
  if(pixels[p]>pixels[p+9])bytes[8+(i>>3)]|=1<<(i%8);
 }
 return bytes.toString("hex");
}
async function download(url){
 if(typeof url!=="string"||!url.startsWith(host))throw new Error("Origem inválida");
 const res=await fetch(url,{signal:AbortSignal.timeout(7000),redirect:"error"});
 const limit=10*1024*1024;
 if(!res.ok||Number(res.headers.get("content-length"))>limit){
  await res.body?.cancel();
  throw new Error("Imagem indisponível");
 }
 const chunks=[];
 let size=0;
 for await(const chunk of res.body){
  size+=chunk.length;
  if(size>limit)throw new Error("Imagem grande");
  chunks.push(chunk);
 }
 const data=Buffer.concat(chunks);
 if(!["jpeg","png","webp","heif","avif"].includes((await sharp(data).metadata()).format))throw new Error("Formato inválido");
 return fingerprint(data);
}
async function scan(images){
 const hashes=[];
 for(const image of images){
  let hash=null;
  for(const url of new Set([image.link_thumb,image.link].filter(Boolean))){
   try{hash=await download(url);break;}catch{ /* Try the original if the thumbnail is unavailable. */ }
  }
  hashes.push(hash);
 }
 return hashes;
}
function similar(a,b){
 let diff=0;
 for(let i=0;i<32;i+=4){
  let n=parseInt(a.slice(i,i+4),16)^parseInt(b.slice(i,i+4),16);
  while(n){diff++;n&=n-1;}
  if(diff>8)return false;
 }
 return true;
}
function matches(rows){
 const bands=new Map(),found=new Map();
 function flag(a,b){
  if(!found.has(a.number))found.set(a.number,[]);
  const list=found.get(a.number);
  if(list.length<12)list.push({photo:a.photo,other:b.number,otherPhoto:b.photo,identical:a.hash===b.hash});
 }
 // Eight differences can touch all eight bands only if each differs in one bit.
 for(const {number,hashes} of rows){
  for(const [index,hash] of hashes.entries()){
   if(!hash||hash==="blank")continue;
   const current={number,hash,photo:index+1};
   const seen=new Set();
   // Nine disjoint bands cover 128 bits, so one must match.
   const bits=BigInt("0x"+hash);
   for(let i=0;i<9;i++){
    const key=i*65536+Number((bits>>BigInt(i*14))&(i===8?65535n:16383n));
    if(!bands.has(key))bands.set(key,[]);
    const bucket=bands.get(key);
    for(const prior of bucket){
     if(prior.number===number||seen.has(prior))continue;
     seen.add(prior);
     if(similar(hash,prior.hash)){flag(current,prior);flag(prior,current);}
    }
    bucket.push(current);
   }
  }
 }
 return found;
}
async function compare(db,rows){
 const all=await db.query(`select a.number,a.evidence->'hashes' hashes
 from service_order_audit a join equipment_recovery_snapshots s
 on s.os_number=a.number and s.os_id::text=a.source_id and s.closed_at=a.closed
 where a.evidence?'hashes' and s.closed_at<=now() order by a.number`);
 const found=matches(all.rows);
 for(const row of rows)row.conflicts=found.get(row.number)||[];
}
module.exports={compare,scan,fingerprint,matches};
