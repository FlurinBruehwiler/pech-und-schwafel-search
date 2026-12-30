let db,count=0,word=new Map(),post=[],terms=[],last=[],n=0
const norm=s=>s.toLowerCase().replaceAll('ß','ss').normalize('NFD').replace(/\p{M}/gu,'')
const words=/[\p{L}\p{N}]+/gu
async function unpack(url){
 const r=await fetch(url)
 if(!r.ok)throw Error('Datei nicht verfügbar')
 return new Response(r.body.pipeThrough(new DecompressionStream('gzip')))
}
async function init(url){
 const raw=new Uint8Array(await (await unpack(url)).arrayBuffer())
 const length=new DataView(raw.buffer).getUint32(0,true)
 let meta
 ;[meta,terms,n]=JSON.parse(new TextDecoder().decode(raw.subarray(4,4+length)))
 let at=4+length
 const gaps=raw.subarray(at,at+Math.ceil(n/8))
 at+=gaps.length
 const owner=new Uint16Array(n)
 let base=0
 db=meta.map(([key,title,sizes],e)=>{
  const len=sizes.reduce((a,b)=>a+b,0),cue=new Uint16Array(len)
  let j=0
  sizes.forEach((size,i)=>{cue.fill(i,j,j+size);j+=size})
  owner.fill(e,base,base+len)
  const item={key,title,base,cue,id:new Uint32Array(len),gaps}
  base+=len
  return item
 })
 const postings=new Uint32Array(n)
 let cursor=0
 function read(){
  let v=0,shift=0,b
  do{b=raw[at++];v|=(b&127)<<shift;shift+=7}while(b&128)
  return v
 }
 for(let w=0;w<terms.length;w++){
  word.set(terms[w],w)
  const size=read(),stop=cursor+size
  post.push(postings.subarray(cursor,stop))
  let pos=-1
  while(cursor<stop){
   pos+=read()+1
   const e=owner[pos],o=db[e],local=pos-o.base
   o.id[local]=w
   postings[cursor++]=e*1048576+local
  }
 }
 if(cursor!==n||base!==n||at!==raw.length)throw Error('Unvollständiger Suchindex')
 postMessage({ready:n})
}
async function loadEpisode(e){
 const obj=db[e]
 if(obj.text)return
 if(obj.loading)return obj.loading
 obj.loading=(async()=>{
  const cues=await (await unpack('sections/'+obj.key+'.bin')).json()
  const offset=new Uint32Array(obj.id.length),end=new Uint32Array(obj.id.length)
  let text='',pos=0
  for(const cue of cues){
   const x=cue[2]
   cue[2]=text.length
   for(const m of x.matchAll(words)){
    offset[pos]=text.length+m.index
    end[pos++]=text.length+m.index+m[0].length
   }
   text+=x+' '
  }
  if(pos!==obj.id.length)throw Error('Ungültige Abschnittsdaten')
  Object.assign(obj,{text,cues,offset,end})
 })()
 try{await obj.loading}finally{obj.loading=null}
}
const rows=[new Uint16Array(256),new Uint16Array(256),new Uint16Array(256)]
function dist(a,b,k){
 if(a===b)return 0
 if(Math.abs(a.length-b.length)>k||!k||a.length>250)return 99
 let [prev,cur,old]=rows
 for(let j=0;j<=a.length;j++)prev[j]=j
 for(let i=1;i<=b.length;i++){
  cur[0]=i;let low=i
  for(let j=1;j<=a.length;j++){
   let v=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[j-1]!==b[i-1]))
   if(i>1&&j>1&&a[j-2]===b[i-1]&&a[j-1]===b[i-2])v=Math.min(v,old[j-2]+1)
   cur[j]=v;if(v<low)low=v
  }
  if(low>k)return 99
  let tmp=old;old=prev;prev=cur;cur=tmp
 }
 return prev[a.length]
}
function search({q,fuzzy,year,sort}){
 const parts=(q.match(words)||[]).map(norm)
 last=[];count=0
 if(!parts.length||parts.length>40)return
 const sets=parts.map(a=>{
  let k=fuzzy?(a.length>=8?2:a.length>=4?1:0):0
  const map=new Map()
  if(!k){if(word.has(a))map.set(word.get(a),0);return map}
  for(let i=0;i<terms.length;i++){
   let b=terms[i]
   if(Math.abs(a.length-b.length)>k)continue
   let d=dist(a,b,k)
   if(d<=k)map.set(i,d)
  }
  return map
 })
 const groups=new Map()
 function add(e,p,h,score){
  const obj=db[e],key=e*1048576+obj.cue[p]
  let g=groups.get(key)
  if(!g){g=[e,p,h,score,[]];groups.set(key,g);last.push(g)}
  const start=p,stop=h
  if(g[4].some(r=>r[0]===start&&r[1]===stop))return
  count++
  g[2]=Math.max(g[2],h);g[3]=Math.min(g[3],score);g[4].push([start,stop])
 }
 function check(pos,j,used,width,score){
  const e=pos>>>20,p=(pos&1048575)-j,obj=db[e],h=p+sets.length-used+width-1
  if(p<0||h>=obj.id.length||!obj.key.startsWith(year))return
  for(let i=0;i<sets.length;i++){
   if(i>=j&&i<j+used)continue
   const v=sets[i].get(obj.id[p+i+(i<j?0:width-used)])
   if(v===undefined)return
   score+=v
  }
  add(e,p,h,score)
 }
 const size=sets.map(m=>Array.from(m.keys()).reduce((sum,i)=>sum+post[i].length,0))
 const anchor=size.indexOf(Math.min(...size))
 for(let [w,d] of sets[anchor])for(let pos of post[w])check(pos,anchor,1,1,d)
 if(fuzzy){
  for(let j=0;j<parts.length;j++){
   const a=parts[j]
   if(a.length>=8){
    // Filter vocabulary prefixes before inspecting neighboring words in the archive.
    for(let w=0;w<terms.length;w++){
     const first=terms[w],l=first.length
     if(l<3||l>a.length-2)continue
     let ok=false
     for(let delta of [0,-1,1,-2,2]){
      if(dist(first,a.slice(0,l+delta),2)<=2){ok=true;break}
     }
     if(!ok)continue
     for(let pos of post[w]){
      const obj=db[pos>>>20],i=pos&1048575
      let joined=first
      for(let width=2;width<=2&&i+width<=obj.id.length;width++){
       const t=i+width-1,word2=terms[obj.id[t]]
       if(word2.length<3||joined.length+word2.length>a.length+2)break
       if(obj.gaps[(obj.base+t)>>>3]&(1<<((obj.base+t)&7)))break
       joined+=word2
       if(joined.length<a.length-2)continue
       const d=dist(a,joined,2)
       if(d<=2)check(pos,j,1,width,d+.25)
      }
     }
    }
   }
   if(j+1<parts.length&&a.length>=3&&parts[j+1].length>=3){
    const joined=a+parts[j+1]
    if(joined.length<8)continue
    for(let w=0;w<terms.length;w++){
     if(Math.abs(terms[w].length-joined.length)>2)continue
     const d=dist(joined,terms[w],2)
     if(d<=2)for(let pos of post[w])check(pos,j,2,1,d+.25)
    }
   }
  }
 }
 last.sort((a,b)=>(sort==='best'&&a[3]-b[3])||(sort==='old'?a[0]-b[0]:b[0]-a[0])||a[1]-b[1])
}
let cacheKey,chart,latest=0
onmessage=async({data:d})=>{
 if(d.data){try{await init('index-v1.bin')}catch(e){postMessage({error:'Der Suchindex konnte nicht geladen werden. Lade die Seite neu.'})}return}
 if(d.context!==undefined){
  let {cues,text}=db[d.context],sections=[]
  for(let i=Math.max(0,d.lo);i<=Math.min(cues.length-1,d.hi);i++){
   let [start,stop,base]=cues[i]
   sections.push({i,start,stop,base,text:text.slice(base,cues[i+1]?.[2])})
  }
  postMessage({sections,len:cues.length,ticket:d.ticket})
  return
 }
 const key=JSON.stringify([d.q,d.fuzzy,d.year,d.sort])
 if(key!==cacheKey){
  search(d)
  chart=db.map((o,e)=>({e,date:o.key.slice(0,10),title:o.title,number:e+1+(e>=191?1:0),n:0}))
  for(const [e,,,,ranges] of last)chart[e].n+=ranges.length
  cacheKey=key
 }
 const filtered=d.chosen==null?last:last.filter(g=>g[0]===d.chosen)
 const page=filtered.slice(d.page,d.page+24)
 const summary={count:d.chosen==null?count:chart[d.chosen].n,total:filtered.length,episodes:d.chosen==null?chart.filter(x=>x.n).length:1,chart:d.page||d.keep?null:chart.filter(x=>x.date.startsWith(d.year)),page:d.page,seq:d.seq}
 latest=d.seq
 postMessage({...summary,summary:true})
 const pending=[...new Set(page.map(g=>g[0]))]
 try{
  await Promise.all(Array.from({length:Math.min(6,pending.length)},async()=>{
   while(pending.length&&latest===d.seq)await loadEpisode(pending.shift())
  }))
 }catch{
  if(latest===d.seq)postMessage({seq:d.seq,error:'Die Abschnitte konnten nicht geladen werden. Bitte versuche es erneut.',retry:d.page})
  return
 }
 if(latest!==d.seq)return
 const hits=page.map(([e,p,h,score,positions])=>{
  const {key,title,cues,offset,end,cue,text}=db[e],c=cue[p],z=cue[h]
  const ranges=positions.map(([a,b])=>[offset[a],end[b]])
  return {key,title,score,e,c,z,ranges,base:cues[c][2],text:text.slice(cues[c][2],cues[z+1]?.[2]),start:cues[c][0],stop:cues[z][1]}
 })
 postMessage({hits,total:summary.total,seq:d.seq})
}
