import {Activity} from '../src/activity.js';
import assert from 'node:assert/strict';
const store=new Map();
const meter={day:100,used:1000,written:30,sql:{exec(q,value){
  if(q.startsWith('SELECT')) return Array.from(store,([id,value])=>({id,value}));
  if(q.startsWith('INSERT')) store.set(q.includes('VALUES(1,')?1:2,value);
}}};
const start=Date.now;
let clock=100*86400000+123;
Date.now=()=>clock;
try {
  const make=()=>new Activity(meter,{stats:{bodyHits:0}});
  let a=make();
  a.visit('123456789abcd');a.visit('123456789abcd');
  a.history.stats.bodyHits=12;
  a.data.hits=5;
  a.lock(true);
  meter.used+=41;
  a.record(true);
  a=make();
  assert.equal(a.report().visitors,1);
  assert.equal(a.report().hits,5);
  assert.equal(a.report().stats.bodyHits,12);
  assert.ok(a.manual);
  clock+=3600000;meter.written+=8;a.record();
  assert.deepEqual(a.report().hours.slice(0,2),[[41,0],[0,8]]);
  clock+=86400000;meter.day++;meter.used=2;meter.written=1;a.record();
  assert.equal(a.report().visitors,0);
  assert.equal(a.report().hits,0);
  assert.ok(a.manual);
  a.lock(false);assert.ok(!make().manual);
} finally { Date.now=start; }
