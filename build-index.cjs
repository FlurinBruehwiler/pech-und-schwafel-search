const fs=require('node:fs'),z=require('node:zlib'),path=require('node:path')
// Run with Node.js in the repository root. The optional input is the legacy gzip JSON archive.
const read=file=>JSON.parse(z.gunzipSync(fs.readFileSync(file)))
const input=process.argv[2]?read(process.argv[2]):JSON.parse(fs.readFileSync('episodes.json','utf8')).map(([key,title])=>[key,title,read(path.join('sections',key+'.bin'))])
if(process.argv[2])fs.writeFileSync('episodes.json',JSON.stringify(input.map(([key,title])=>[key,title]),null,1))
const norm=s=>s.toLowerCase().replaceAll('ß','ss').normalize('NFD').replace(/\p{M}/gu,'')
const dict=new Map(),post=[],meta=[],gap=[]
let total=0
function compressed(data){return z.gzipSync(data,{level:6})}
fs.mkdirSync('sections',{recursive:true})
for(const [key,title,cues] of input){
 const joined=cues.map(c=>c[2]).join(' ')+' '
 let base=0,prev=0
 const sizes=[]
 for(const [,,text] of cues){
  const before=total
  for(const m of text.matchAll(/[\p{L}\p{N}]+/gu)){
   const w=norm(m[0])
   if(!dict.has(w)){dict.set(w,dict.size);post.push([])}
   post[dict.get(w)].push(total)
   if(!/^[\s‐‑–—-]+$/.test(joined.slice(prev,base+m.index)))gap[total>>>3]=(gap[total>>>3]||0)|(1<<(total&7))
   prev=base+m.index+m[0].length
   total++
  }
  sizes.push(total-before);base+=text.length+1
 }
 meta.push([key,title,sizes])
 if(process.argv[2])fs.writeFileSync(path.join('sections',key+'.bin'),compressed(JSON.stringify(cues)))
}
const head=Buffer.from(JSON.stringify([meta,Array.from(dict.keys()),total]))
const buf=Buffer.alloc(4+head.length+Math.ceil(total/8)+5*(total+dict.size))
buf.writeUInt32LE(head.length)
head.copy(buf,4)
let at=4+head.length
Buffer.from(gap).copy(buf,at);at+=Math.ceil(total/8)
function put(n){while(n>=128){buf[at++]=n|128;n>>>=7}buf[at++]=n}
for(const list of post){
 put(list.length)
 let prev=0
 for(const pos of list){put(pos-prev);prev=pos+1}
}
const packed=compressed(buf.subarray(0,at))
fs.writeFileSync('index-v1.bin',packed)
console.log(total,dict.size,at,packed.length)
