// Follow the boundary of each dark region. Directed edges keep holes intact.
self.onmessage = ({data:{pixels,w,h,threshold,levels}}) => {
  const gray = new Uint8Array(w*h);
  for (let i=0; i<gray.length; i++) {
    const j=i*4;
    gray[i]=255-(255-(pixels[j]*.299+pixels[j+1]*.587+pixels[j+2]*.114))*pixels[j+3]/255;
  }
  const paths=[], seen=new Set(), stride=w+1;
  for (const cut of levels ? [threshold,threshold-50,threshold+50] : [threshold]) {
    if (cut<1 || cut>254) continue;
    const edges=new Map();
    function link(a,b) {
      if (!edges.has(a)) edges.set(a,[]);
      edges.get(a).push(b);
    }
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      const i=y*w+x, a=y*stride+x;
      if(gray[i]>=cut) continue;
      if(!y || gray[i-w]>=cut) link(a,a+1);
      if(x===w-1 || gray[i+1]>=cut) link(a+1,a+1+stride);
      if(y===h-1 || gray[i+w]>=cut) link(a+1+stride,a+stride);
      if(!x || gray[i-1]>=cut) link(a+stride,a);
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
        const key=JSON.stringify(path);
        if(seen.has(key)) continue;
        seen.add(key);
        path.push(path[0]);
        paths.push(path);
      }
    }
  }
  paths.sort((a,b)=>b.length-a.length);
  const output=[];
  for (const path of paths) {
    const step = Math.max(48,Math.ceil((path.length-1)/240));
    if (step>220 || output.length+Math.ceil((path.length-1)/step)>240) continue;
    for(let j=0;j<path.length-1;j+=step) output.push(path.slice(j,j+step+1));
    if(output.length===240) break;
  }
  self.postMessage(output);
};
