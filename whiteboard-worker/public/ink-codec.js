// Encode only historical display copies and transient previews. A 1/1024-world-unit grid gives a
// maximum per-axis error of 1/128 CSS pixel at the maximum 16x zoom.
export function packInk(stroke) {
  const {points,...rest}=stroke;
  if(points.length<3) return stroke;
  const deltas=new Array(points.length*2);
  let x=0,y=0,i=0;
  for(const point of points) {
    const u=Math.round(point[0]*1024),v=Math.round(point[1]*1024);
    deltas[i++]=u-x; deltas[i++]=v-y;
    x=u; y=v;
  }
  return {...rest,deltas};
}

export function unpackInk(stroke) {
  if(!stroke.deltas) return stroke;
  const {deltas,...rest}=stroke;
  const points=new Array(deltas.length/2);
  let x=0,y=0;
  for(let i=0;i<deltas.length;i+=2) {
    x+=deltas[i]; y+=deltas[i+1];
    points[i/2]=[x/1024,y/1024];
  }
  return {...rest,points};
}
