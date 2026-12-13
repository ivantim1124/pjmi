// Keep each pen-down pair intact. Only adjacent fills with identical ink can merge.
export function robotLines(paths, transform, scaleWidth) {
  const lines=[];
  let bytes=0;
  for(const path of paths) {
    const width=scaleWidth(path.width);
    if(path.kind!=='hatch') {
      lines.push({...path,width,points:path.points.map(transform)});
      continue;
    }
    let last=lines.at(-1);
    for(let i=0;i<path.points.length;i+=2) {
      const a=transform(path.points[i]), b=transform(path.points[i+1]);
      const size=JSON.stringify(a).length+JSON.stringify(b).length+2;
      if(last?.kind!=='hatch'||last.color!==path.color||last.width!==width||
         last.points.length>=3600||bytes+size>70000) {
        last={kind:'hatch',color:path.color,width,points:[]};
        lines.push(last);
        bytes=0;
      }
      last.points.push(a,b);
      bytes+=size;
    }
  }
  return lines;
}
