import {expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createConfiguredGptReader} from '../agent/pi/configuredGpt';

it('loads the saved desktop GPT for the default Studio profile without listing its key or borrowing it for another profile',async()=>{
 const discover = vi.fn(async () => [{id:'gpt-6',name:'GPT 6'},{id:'custom/alias',name:'Alias'},{id:'gpt-6',name:'duplicate'}]);
 const readConfiguredGpt = createConfiguredGptReader(discover);
 const root=await mkdtemp(path.join(tmpdir(),'configured-gpt-'));
 try{
   const dir=path.join(root,'.jarvis-video-studio-preview');await mkdir(dir);
   const file='.jarvis-model-config.json';
   const config={model:'gpt-5.5',baseUrl:'https://relay.example',apiKey:'fixture-secret'};
   await writeFile(path.join(root,file),JSON.stringify(config));
   const connection=await readConfiguredGpt(dir,root);
   expect(connection).toMatchObject({models:['gpt-6','custom/alias'],baseUrl:'https://relay.example/v1',api:'openai-completions'});
   expect(connection).not.toHaveProperty('apiKey');
   expect((await readConfiguredGpt(dir,root,connection!.provider))?.apiKey).toBe(config.apiKey);
   expect(discover).toHaveBeenCalledTimes(1);
   expect(await readConfiguredGpt(path.join(root,'other'),root)).toBeUndefined();
   discover.mockRejectedValueOnce(Error('offline'));
   await writeFile(path.join(root,file),JSON.stringify({...config,apiKey:'rotated'}));
   expect(await readConfiguredGpt(dir,root)).toMatchObject({models:['gpt-5.5'],name:expect.stringContaining('目录读取失败')});
   discover.mockResolvedValueOnce([]);
   await writeFile(path.join(dir,file),JSON.stringify({...config,baseUrl:'https://api.openai.com/v1/responses'}));
   const changed=await readConfiguredGpt(dir,root,connection!.provider);
   expect(changed).toMatchObject({baseUrl:'https://api.openai.com/v1',api:'openai-responses',models:[]});
   expect(changed).not.toHaveProperty('apiKey');
 }finally{await rm(root,{recursive:true,force:true})}
});
