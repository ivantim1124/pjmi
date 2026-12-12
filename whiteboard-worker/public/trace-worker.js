// Cluster a small RGB histogram so equally bright hues retain separate contours.
self.onmessage = ({data:{pixels,w,h}}) => {
  const bins=new Map(), labels=new Int32Array(w*h).fill(-1);
  for(let i=0;i<labels.length;i++) {
    const j=i*4, r=pixels[j], g=pixels[j+1], b=pixels[j+2];
    if(pixels[j+3]<48) continue;
    const low=Math.min(r,g,b), high=Math.max(r,g,b);
    if(low>=250 && high-low<20) continue;
    const key=(r>>3)*1024+(g>>3)*32+(b>>3);
    labels[i]=key;
    if(!bins.has(key)) bins.set(key,{sum:[0,0,0],n:0});
    const bin=bins.get(key);
    bin.n++; bin.sum[0]+=r; bin.sum[1]+=g; bin.sum[2]+=b;
  }
  const colors=[...bins.values()].sort((a,b)=>b.n-a.n);
  if(!colors.length) return self.postMessage([]);
  for(const c of colors) c.rgb=c.sum.map(v=>v/c.n);
  const distance=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
  const palette=[colors[0].rgb];
  while(palette.length<32) {
    let best=0, pick;
    for(const c of colors) {
      c.d=Math.min(c.d??Infinity,distance(c.rgb,palette.at(-1)));
      const score=c.d*Math.sqrt(c.n);
      if(c.d>21**2 && score>best) { best=score; pick=c.rgb; }
    }
    if(!pick) break;
    palette.push(pick);
  }
  for(let pass=0;pass<4;pass++) {
    const sums=palette.map(()=>[0,0,0,0]);
    for(const c of colors) {
      let best=Infinity;
      for(let k=0;k<palette.length;k++) {
        const d=distance(c.rgb,palette[k]);
        if(d<best) { best=d; c.label=k; }
      }
      const sum=sums[c.label];
      for(let k=0;k<3;k++) sum[k]+=c.sum[k];
      sum[3]+=c.n;
    }
    sums.forEach((s,k)=>{ if(s[3]) palette[k]=s.slice(0,3).map(v=>v/s[3]); });
  }
  for(let i=0;i<labels.length;i++) if(labels[i]>=0) labels[i]=bins.get(labels[i]).label;
  // Suppress isolated compression speckles without removing continuous fine lines.
  const clean=labels.slice();
  for(let y=1;y<h-1;y++) for(let x=1;x<w-1;x++){
    const i=y*w+x, a=labels[i-1], b=labels[i-w];
    if(a===labels[i+1] && b===labels[i+w] && a===b) clean[i]=a;
  }
  const inks=palette.map((rgb,index)=>({
    index, color:'#'+rgb.map(v=>Math.round(v).toString(16).padStart(2,'0')).join(''),
    light:rgb[0]*.299+rgb[1]*.587+rgb[2]*.114
  })).sort((a,b)=>b.light-a.light);
  // Draw a dark contour sketch first. Each edge is a pen move around a region.
  const outline=[], stride=w+1, edges=new Map();
  const dark=palette.map(([r,g,b])=>r*.299+g*.587+b*.114<65);
  function link(a,b){
    if(!edges.has(a)) edges.set(a,[]);
    edges.get(a).push(b);
  }
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const i=y*w+x, a=y*stride+x;
    if(!dark[clean[i]]) continue;
    if(!y || !dark[clean[i-w]]) link(a,a+1);
    if(x===w-1 || !dark[clean[i+1]]) link(a+1,a+1+stride);
    if(y===h-1 || !dark[clean[i+w]]) link(a+1+stride,a+stride);
    if(!x || !dark[clean[i-1]]) link(a+stride,a);
  }
  for(const start of edges.keys()) while(edges.has(start)){
    let a=start,n=0;
    const path=[];
    do {
      const list=edges.get(a), next=list.pop();
      if(!list.length) edges.delete(a);
      if(n++%3===0) path.push([a%stride,Math.floor(a/stride)]);
      a=next;
    } while(a!==start);
    if(n>=36) outline.push([...path,path[0]]);
  }
  outline.sort((a,b)=>b.length-a.length);
  const sketch=[];
  for(const path of outline){
    for(let i=0;i<path.length-1 && sketch.length<16;i+=254)
      sketch.push({points:path.slice(i,i+255),width:1,color:inks.at(-1).color});
    if(sketch.length>=16) break;
  }
  // Hatch each colour with back-and-forth diagonal strokes. Each pair is a
  // separate pen-down / pen-up, so gaps between disconnected regions stay clear.
  for(let gap=1;;gap++){
    const groups=inks.map(()=>[]);
    const slope=.32, norm=Math.hypot(1,slope);
    for(let row=0;row<h+slope*w;row+=gap){
      let prev=-1,start=0;
      const reverse=(row/gap)%2===1;
      for(let x=0;x<=w;x++){
        const y=Math.floor(row-slope*x);
        const label=x<w && y>=0 && y<h ? clean[y*w+x] : -1;
        if(label===prev) continue;
        if(prev>=0){
          const a=start+.45,b=x-.45;
          const from=[a,row-slope*a+.5],to=[b,row-slope*b+.5];
          groups[prev].push(...(reverse?[to,from]:[from,to]));
        }
        start=x;prev=label;
      }
    }
    // Keep the old geometry budget, but group more same-colour moves per message.
    if(groups.reduce((n,g)=>n+Math.ceil(g.length/240),0)>212) continue;
    const output=sketch.slice();
    for(const ink of inks){
      const points=groups[ink.index];
      for(let i=0;i<points.length;i+=1200)
        output.push({kind:'hatch',points:points.slice(i,i+1200),color:ink.color,width:gap/norm+0.85});
    }
    if(output.length<=240) { self.postMessage(output); break; }
  }
};
