import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { History } from '../src/history.js';

const db=new DatabaseSync(':memory:');
const storage={transactionSync(fn) {
  db.exec('BEGIN');
  try { const result=fn(); db.exec('COMMIT'); return result; }
  catch(error) { db.exec('ROLLBACK'); throw error; }
},sql:{exec(query,...args) {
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

const batch=Array.from({length:8},(_,i)=>({
  stroke:{id:'batchkey'+i,points:[[i,i]]},box:[i,i,i,i]
}));
assert.throws(()=>h.storeMany(batch,()=>{throw new Error('quota');}),/quota/);
assert.equal(h.latest(),2201);
assert.equal(db.prepare('SELECT MAX(seq) AS n FROM strokes').get().n,2201);
let charged=0;
const initial=h.storeMany(batch,n=>charged+=n);
const replay=h.storeMany(batch,n=>charged+=n);
assert.equal(charged,8);
assert.deepEqual(replay.map(r=>r.seq),initial.map(r=>r.seq));
assert.ok(replay.every(r=>r.duplicate && !r.conflict));

// Snapshots are a derived read path. Cold and resumed pages must preserve
// IDs, ordering and exact geometry even if the first map page is unaligned.
assert.ok(db.prepare('SELECT count(*) n FROM stroke_packs').get().n>0);
assert.ok(db.prepare('SELECT count(*) n FROM map_packs').get().n>0);
h=new History(storage);
const resumed=h.overview(13,(seq,s)=>({seq,id:s.id}));
assert.deepEqual(resumed.marks.map(m=>m.seq),Array.from({length:35},(_,i)=>i+14));
assert.equal(h.stats.mapHits,35);
assert.equal(h.read(Array.from({length:24},(_,i)=>i+1))[23].id,'testmark24');
assert.equal(h.stats.rawRows,0);
const paused={...storage,written:70000};
db.exec('DELETE FROM stroke_packs');
const protectedBoard=new History(paused);
protectedBoard.read(Array.from({length:24},(_,i)=>i+1));
assert.equal(db.prepare('SELECT count(*) n FROM stroke_packs').get().n,0);

// Robot rows may straddle bounds blocks, map pages and batches of hand ink.
db.exec('DELETE FROM strokes; DELETE FROM map_blocks; DELETE FROM bounds_blocks; DELETE FROM map_packs; DELETE FROM stroke_packs');
h=new History(storage);
for(let i=1;i<=125;i++) add(i);
const job='b_testjob', index=h.robotIndex(job);
const grouped=batch.map(({stroke,box},i)=>({stroke:{...stroke,id:job+'_'+i},box}));
const save=(items,idx)=>h.storeRobot(items,job,idx,8,new Error('quota'));
save(grouped,index);
assert.equal(add(134).seq,134);
assert.equal(db.prepare('SELECT count(*) AS n FROM strokes').get().n,127);
db.exec('DELETE FROM bounds_blocks');
h=new History(storage);
const restored=h.robotIndex(job);
assert.deepEqual(restored,index);
assert.deepEqual(h.read([126,129,133,134]).map(s=>s.id),['b_testjob_0','b_testjob_3','b_testjob_7','testmark134']);
assert.deepEqual(h.page([-1,-1,10,10],125,134).strokes.map(s=>s.id),grouped.map(x=>x.stroke.id));
assert.deepEqual(h.overview(125,(seq,s)=>({seq,id:s.id})).marks.map(m=>m.seq),[126,127,128,129,130,131,132,133,134]);
assert.ok(save(grouped.slice(2),restored).every(r=>r.duplicate&&!r.conflict));
assert.ok(save([{stroke:{...grouped[1].stroke,width:2},box:grouped[1].box}],restored)[0].conflict);
assert.throws(()=>save(batch,restored),/quota/);
assert.equal(h.latest(),134);
