// @vitest-environment node
import {expect,it,afterEach} from 'vitest';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createProviderLayoutStore} from '../providerLayoutStore';
import {createModelVisibilityStore} from '../modelVisibilityStore';

let directory:string;
afterEach(async()=>{if(directory)await rm(directory,{recursive:true,force:true});});
const items=['connection:a','connection:b','subscription','copilot'];

it('migrates only once and rebases moves and aliases without changing model visibility',async()=>{
  directory=await mkdtemp(path.join(tmpdir(),'layout-'));
  const store=createProviderLayoutStore(directory);
  const visibility=createModelVisibilityStore(directory);
  const previous=await visibility.update({ids:[JSON.stringify(['a','m'])],visible:false});
  await store.update({kind:'initialize',order:items});
  await Promise.all([
    store.update({kind:'rename',id:items[0],name:'  文本  '}),
    store.update({kind:'move',items:items.slice(0,3),from:'subscription',to:items[0],after:false}),
    store.update({kind:'rename',id:'subscription',name:'账号'}),
    store.update({kind:'initialize',order:items})
  ]);
  const reopened=createProviderLayoutStore(directory);
  expect(await reopened.read()).toEqual({version:1,revision:4,order:['subscription',items[0],items[1],'copilot'],aliases:{'connection:a':'文本',subscription:'账号'}});
  const next=await reopened.update({kind:'rename',id:'subscription',name:null});
  expect(next.aliases).toEqual({'connection:a':'文本'});
  expect(await visibility.read()).toEqual(previous);
});

it('rejects malformed changes and leaves corrupt files intact',async()=>{
  directory=await mkdtemp(path.join(tmpdir(),'layout-'));
  const store=createProviderLayoutStore(directory);
  for(const id of ['../other','constructor','__proto__','connection:']){
    await expect(store.update({kind:'rename',id,name:'a'})).rejects.toThrow();
  }
  await expect(store.update({kind:'rename',id:'configured',name:'   '})).rejects.toThrow();
  await expect(store.update({kind:'move',items,from:'configured',to:'copilot',after:true})).rejects.toThrow();
  expect((await store.read()).revision).toBe(0);
  const file=path.join(directory,'provider-layout.json');
  await writeFile(file,'broken');
  await expect(store.update({kind:'initialize',order:items})).rejects.toThrow();
  expect(await readFile(file,'utf8')).toBe('broken');
});
