// Cluster a small RGB histogram so equally bright hues retain separate contours.
self.onmessage = ({data:{pixels,w,h,threshold,levels}}) => {
  const bins=new Map(), labels=new Int32Array(w*h).fill(-1);
  for(let i=0;i<labels.length;i++) {
    const j=i*4, r=pixels[j], g=pixels[j+1], b=pixels[j+2];
    if(pixels[j+3]<48) continue;
    const low=Math.min(r,g,b), high=Math.max(r,g,b);
    if(low>=Math.min(248,threshold+85) && high-low<20) continue;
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
  while(palette.length<(levels?12:6)) {
    let best=0, pick;
    for(const c of colors) {
      c.d=Math.min(c.d??Infinity,distance(c.rgb,palette.at(-1)));
      const score=c.d*Math.sqrt(c.n);
      if(c.d>32**2 && score>best) { best=score; pick=c.rgb; }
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
  const paths=[], stride=w+1;
  for (const [label,rgb] of palette.entries()) {
    const color='#'+rgb.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
    const edges=new Map();
    function link(a,b) {
      if (!edges.has(a)) edges.set(a,[]);
      edges.get(a).push(b);
    }
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      const i=y*w+x, a=y*stride+x;
      if(labels[i]!==label) continue;
      if(!y || labels[i-w]!==label) link(a,a+1);
      if(x===w-1 || labels[i+1]!==label) link(a+1,a+1+stride);
      if(y===h-1 || labels[i+w]!==label) link(a+1+stride,a+stride);
      if(!x || labels[i-1]!==label) link(a+stride,a);
    }
    for(const start of edges.keys()) {
      while(edges.has(start)) {
        let a=start, length=0;
        const path=[];
        do {
          const list=edges.get(a), next=list.pop();
          if(!list.length) edges.delete(a);
          if(length++%2===0) path.push([a%stride,Math.floor(a/stride)]);
          a=next;
        } while(a!==start);
        if(length<8) continue;
        path.push(path[0]);
        paths.push({path,color});
      }
    }
  }
  paths.sort((a,b)=>b.path.length-a.path.length);
  const output=[];
  for (const {path,color} of paths) {
    const step = Math.max(48,Math.ceil((path.length-1)/240));
    if (step>220 || output.length+Math.ceil((path.length-1)/step)>240) continue;
    for(let j=0;j<path.length-1;j+=step) output.push({color,points:path.slice(j,j+step+1)});
    if(output.length===240) break;
  }
  self.postMessage(output);
};
