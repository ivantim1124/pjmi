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
