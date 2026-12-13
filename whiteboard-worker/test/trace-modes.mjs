import assert from 'node:assert/strict';
let result;
globalThis.self={postMessage:lines=>{result=lines;}};
await import('../public/trace-worker.js');
const w=80,h=60,pixels=new Uint8ClampedArray(w*h*4);
const trace=mode=>{
  self.onmessage({data:{pixels,w,h,mode}});
  return result;
};
assert.deepEqual(trace(),[]);
for(let y=5;y<h-5;y++) for(let x=5;x<w-5;x++)
  pixels.set(x<40?[250,150,120,255]:[120,210,250,255],4*(y*w+x));
const sketch=trace();
assert.ok(sketch.length);
assert.deepEqual(trace('outline'),sketch);
assert.ok(sketch.some(s=>s.points.some(([x],i,pts)=>i%2===1 && x===40 && pts[i-1][0]===40)));
const filled=trace('fill');
assert.deepEqual(filled.slice(0,sketch.length),sketch);
assert.ok(filled.length>sketch.length);
assert.ok(filled.slice(sketch.length).some(s=>s.color==='#78d2fa'));
for(const line of filled) {
  assert.equal(line.points.length%2,0);
  assert.ok(line.points.length<=1200);
}

// Two nearly identical colours, a one-pixel pale line, and a 2x2 eye.
for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
  const v=x<40?200:216;
  pixels.set([v,v,v,255],4*(y*w+x));
}
for(let x=8;x<30;x++) pixels.set([180,180,180,255],4*(20*w+x));
for(let y=30;y<32;y++) for(let x=50;x<52;x++) pixels.set([20,20,20,255],4*(y*w+x));
const detail=trace().flatMap(s=>s.points);
assert.ok(detail.some(([x])=>x===40),'pale colour boundary');
assert.ok(detail.some(([x,y])=>x===8 && y===20),'one-pixel line');
assert.ok(detail.some(([x,y])=>x===50 && y===30),'small closed feature');
assert.ok(detail.length<=10800);

// Antialiased dark ring on an opaque paper background must stay closed.
for(let y=0;y<h;y++) for(let x=0;x<w;x++){
  const d=Math.abs(Math.hypot(x-40,y-30)-22);
  const v=Math.round(Math.max(0,Math.min(1,d-1))*255);
  pixels.set([v,v,v,255],4*(y*w+x));
}
const ring=trace().flatMap(s=>s.points);
assert.ok(ring.length>20);
const endpoints=new Set();
for(const point of ring){
  const key=point.join(',');
  if(endpoints.has(key)) endpoints.delete(key);
  else endpoints.add(key);
}
assert.equal(endpoints.size,0);
