import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export function update(run=(...args)=>execFileSync('git',args,{encoding:'utf8'})){
  if(run('status','--porcelain').trim())throw Error('工作区有本地修改，已取消更新。');
  const branch=run('symbolic-ref','--short','HEAD').trim();
  const upstream=run('rev-parse','--abbrev-ref','@{upstream}').trim();
  if(!branch||!upstream)throw Error('需要具有跟踪分支的本地 Git 仓库。');
  console.log('更新 '+branch+' ← '+upstream);
  run('pull','--ff-only','--no-rebase');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)update();
