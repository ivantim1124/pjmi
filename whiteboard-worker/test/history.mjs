import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { History } from '../src/history.js';

const db=new DatabaseSync(':memory:');
const storage={sql:{exec(query,...args) {
  if(query.includes('CREATE TABLE')) return db.exec(query);
  const rows=db.prepare(query).all(...args);
  return {one:()=>rows[0],toArray:()=>rows,[Symbol.iterator]:()=>rows[Symbol.iterator]()};
}}};
let h=new History(storage);
const add=i=>h.store({id:'testmark'+i,points:[[i,i]]},[i,i,i+1,i+1]);
for(let i=1;i<=2200;i++) add(i);
assert.equal(add(1).duplicate,true);
assert.equal(h.latest(),2200);
assert.equal(db.prepare('SELECT count(*) n FROM bounds_blocks').get().n,17);
assert.equal(db.prepare('SELECT count(*) n FROM tiles').get().n,0);
// Simulate legacy rows, a partially filled tail and a cold restart.
db.exec('DELETE FROM bounds_blocks');
for(let round=0;round<2;round++) {
  h=new History(storage);
  const box=[2100,2100,2300,2300];
  let after=0,ids=[];
  do {
    const page=h.page(box,after,2200);
    ids.push(...page.strokes.map(s=>s.seq));
    after=page.after;
  } while(after!==null);
  assert.deepEqual(ids,Array.from({length:102},(_,i)=>2099+i));
  let last=0;
  while(last<2200) {
    const {marks,more}=h.overview(last,(seq,s)=>({seq,id:s.id}));
    for(const mark of marks) assert.equal(mark.id,'testmark'+(++last));
    assert.equal(more,last<2200);
  }
}
assert.equal(add(2201).seq,2201);
assert.equal(h.page([2202,2202,2220,2220],2200,2201).strokes.length,1);
