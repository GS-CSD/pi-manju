import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {snapshot} from './studio-database.mjs';
import {update} from './studio-update.mjs';

test('backup includes committed WAL pages and restore refuses to replace any existing database',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-maintenance-'));
  const [src,dest,recovered]=['live','copy','restore'].map(n=>join(dir,n+'.sqlite'));
  const db=new DatabaseSync(src);
  try{
    db.exec("PRAGMA journal_mode=WAL; PRAGMA user_version=1; CREATE TABLE projects(title); CREATE TABLE project_meta(key,value); INSERT INTO project_meta VALUES('schema_version','1'); INSERT INTO projects VALUES('original')");
    assert.equal(await snapshot(src,dest),1);
    db.exec("UPDATE projects SET title='later'");
    await assert.rejects(snapshot(dest,src),{code:'EEXIST'});
    assert.equal(await snapshot(dest,recovered),1);
    const copy=new DatabaseSync(recovered,{readOnly:true});
    try{
      assert.equal(copy.prepare('SELECT title FROM projects').get().title,'original');
      assert.equal(db.prepare('SELECT title FROM projects').get().title,'later');
    }finally{copy.close();}
    db.exec('PRAGMA user_version=2');
    await assert.rejects(snapshot(src,join(dir,'future.sqlite')),/版本/);
  }finally{db.close();await rm(dir,{recursive:true,force:true});}
});

test('update skips dirty checkouts and issues a fast-forward pull only for tracked clean branches',()=>{
  const commands=[];
  const run=(...cmd)=>{commands.push(cmd);return ({status:'', 'symbolic-ref':'main','rev-parse':'origin/main'})[cmd[0]]??'';};
  assert.throws(()=>update(()=> ' M studio.cmd'),/修改/);
  assert.throws(()=>update(()=>''),/跟踪/);
  update(run);
  assert.deepEqual(commands.at(-1),['pull','--ff-only','--no-rebase']);
});
