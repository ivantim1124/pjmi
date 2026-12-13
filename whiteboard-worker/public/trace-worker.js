// Cluster a small RGB histogram so equally bright hues retain separate contours.
self.onmessage = ({data:{pixels,w,h,mode='outline'}}) => {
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
  const sketch=contours(clean,w,h,palette,inks.at(-1));
  if(mode!=='fill') return self.postMessage(sketch);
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

// Store the four possible directions in one byte per corner. Visit each
// shared colour boundary once, even where two light colours meet.
function contours(labels,w,h,palette,darkest) {
  const stride=w+1, edges=new Uint8Array(stride*(h+1));
  const steps=[1,stride,-1,-stride];
  const visible=palette.map(a=>palette.map(b=>
    (a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2>48**2));
  const border=(a,b)=>a!==b && (a<0||b<0||visible[a][b]);
  for(let y=0;y<=h;y++) for(let x=0;x<=w;x++) {
    const v=y*stride+x, i=y*w+x, here=x<w&&y<h?labels[i]:-1;
    if(x<w && border(here,y?labels[i-w]:-1)) {
      edges[v]|=1; edges[v+1]|=4;
    }
    if(y<h && border(here,x?labels[i-1]:-1)) {
      edges[v]|=2; edges[v+stride]|=8;
    }
  }
  const paths=[];
  for(let start=0;start<edges.length;start++) while(edges[start]) {
    let v=start,d=0,n=0;
    const path=[v];
    while(edges[v]) {
      if(!(edges[v] & (1<<d))) d=31-Math.clz32(edges[v]);
      edges[v]&=~(1<<d);
      v+=steps[d];
      edges[v]&=~(1<<(d^2));
      if(++n%3===0) path.push(v);
      if(v===start) break;
    }
    if(n<Math.min(9,Math.max(w,h))) continue;
    if(path.at(-1)!==v) path.push(v);
    paths.push(path);
  }
  paths.sort((a,b)=>b.length-a.length);
  const points=[];
  const xy=v=>[v%stride,Math.floor(v/stride)];
  // Simplify straight runs. Keep disconnected segments as pairs so that
  // batching never draws a connector from one contour to another.
  for(const path of paths) {
    let a=xy(path[0]),b=xy(path[1]??path[0]);
    for(let i=2;i<=path.length;i++) {
      const c=i<path.length?xy(path[i]):null;
      if(!c || (b[0]-a[0])*(c[1]-b[1])!==(b[1]-a[1])*(c[0]-b[0]) ||
         (b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1])<=0) {
        points.push(a,b);
        a=b;
      }
      b=c;
    }
    if(points.length>=9000) break;
  }
  const lines=[];
  for(let i=0;i<Math.min(points.length,10800);i+=1200)
    lines.push({kind:'hatch',color:darkest.light<100?darkest.color:'#222222',width:1.4,points:points.slice(i,i+1200)});
  return lines;
}
