import assert from 'node:assert/strict';
import { ReadBudget } from '../src/read-budget.js';

let row, now=Date.UTC(2026,11,12,23,59,59);
const original=Date.now;
Date.now=()=>now;
const storage={
  transactionSync:fn=>fn(),
  sql:{exec(query,day,reserved) {
    if(query.startsWith('INSERT')) row={day,reserved};
    return {
      rowsRead:query==='scan'?day:1,
      toArray:()=>query.startsWith('SELECT') && row?[row]:[]
    };
  }}
};
try {
  let budget=new ReadBudget(storage);
  for(const [index,limit] of [2500000,3500000,4000000,4500000].entries()) {
    budget.sql.exec('scan',limit-budget.used-2);
    assert.equal(budget.level,index);
    budget.transactionSync(()=>budget.sql.exec('scan',1));
    assert.equal(budget.level,index+1);
    budget=new ReadBudget(storage);
    assert.equal(budget.level,index+1);
    assert.ok(budget.used>=limit);
  }
  now+=1000;
  assert.equal(budget.level,0);
  assert.equal(new ReadBudget(storage).level,0);
} finally { Date.now=original; }
