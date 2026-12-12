// Keep original geometry for close views and edits. Only thin points closer
// than one screen pixel at the upper zoom boundary of each overview level.
export function detail(stroke,lod) {
  if(!lod) return stroke;
  const step=lod===2 ? 8 : 2;
  const {points,kind}=stroke;
  if(kind==='swath') {
    const [[x,y],[u,v]]=points;
    const cols=Math.min(stroke.cols,Math.max(1,Math.ceil(Math.abs(u-x)/step)));
    const rows=Math.min(stroke.rows,Math.max(1,Math.ceil(Math.abs(v-y)/step)));
    if(cols===stroke.cols && rows===stroke.rows) return stroke;
    const raw=atob(stroke.data);
    let data='';
    for(let j=0;j<rows;j++) for(let i=0;i<cols;i++) {
      const index=2*(Math.floor((j+.5)*stroke.rows/rows)*stroke.cols+Math.floor((i+.5)*stroke.cols/cols));
      data+=raw.slice(index,index+2);
    }
    return {...stroke,lod,cols,rows,data:btoa(data)};
  }
  if((kind && kind!=='pen') || points.length<3) return stroke;
  const path=[points[0]];
  for(let i=1;i<points.length-1;i++){
    const [x,y]=points[i], [u,v]=path.at(-1);
    if((x-u)**2+(y-v)**2>=step*step) path.push(points[i]);
  }
  path.push(points.at(-1));
  return path.length===points.length ? stroke : {...stroke,lod,points:path};
}
