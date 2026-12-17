import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {codexExecutable} from './executable.mjs';
test('resolves explicit, PATH and managed CLI in order without touching account homes',async()=>{
  const home=await mkdtemp(path.join(tmpdir(),'studio-codex-executable-'));
  const make=async file=>{await mkdir(path.dirname(file),{recursive:true});await writeFile(file,'#!/bin/sh\nexit 0\n');await chmod(file,0o700);};
  try{
    const root=path.join(home,'Library/Application Support/CindyGlobal/codex-package');
    for(const version of ['0.9.0','0.10.0'])await make(path.join(root,version,'bin/codex'));
    assert.equal(codexExecutable({env:{PATH:''},home,platform:'darwin'}),path.join(root,'0.10.0/bin/codex'));
    const bin=path.join(home,'bin');await make(path.join(bin,'codex'));
    assert.equal(codexExecutable({env:{PATH:bin},home,platform:'darwin'}),path.join(bin,'codex'));
    assert.equal(codexExecutable({env:{PATH:bin,JARVIS_CODEX_EXECUTABLE:'/chosen/codex'},home,platform:'darwin'}),'/chosen/codex');
    assert.equal(codexExecutable({env:{PATH:''},home,platform:'linux'}),'codex');
  }finally{await rm(home,{recursive:true,force:true});}
});
