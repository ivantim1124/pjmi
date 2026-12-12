// Pack the locally sampled image into bounded horizontal swaths, reserving
// one RGB565 value for transparent pixels. No file metadata leaves the device.
self.onmessage=({data:{pixels,w,h}})=>{
  const paths=[];
  const rows=Math.max(1,Math.floor(8192/w));
  for(let y=0;y<h;y+=rows){
    const end=Math.min(y+rows,h);
    let data='',visible=false;
    for(let i=y*w;i<end*w;i++){
      const j=i*4;
      let value=1;
      if(pixels[j+3]>=64){
        visible=true;
        value=((pixels[j]>>3)<<11)|((pixels[j+1]>>2)<<5)|(pixels[j+2]>>3);
        if(value===1) value=0;
      }
      data+=String.fromCharCode(value>>8,value&255);
    }
    if(visible) paths.push({kind:'swath',cols:w,rows:end-y,data:btoa(data),points:[[0,y],[w,end]]});
  }
  self.postMessage(paths);
};
