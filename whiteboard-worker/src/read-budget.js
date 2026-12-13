const DAY = 86400000;
const BLOCK = 512;
const thresholds = [2500000,3500000,4000000,4500000];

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
    this.day=day;
    this.reserved=row?.day===day?row.reserved:0;
    this.used=this.reserved+cursor.rowsRead+writes.rowsRead;
    this.checkpoint();
  }

  checkpoint() {
    if(this.inTransaction) return;
    // Avoid turning the meter into one extra write per stroke.
    if(this.written-this.savedWrites>=128 && this.reserved<4500000) {
      const cursor=this.raw.exec('INSERT OR REPLACE INTO read_budget VALUES (2,?,?)',this.day,this.written);
      this.savedWrites=this.written;
      this.used+=cursor.rowsRead;
      this.written+=cursor.rowsWritten||0;
    }
    if(this.used<=this.reserved || this.reserved>=4500000) return;
    const reserved=Math.ceil((this.used+2)/BLOCK)*BLOCK;
    const cursor=this.raw.exec('INSERT OR REPLACE INTO read_budget VALUES (1,?,?)',this.day,reserved);
    this.used+=cursor.rowsRead;
    this.written+=cursor.rowsWritten||0;
    this.reserved=reserved;
  }

  get level() {
    this.roll();
    return thresholds.filter(t=>this.used>=t).length;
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
