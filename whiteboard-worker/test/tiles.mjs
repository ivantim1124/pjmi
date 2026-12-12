import assert from 'node:assert/strict';
import {Tiles} from '../src/tiles.js';

const tiles=new Tiles();
const area=[1,1,1800,600];
assert.deepEqual(tiles.manifest(area,0),[]);
const ids=tiles.manifest(area,300);
assert.equal(ids.length,2);
assert.deepEqual(tiles.manifest(area,300),ids);
assert.ok(tiles.manifest([-1e5,-1e5,1e5,1e5],300).length<=9);
let reads=0;
const history={page(box,after,through){
  reads++;
  const end=Math.min(through,after+24);
  return {strokes:Array.from({length:end-after},(_,i)=>({seq:after+i+1})),after:end<through?end:null};
}};
const get=after=>tiles.page(ids[0],after,history,{level:0});
assert.equal(get(99),null);
const first=get(0);
const initialReads=reads;
assert.equal(get(0),first);
assert.equal(reads,initialReads);
tiles.invalidate([2,2,10,10]);
const updated=tiles.manifest(area,301);
assert.notEqual(updated[0],ids[0]);
assert.equal(updated[1],ids[1]);
let after=0,seq=0;
do {
  const page=JSON.parse(get(after));
  for(const stroke of page.strokes) assert.equal(stroke.seq,++seq);
  after=page.after;
} while(after!==null);
assert.equal(seq,300);
tiles.invalidate([1023,0,1025,10]);
assert.ok(tiles.manifest(area,302).every(id=>!updated.includes(id)));
assert.equal(new Tiles().page(ids[0],0,history,{level:0}),null);

const recovered=new Tiles();
const base=await tiles.describe(tiles.manifest(area,302),'board',3);
const restored=await recovered.describe(recovered.manifest(area,302),'board',3);
assert.deepEqual(restored,base);
const reset=new Tiles();
assert.notEqual((await reset.describe(reset.manifest(area,302),'board',4))[0].id,base[0].id);
const delta=new Tiles();
const [id]=delta.manifest(area,300);
const extra=JSON.parse(delta.page(id,290,history,{level:0},true));
assert.deepEqual(extra.strokes.map(s=>s.seq),Array.from({length:10},(_,i)=>291+i));
