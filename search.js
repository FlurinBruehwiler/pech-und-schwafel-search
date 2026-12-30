let db,count=0,word=new Map(),post=[],terms=[],last=[],n=0
const norm=s=>s.toLowerCase().replaceAll('ß','ss').normalize('NFD').replace(/\p{M}/gu,'')
const words=/[\p{L}\p{N}]+/gu
async function init(data){
 const r=await fetch(data); if(!r.ok)throw Error('Die Transkripte konnten nicht geladen werden. Lade die Seite neu.')
 db=JSON.parse(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text())
 for(let e=0;e<db.length;e++){
  let [key,title,cues]=db[e],id=[],offset=[],end=[],cue=[],text='',cache=new Map()
  for(let c=0;c<cues.length;c++){
   const x=cues[c][2],base=text.length
   cues[c][2]=base
   for(const m of x.matchAll(words)){
    let w=cache.get(m[0])
    if(w===undefined){
     const s=norm(m[0])
     if(!word.has(s)){word.set(s,terms.length);terms.push(s);post.push([])}
     w=word.get(s);cache.set(m[0],w)
    }
    post[w].push(e*1048576+id.length)
    id.push(w);offset.push(base+m.index);end.push(base+m.index+m[0].length);cue.push(c)
   }
   text+=x+' '
  }
  n+=id.length
  db[e]={key,title,cues,text,id:Uint32Array.from(id),offset:Uint32Array.from(offset),end:Uint32Array.from(end),cue:Uint16Array.from(cue)}
 }
 postMessage({ready:n})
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
  const start=obj.offset[p],stop=obj.end[h]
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
       if(!/^[\s‐‑–—-]+$/.test(obj.text.slice(obj.end[t-1],obj.offset[t])))break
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
let cacheKey,chart
onmessage=async({data:d})=>{
 if(d.data){try{await init(d.data)}catch(e){postMessage({error:'Die Transkripte konnten nicht geladen werden. Lade die Seite neu.'})}return}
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
 let hits=filtered.slice(d.page,d.page+24).map(([e,p,h,score,ranges])=>{
  let {key,title,cues,offset,end,cue,text}=db[e],c=cue[p],z=cue[h]
  return {key,title,score,e,c,z,ranges,base:cues[c][2],text:text.slice(cues[c][2],cues[z+1]?.[2]),start:cues[c][0],stop:cues[z][1]}
 })
 postMessage({hits,count:d.chosen==null?count:chart[d.chosen].n,total:filtered.length,episodes:d.chosen==null?chart.filter(x=>x.n).length:1,chart:d.page||d.keep?null:chart.filter(x=>x.date.startsWith(d.year)),page:d.page,seq:d.seq})
}

