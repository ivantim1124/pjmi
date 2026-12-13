// One daily rollup. No timers, per-tile SQL writes, IPs or full visitor IDs.
export class Activity {
  constructor(meter,history) {
    this.meter=meter;
    this.history=history;
    this.sql=meter.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS board_settings (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    this.manual=false;
    let saved;
    for(const row of this.sql.exec('SELECT id,value FROM board_settings')) {
      if(row.id===1) this.manual=row.value==='1';
      if(row.id===2) saved=JSON.parse(row.value);
    }
    this.reset(saved?.day===meter.day?saved:null);
  }

  reset(saved) {
    const m=this.meter;
    this.data=saved || {day:m.day,start:Date.now(),read:m.used,write:m.written,
      hours:Array(24).fill(null),hits:0,misses:0,joins:0};
    this.visitors=new Set(this.data.names);
    delete this.data.names;
    if(saved) Object.assign(this.history.stats,saved.stats);
    else for(const k in this.history.stats) this.history.stats[k]=0;
    delete this.data.stats;
    this.last=Date.now();
    this.dirty=false;
  }

  lock(value) {
    if(this.manual===value) return;
    this.sql.exec('INSERT OR REPLACE INTO board_settings VALUES(1,?)',value?'1':'0');
    this.manual=value;
  }

  visit(visitor) {
    if(this.visitors.size<10000) this.visitors.add(visitor.slice(0,12));
    this.dirty=true;
  }

  record(force=false) {
    const m=this.meter, now=Date.now();
    if(this.data.day!==m.day) this.reset();
    const d=this.data;
    const slot=Math.floor(now/3600000)%24;
    const hour=d.hours[slot]??=[0,0];
    if(d.read!==m.used || d.write!==m.written) {
      hour[0]+=Math.max(0,m.used-d.read);
      hour[1]+=Math.max(0,m.written-d.write);
      d.read=m.used;
      d.write=m.written;
      this.dirty=true;
    }
    if(!this.dirty || (!force && now-this.last<60000) || m.reason) return;
    this.last=now;
    this.sql.exec('INSERT OR REPLACE INTO board_settings VALUES(2,?)',
      JSON.stringify({...d,names:[...this.visitors],stats:this.history.stats}));
    this.dirty=false;
  }

  report() {
    const {start,hours,hits,misses,joins}=this.data;
    return {start,hours,hits,misses,joins,visitors:this.visitors.size,
      manual:this.manual,now:Date.now(),stats:this.history.stats};
  }
}
