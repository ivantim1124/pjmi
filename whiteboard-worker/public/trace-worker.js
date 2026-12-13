// Cluster a small RGB histogram so equally bright hues retain separate contours.
self.onmessage = ({data:{pixels,w,h,mode='outline'}}) => {
  // Extract contours before colour quantisation so close hues remain distinct.
  const sketch=contours(pixels,w,h);
  if(mode!=='fill') return self.postMessage(sketch);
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
  if(!colors.length) return self.postMessage(sketch);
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
  // Filled jobs share the palette's 32-colour cap.
  if(inks.length===32) for(const line of sketch) line.color=inks.at(-1).color;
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

// Compare RGB and alpha across each pixel boundary. Suppress the weaker
// sides of a blurred transition, but keep both sides of a thin dark line.
function contours(pixels,w,h) {
  const stride=w+1, count=stride*(h+1);
  const edges=new Uint8Array(count), strength=new Uint8Array(count*2);
  const steps=[1,stride,-1,-stride];
  function contrast(a,b) {
    const alpha=pixels[a+3],beta=pixels[b+3];
    if(Math.max(alpha,beta)<24) return 0;
    return Math.max(Math.abs(alpha-beta),
      Math.max(Math.abs(pixels[a]-pixels[b]),Math.abs(pixels[a+1]-pixels[b+1]),
        Math.abs(pixels[a+2]-pixels[b+2]))*Math.min(alpha,beta)/255);
  }
  function outside(a) {
    return Math.min(pixels[a+3],255-Math.min(pixels[a],pixels[a+1],pixels[a+2]));
  }
  // Snap high-contrast ink and transparent silhouettes to a consistent
  // crossing so antialiasing cannot split curves into parallel fragments.
  const mask=new Uint8Array(w*h);
  for(let i=0;i<mask.length;i++) {
    const j=i*4;
    mask[i]=pixels[j+3]<128?0:Math.max(pixels[j],pixels[j+1],pixels[j+2])<96?1:2;
  }
  const halo=new Uint8Array(mask.length);
  for(let i=0;i<mask.length;i++) {
    const x=i%w;
    if((x && mask[i-1]!==mask[i]) || (x<w-1 && mask[i+1]!==mask[i]) ||
       (i>=w && mask[i-w]!==mask[i]) || (i+w<mask.length && mask[i+w]!==mask[i]))
      halo[i]=1;
  }
  function boundary(i,j) {
    const a=mask[i],b=mask[j];
    if(a!==b) return 255;
    if(a===0) return 0;
    if(halo[i] || halo[j]) return 0;
    return contrast(i*4,j*4);
  }
  const histogram=new Uint32Array(256);
  for(let y=0;y<=h;y++) for(let x=0;x<=w;x++) {
    const v=y*stride+x,i=(y*w+x)*4;
    if(x<w) histogram[strength[v]=!y?outside(i):y===h?outside(i-4*w):boundary(i/4,i/4-w)]++;
    if(y<h) histogram[strength[count+v]=!x?outside(i):x===w?outside(i-4):boundary(i/4,i/4-1)]++;
  }
  // Bound work on noisy photos without imposing the same cutoff on pale illustrations.
  let cutoff=12,total=0;
  for(let k=255;k>=12;k--) {
    total+=histogram[k];
    if(total>90000){cutoff=k;break;}
  }
  for(let v=0;v<count;v++) {
    const x=v%stride,y=Math.floor(v/stride);
    for(let d=0;d<2;d++) {
      const i=v+d*count,score=strength[i];
      if(score<cutoff) continue;
      const across=d?1:stride, pos=d?x:y, max=d?w:h;
      if(pos>0 && pos<max && score<80 &&
         ((pos>1 && strength[i-across]>score) || (pos<max-1 && strength[i+across]>score))) continue;
      edges[v]|=1<<d;
      edges[v+steps[d]]|=1<<(d+2);
    }
  }
  const paths=[];
  // Start at endpoints before loops to avoid splitting open contours.
  for(let pass=0;pass<2;pass++) for(let start=0;start<count;start++) {
    if(!pass && (edges[start]&(edges[start]-1))) continue;
    while(edges[start]) {
      let v=start,d=0,peak=0;
      const path=[v];
      while(edges[v]) {
        if(!(edges[v]&(1<<d))) d=31-Math.clz32(edges[v]);
        edges[v]&=~(1<<d);
        const next=v+steps[d];
        peak=Math.max(peak,strength[Math.min(v,next)+(d%2)*count]);
        v=next;
        edges[v]&=~(1<<(d^2));
        path.push(v);
        if(v===start) break;
      }
      if(path.length>=7 || (path.length>=4 && peak>=30)) paths.push(path);
    }
  }
  paths.sort((a,b)=>b.length-a.length);
  const xy=v=>[v%stride,Math.floor(v/stride)];
  const points=[];
  for(const path of paths) {
    // Iterative Douglas-Peucker. Bound the size of each subproblem even
    // for very long outlines and tighten tolerance on small features.
    const tolerance=path.length<24 ? .55 : path.length<100 ? .8 : 1.05;
    const stack=[[0,path.length-1]],segments=[];
    while(stack.length) {
      const [lo,hi]=stack.pop(),a=xy(path[lo]),b=xy(path[hi]);
      const dx=b[0]-a[0],dy=b[1]-a[1],len=dx*dx+dy*dy;
      let split=-1,best=tolerance*tolerance;
      if(hi-lo>512) split=(lo+hi)>>1;
      else for(let j=lo+1;j<hi;j++) {
        const x=path[j]%stride-a[0],y=Math.floor(path[j]/stride)-a[1];
        const t=len?Math.min(1,Math.max(0,(x*dx+y*dy)/len)):0;
        const dist=(x-t*dx)**2+(y-t*dy)**2;
        if(dist>best){best=dist;split=j;}
      }
      if(split<0) segments.push(a,b);
      else stack.push([split,hi],[lo,split]);
    }
    if(points.length+segments.length<=10800) {
      for(const point of segments) points.push(point);
    }
    if(points.length===10800) break;
  }
  const lines=[];
  for(let i=0;i<points.length;i+=1200)
    lines.push({kind:'hatch',color:'#202020',width:1.6,points:points.slice(i,i+1200)});
  return lines;
}
