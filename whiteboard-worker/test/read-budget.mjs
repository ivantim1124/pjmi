import assert from 'node:assert/strict';
import { ReadBudget } from '../src/read-budget.js';

let row, writtenRow, now=Date.UTC(2026,11,12,23,59,59);
const original=Date.now;
Date.now=()=>now;
const storage={
  transactionSync:fn=>fn(),
  sql:{exec(query,day,reserved) {
    const writeMeter=query.includes('id=2') || query.includes('VALUES (2,');
    if(query.startsWith('INSERT')) {
      if(writeMeter) writtenRow={day,reserved};
      else row={day,reserved};
    }
    const result=writeMeter?writtenRow:row;
    return {
      rowsRead:query==='scan'?day:1,rowsWritten:query==='mark'?day:0,
      toArray:()=>query.startsWith('SELECT') && result?[result]:[]
    };
  }}
};
try {
  let budget=new ReadBudget(storage);
  budget.sql.exec('mark',128);
  assert.equal(new ReadBudget(storage).written,136);
  budget=new ReadBudget(storage);
  for(const [index,limit] of [2500000,3500000,4000000,4500000].entries()) {
    budget.sql.exec('scan',limit-budget.used-2);
    assert.equal(budget.level,index);
    budget.transactionSync(()=>budget.sql.exec('scan',1));
    assert.equal(budget.level,index+1);
    budget=new ReadBudget(storage);
    assert.equal(budget.level,index+1);
    assert.ok(budget.used>=limit);
  }
  assert.equal(budget.reason,'reads');
  now+=1000;
  assert.equal(budget.level,0);
  assert.equal(new ReadBudget(storage).level,0);
  assert.equal(budget.written,0);
  budget.sql.exec('mark',89999);
  assert.equal(budget.level,0);
  budget.alarmWrite();
  assert.equal(budget.reason,'writes');
  assert.equal(budget.level,4);
  assert.equal(new ReadBudget(storage).reason,'writes');
  now+=86400000;
  assert.equal(budget.level,0);
  assert.equal(budget.reason,null);
  budget.transactionSync(()=>budget.sql.exec('mark',90001));
  assert.equal(new ReadBudget(storage).reason,'writes');
} finally { Date.now=original; }
