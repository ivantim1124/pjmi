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
      if(row.id===3) this.lastClear=JSON.parse(row.value);
      if(row.id===1) this.manual=row.value==='1';
      if(row.id===2) saved=JSON.parse(row.value);
    }
    this.reset(saved?.day===meter.day?saved:null);
  }

  reset(saved) {
    const m=this.meter;
    this.data=saved || {day:m.day,start:Date.now(),read:m.used,write:m.written,
      hours:Array(24).fill(null),hits:0,misses:0,joins:0};
    this.data.local??=0;
    this.data.samples??=[];
    this.data.robotSince??=Date.now();
    this.data.robotWrites??=0;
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
    const key=visitor.slice(0,12);
    if(this.visitors.size>=10000 || this.visitors.has(key)) return false;
    this.visitors.add(key);
    this.dirty=true;
    return true;
  }

  // Restore admitted sockets after hibernation and at the UTC day boundary.
  // Keep the queue out of the visitor total and checkpoint once per group.
  reconcile(sessions) {
    if(this.data.day!==this.meter.day) this.reset();
    let changed=false;
    for(const {state} of sessions.values()) {
      if(state.until>Date.now() && this.visit(state.visitor)) changed=true;
    }
    if(changed) this.record(true);
  }

  sample(msg) {
    const fields=['hits','misses','joins','local'];
    const values=fields.map(k=>msg[k]??0);
    if(!values.every(n=>Number.isInteger(n) && n>=0 && n<=256)) return;
    const first=fields.some((k,i)=>values[i]>0 && !this.data[k]);
    fields.forEach((k,i)=>this.data[k]+=values[i]);
    this.dirty=true;
    if(first) this.record(true);
  }

  record(force=false) {
    const m=this.meter, now=Date.now();
    if(this.data.day!==m.day) this.reset();
    const d=this.data;
    // Reuse the existing rollup. Never write just to create a rate sample.
    const samples=d.samples;
    while(samples.length && now-samples[0][0]>31*60000) samples.shift();
    if(!samples.length || now-samples.at(-1)[0]>=60000)
      samples.push([now,m.used,m.written]);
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
    const {start,hours,hits,misses,joins,local}=this.data;
    const {samples,robotSince,robotWrites}=this.data;
    const now=Date.now();
    const baseline=samples.find(([time])=>now-time<=31*60000 && now-time>=15*60000);
    return {start,hours,hits,misses,joins,local,visitors:this.visitors.size,
      baseline:baseline??null,robotSince,robotWrites,
      manual:this.manual,now,stats:this.history.stats};
  }
}
