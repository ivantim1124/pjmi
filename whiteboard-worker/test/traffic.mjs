import assert from 'node:assert/strict';
import {detail} from '../src/detail.js';
import {serveTile} from '../src/tiles.js';
import {StrokeIndex} from '../public/render-core.js';
const stroke={id:'stroke-test',seq:3,width:2,points:Array.from({length:200},(_,i)=>[i/4,1])};
const index=new StrokeIndex();
for(const lod of [2,1,0]){
  const s=detail(stroke,lod);
  assert.equal(s.points.at(-1),stroke.points.at(-1));
  assert.ok(index.add(s));
}
assert.equal(index.add(detail(stroke,2)),undefined);
assert.equal(index.byId.get(stroke.id).stroke.points.length,200);
assert.equal(detail({...stroke,kind:'erase'},2).points.length,200);
let calls=0;
globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
const env={BOARD:{idFromName:()=>0,get:()=>({fetch:async()=>{
  calls++;
  await new Promise(resolve=>setTimeout(resolve,10));
  return Response.json({strokes:[stroke],after:null});
}})}};
const responses=await Promise.all(Array.from({length:10},(_,i)=>serveTile(
  new Request('https://example.org/tiles/'+ 'a'.repeat(36)+'/0',
    {headers:{'X-Board-Visitor':String(i).repeat(32)}}),env,{waitUntil(){}})));
assert.equal(calls,1);
for(const response of responses) assert.deepEqual((await response.json()).strokes,[stroke]);
