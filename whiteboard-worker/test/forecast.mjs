import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {Activity} from '../src/activity.js';
const now=Date.UTC(2026,11,13,3,47,41),reset=Date.UTC(2026,11,14);
const elements=new Map();
function el(id){
  if(!elements.has(id)) elements.set(id,{append(){},replaceChildren(){},setAttribute(){},addEventListener(){}});
  return elements.get(id);
}
const context={document:{getElementById:el,createElement:el}};
vm.runInNewContext(readFileSync(new URL('../public/admin/reset.js',import.meta.url),'utf8'),context);
const data={now,reset,start:now-1600000,hours:[],written:27154,used:67080,allowance:34743,robotSince:now,robotWrites:0};
context.trend(data);
assert.match(el('forecast').textContent,/樣本不足/);
data.baseline=[now-26*60000,55561,25143];
context.trend(data);
assert.match(el('pace').textContent,/4,641/);
assert.match(el('forecast').textContent,/12\/14.*01:20/);
context.trend({...data,written:36000});
assert.match(el('robot-status').textContent,/暫停/);
const real=Date.now;
try {
 let t=now;
 Date.now=()=>t;
 const meter={used:0,written:0,day:1,sql:{exec(){return []}}};
 const activity=new Activity(meter,{stats:{}});
 for(let i=0;i<70;i++){activity.record();t+=60000;}
 assert.ok(activity.data.samples.length<=32);
 assert.equal(activity.report().baseline[0],t-31*60000);
 t+=3600000;activity.record();
 assert.equal(activity.report().baseline,null);
} finally {Date.now=real;}
