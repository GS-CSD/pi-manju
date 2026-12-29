import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,watch} from 'node:fs';
import path from 'node:path';
import type {DatabaseSync} from 'node:sqlite';

const key=(value:string)=>createHash('sha256').update(value).digest('hex');
const leaseMs=30_000;
type Gate={rate:number;next:number;cool:number};
type Claim={conn:string;owner:string;pid:number;expires:number;active:number;task:string};
export class SharedWait extends Error {
  constructor(readonly until:number){super('连接正在限流或冷却，未提交。');}
}

// One database per JSON job directory. Store only opaque connection/task keys,
// process liveness and deadlines. No provider data or project snapshots.
export class SharedConnectionLimits {
  private file:string;
  private initialized=false;
  constructor(directory:string){this.file=path.join(directory,'.studio-limits.sqlite');}

  private access<T>(write:boolean,fn:(db:DatabaseSync)=>T){
    if(!this.initialized)mkdirSync(path.dirname(this.file),{recursive:true});
    const {DatabaseSync}=process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
    const db=new DatabaseSync(this.file);
    try{
      db.exec('PRAGMA busy_timeout=500');
      if(!this.initialized){
        db.exec(`CREATE TABLE IF NOT EXISTS gates (conn TEXT PRIMARY KEY,rate INTEGER NOT NULL,next INTEGER NOT NULL,cool INTEGER NOT NULL);
          CREATE TABLE IF NOT EXISTS claims (owner TEXT PRIMARY KEY,conn TEXT NOT NULL,task TEXT NOT NULL,
            pid INTEGER NOT NULL,expires INTEGER NOT NULL,active INTEGER NOT NULL);
          CREATE INDEX IF NOT EXISTS by_conn ON claims(conn);`);
        this.initialized=true;
      }
      if(write)db.exec('BEGIN IMMEDIATE');
      const result=fn(db);
      if(write)db.exec('COMMIT');
      return result;
    }finally{db.close();}
  }
  private gate(db:DatabaseSync,conn:string){
    return db.prepare('SELECT rate,next,cool FROM gates WHERE conn=?').get(conn) as Gate|undefined
      ?? {rate:0,next:0,cool:0};
  }
  private save(db:DatabaseSync,conn:string,g:Gate){
    this.reads.clear();
    db.prepare('INSERT OR REPLACE INTO gates VALUES(?,?,?,?)').run(conn,g.rate,g.next,g.cool);
  }
  // One synchronous scheduler pass can inspect the same connection for
  // hundreds of ready nodes. Admission always reads again inside its transaction.
  private reads=new Map<string,Gate>();
  inspect(id:string){
    const recent=this.reads.get(id);
    if(recent)return recent;
    if(!this.reads.size)queueMicrotask(()=>this.reads.clear());
    const gate=this.access(false,db=>this.gate(db,key(id)));
    this.reads.set(id,gate);
    return gate;
  }
  configure(id:string,rate:number){
    if(!Number.isInteger(rate)||rate<0||rate>600)throw Error('无效的连接速率。');
    this.access(true,db=>{
      const conn=key(id),g=this.gate(db,conn),now=Date.now();
      // Preserve the unspent fraction on a policy change. Never refill on reapply.
      const next=rate&&g.rate&&g.next>now?now+Math.ceil((g.next-now)*g.rate/rate):0;
      this.save(db,conn,{...g,rate,next});
    });
  }
  limited(id:string,ms:number){
    this.access(true,db=>{
      const conn=key(id),g=this.gate(db,conn);
      g.cool=Math.max(g.cool,Date.now()+Math.max(1,ms));
      this.save(db,conn,g);
    });
  }
  // Capacity one. Debit only on publishing a new intent or a safe retry.
  // A failed atomic replacement rolls back the debit before any backoff.
  submit(id:string,publish:()=>void){
    this.access(true,db=>{
      const conn=key(id),g=this.gate(db,conn),now=Date.now();
      const due=Math.max(g.next,g.cool);
      if(due>now)throw new SharedWait(due);
      if(g.rate)this.save(db,conn,{...g,next:now+Math.ceil(60000/g.rate)});
      publish();
    });
  }
  private claims(db:DatabaseSync,now:number){
    const rows=db.prepare('SELECT conn,owner,pid,expires,active,task FROM claims WHERE expires>?').all(now) as Claim[];
    return rows.filter(row=>{
      if(row.pid===process.pid)return true;
      try{process.kill(row.pid,0);return true;}
      catch(e){return (e as NodeJS.ErrnoException).code!=='ESRCH';}
    });
  }
  snapshot(ids:string[]){
    return this.access(false,db=>{
      const claims=this.claims(db,Date.now());
      const now=Date.now();
      return ids.map(connectionId=>{
        const conn=key(connectionId),g=this.gate(db,conn);
        const rows=claims.filter(row=>row.conn===conn);
        const querying=rows.filter(row=>row.active).length;
        return {connectionId,querying,waiting:rows.length-querying,perMinute:g.rate,
          ...(g.next>now?{nextAt:g.next}:{}),...(g.cool>now?{retryAt:g.cool}:{})};
      });
    });
  }

  // Watch commits while waiting. The fallback also detects a crashed owner
  // when the OS has no final write to notify us about.
  wait(ms:number,signal?:AbortSignal){
    signal?.throwIfAborted();
    return new Promise<void>((resolve,reject)=>{
      const done=()=>{
        clearTimeout(timer);watcher?.close();signal?.removeEventListener('abort',done);
        if(signal?.aborted)reject(signal.reason);else resolve();
      };
      const timer=setTimeout(done,Math.min(Math.max(10,ms),2147483647));
      let watcher:ReturnType<typeof watch>|undefined;
      try{
        watcher=watch(this.file,{persistent:false},done);
        watcher.on('error',done);
      }catch{/* timer remains authoritative */}
      signal?.addEventListener('abort',done,{once:true});
    });
  }
  async query<T>(id:string,jobId:string,limit:number,operation:()=>Promise<T>,signal?:AbortSignal){
    if(!Number.isSafeInteger(limit)||limit<1)throw Error('无效的查询并发上限。');
    const owner=randomUUID(),conn=key(id),task=key(jobId);
    let heartbeat:ReturnType<typeof setInterval>|undefined;
    try{
      for(;;){
        signal?.throwIfAborted();
        const wait=this.access(true,db=>{
          const now=Date.now(),gate=this.gate(db,conn);
          const all=this.claims(db,now).filter(row=>row.active);
          const active=all.filter(row=>row.conn===conn);
          const allowed=gate.cool<=now&&all.length<4&&active.length<limit&&!active.some(row=>row.task===task);
          if(!heartbeat||allowed){
            db.prepare('DELETE FROM claims WHERE expires<=?').run(now);
            db.prepare('INSERT OR REPLACE INTO claims VALUES(?,?,?,?,?,?)')
              .run(owner,conn,task,process.pid,now+leaseMs,Number(allowed));
          }
          return allowed?0:gate.cool>now?gate.cool-now:1000;
        });
        if(!heartbeat){
          heartbeat=setInterval(()=>{
            try{this.access(true,db=>db.prepare('UPDATE claims SET expires=? WHERE owner=?').run(Date.now()+leaseMs,owner));}
            catch{/* a transient writer conflict is retried on the next tick */}
          },leaseMs/3);
          heartbeat.unref();
        }
        if(!wait)break;
        await this.wait(wait,signal);
      }
      signal?.throwIfAborted();
      return await operation();
    }finally{
      if(heartbeat){
        clearInterval(heartbeat);
        this.access(true,db=>db.prepare('DELETE FROM claims WHERE owner=?').run(owner));
      }
    }
  }
}
