const DAY = 86400000;
const BLOCK = 512;
const thresholds = [2500000,3500000,4000000,4500000];
const WRITE_LIMIT=90000;

// Reserve blocks in SQLite so a hibernation loses unused credit, never the
// accumulated counter. Account for the meter's own reads outside the wrapper.
export class ReadBudget {
  constructor(storage) {
    this.storage=storage;
    this.raw=storage.sql;
    this.raw.exec('CREATE TABLE IF NOT EXISTS read_budget (id INTEGER PRIMARY KEY, day INTEGER, reserved INTEGER)');
    this.sql={exec:(...args)=>this.exec(...args)};
    this.roll();
  }

  roll() {
    const day=Math.floor(Date.now()/DAY);
    if(day===this.day) return;
    const cursor=this.raw.exec('SELECT day,reserved FROM read_budget WHERE id=1');
    const row=cursor.toArray()[0];
    const writes=this.raw.exec('SELECT day,reserved FROM read_budget WHERE id=2');
    const previous=writes.toArray()[0];
    this.savedWrites=this.written=previous?.day===day ? previous.reserved : 0;
    this.writeBlock=8;
    this.day=day;
    this.reserved=row?.day===day?row.reserved:0;
    this.used=this.reserved+cursor.rowsRead+writes.rowsRead;
    this.checkpoint();
  }

  checkpoint() {
    if(this.inTransaction) return;
    if(this.used>this.reserved && this.reserved<4500000 && this.written<WRITE_LIMIT) {
      const reserved=Math.ceil((this.used+2)/BLOCK)*BLOCK;
      const cursor=this.raw.exec('INSERT OR REPLACE INTO read_budget VALUES (1,?,?)',this.day,reserved);
      this.used+=cursor.rowsRead;
      this.written+=cursor.rowsWritten||0;
      this.reserved=reserved;
    }
    // Reserve ahead of actual writes. Start small after wake, then amortize
    // bookkeeping during sustained drawing. Persist even a one-row crossing.
    if(this.written>this.savedWrites && this.savedWrites<WRITE_LIMIT) {
      const reserve=Math.ceil((this.written+2)/this.writeBlock)*this.writeBlock;
      const cursor=this.raw.exec('INSERT OR REPLACE INTO read_budget VALUES (2,?,?)',this.day,reserve);
      this.savedWrites=reserve;
      this.used+=cursor.rowsRead;
      this.written+=cursor.rowsWritten||0;
      this.writeBlock=Math.min(128,this.writeBlock*4);
    }
  }

  get reason() {
    this.roll();
    if(this.written>=WRITE_LIMIT) return 'writes';
    if(this.used>=4500000) return 'reads';
    return null;
  }

  get level() {
    if(this.reason) return 4;
    return thresholds.filter(t=>this.used>=t).length;
  }

  alarmWrite() {
    this.roll();
    this.written++;
    this.checkpoint();
  }

  transactionSync(fn) {
    this.inTransaction=true;
    try { return this.storage.transactionSync(fn); }
    finally { this.inTransaction=false; this.checkpoint(); }
  }

  exec(...args) {
    this.roll();
    const cursor=this.raw.exec(...args);
    // All application queries return bounded pages. Consume the cursor before
    // sampling rowsRead, which includes scanned rows filtered out by SQLite.
    const rows=cursor.toArray();
    this.written+=cursor.rowsWritten||0;
    this.used+=cursor.rowsRead;
    this.checkpoint();
    return {
      [Symbol.iterator]:()=>rows[Symbol.iterator](),
      toArray:()=>rows,
      one() {
        if(rows.length!==1) throw new Error('Expected one row');
        return rows[0];
      }
    };
  }
}
