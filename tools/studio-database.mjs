import {DatabaseSync,backup} from 'node:sqlite';
import {chmod,link,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

function check(db){
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000');
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('SQLite 校验失败。');
  if(db.prepare('PRAGMA user_version').get().user_version!==1)throw Error('不支持此数据库版本。');
  if(db.prepare("SELECT value FROM project_meta WHERE key='schema_version'").get()?.value!=='1')throw Error('无法识别项目库。');
  return db.prepare('SELECT count(*) AS total FROM projects').get().total;
}

export async function snapshot(source,target){
  const db=new DatabaseSync(resolve(source),{readOnly:true});
  let dir;
  try{
    check(db);
    dir=await mkdtemp(join(dirname(resolve(target)),'.studio-snapshot-'));
    const tmp=join(dir,'projects.sqlite');
    await backup(db,tmp);
    await chmod(tmp,0o600);
    const copy=new DatabaseSync(tmp,{readOnly:true});
    let count;
    try{count=check(copy);}finally{copy.close();}
    // Publish only a complete file, atomically refusing an existing destination.
    await link(tmp,resolve(target));
    return count;
  }finally{
    db.close();
    if(dir)await rm(dir,{recursive:true,force:true});
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,source,target]=process.argv.slice(2);
  if(!['backup','restore'].includes(mode)||!source||!target)throw Error('用法 node tools/studio-database.mjs backup|restore 源数据库 新文件');
  const count=await snapshot(source,target);
  console.log((mode==='backup'?'已备份':'已恢复到新文件')+'，项目记录 '+count+' 条。仅包含 SQLite 数据，不含外部素材或密钥。');
}
