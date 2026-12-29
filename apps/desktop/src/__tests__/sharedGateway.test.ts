// @vitest-environment node
import {fork,type ChildProcess} from 'node:child_process';
import {mkdtemp,mkdir,rm,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {build} from 'esbuild';
import {beforeAll,afterAll,afterEach,expect,it,vi} from 'vitest';

let dir:string,root:string;
const children:ChildProcess[]=[];
let active=0,peak=0;
beforeAll(async()=>{
  dir=await mkdtemp(path.join(tmpdir(),'studio-gateways-'));
  await build({entryPoints:[fileURLToPath(new URL('./fixtures/sharedGateway.ts',import.meta.url))],
    define:{'import.meta.url':JSON.stringify(import.meta.url)},outfile:path.join(dir,'gateway.cjs'),platform:'node',bundle:true});
});
async function stop(c:ChildProcess){
  if(c.exitCode!==null||c.signalCode!==null)return;
  const ended=new Promise(resolve=>c.once('exit',resolve));
  c.kill();await ended;
}
afterEach(async()=>{await Promise.all(children.splice(0).map(stop));});
afterAll(async()=>{await rm(dir,{recursive:true,force:true,maxRetries:3});});
type Result={perf?:import('@jarvis/runtime/videoStudio/browser').WorkflowPerformance;status:string;id:string;reason?:string};
async function gateway(mode='normal'){
  const cwd=await mkdtemp(path.join(dir,'working-'));
  const child=fork(path.join(dir,'gateway.cjs'),[root,mode],{cwd,execArgv:[],env:{
    HOME:cwd,USERPROFILE:cwd,TMP:cwd,TEMP:cwd,APPDATA:cwd,LOCALAPPDATA:cwd,SystemRoot:process.env.SystemRoot
  }});
  children.push(child);
  const events:string[]=[],results:Result[]=[];
  child.on('message',m=>{
    if(m==='post')peak=Math.max(peak,++active);
    if(m==='returned')active--;
    if(typeof m==='string')events.push(m);else results.push(m as Result);
  });
  async function seen(prefix:string){await vi.waitFor(()=>expect(events.some(e=>e.startsWith(prefix+'@'))).toBe(true),{timeout:3500});}
  async function wait(event:string){await vi.waitFor(()=>expect(events).toContain(event),{timeout:3500});}
  await wait('ready');
  return {events,child,seen,send:(cmd:string,id='one',conn='relay')=>child.send({cmd,id,conn}),wait,
    async result(){await vi.waitFor(()=>expect(results.length).toBeGreaterThan(0),{timeout:4000});return results.shift()!;}};
}
async function pair(mode='normal'){
  root=await mkdtemp(path.join(dir,'shared-'));
  await mkdir(path.join(root,'jobs'));
  return Promise.all([gateway(mode),gateway(mode)]);
}
it.each(['same','different','canvas','independent'])('two real gateway processes, %s',async kind=>{
  active=peak=0;
  const [a,b]=await pair();
  a.send('node');
  b.send(kind==='canvas'?'canvas':'node',kind==='same'?'one':'two',kind==='independent'?'other':'relay');
  await Promise.all([a.wait('prepared'),b.wait('prepared')]);
  a.send('release');b.send('release');
  const results=await Promise.all([a.result(),b.result()]);
  const posts=[...a.events,...b.events].filter(m=>m==='post').length;
  console.log(kind,'POST',posts,'peak',peak,results.map(x=>x.status));
  expect(posts).toBe(kind==='independent'?2:1);
  expect(peak).toBe(kind==='independent'?2:1);
  expect(results.some(x=>['queued','running','succeeded'].includes(x.status))).toBe(true);
});
it('rejects a duplicate node even if another slot is available',async()=>{
  const [a,b]=await pair('two');
  a.send('node');b.send('node');
  await Promise.all([a.wait('prepared'),b.wait('prepared')]);
  a.send('release');b.send('release');
  const results=await Promise.all([a.result(),b.result()]);
  expect(results.filter(x=>x.status==='rejected')).toHaveLength(1);
  expect([...a.events,...b.events].filter(m=>m==='post')).toHaveLength(1);
});
it('retains the late provider ID when cancellation ran before acceptance was known',async()=>{
  const [a,b]=await pair('hold');
  a.send('release');a.send('node');await a.wait('post');
  const name=(await readdir(path.join(root,'jobs'))).find(file=>file.endsWith('.json'))!;
  b.send('cancel',name.slice(0,-5));
  expect((await b.result()).status).toBe('paused');
  a.send('accept');
  expect((await a.result()).status).toBe('running');
  const job=JSON.parse(await readFile(path.join(root,'jobs',name),'utf8'));
  expect(job.remoteTaskId).toBe('remote-'+a.child.pid+'-one');
  b.send('release');b.send('node');
  expect((await b.result()).status).toBe('rejected');
  expect(b.events).not.toContain('post');
});
it('preserves both workflow journals on parallel connections',async()=>{
  const [a,b]=await pair();
  a.send('canvas');b.send('canvas','two','other');
  await Promise.all([a.wait('prepared'),b.wait('prepared')]);
  a.send('release');b.send('release');
  const result=await Promise.all([a.result(),b.result()]);
  expect(result.map(x=>x.status)).toEqual(['succeeded','succeeded']);
  const journal=JSON.parse(await readFile(path.join(root,'workflows.json'),'utf8'));
  console.log('parallel canvas journal count',journal.runs.length);
  expect(journal.runs.map((run:{projectId:string})=>run.projectId).sort()).toEqual(['one','two']);
});

it('keeps accepted work after exit and ignores an older poll after durable cancellation',async()=>{
  const [a,b]=await pair();
  a.send('release');a.send('node');
  const first=await a.result();expect(first.id).toBeTruthy();
  await stop(a.child);
  b.send('release');b.send('node','two');
  expect((await b.result()).status).toBe('rejected');
  const c=await gateway('late');
  c.send('poll',first.id);await c.wait('reading');
  b.send('cancel',first.id);expect((await b.result()).status).toBe('cancelled');
  c.send('release');await c.result();
  b.send('read',first.id);expect((await b.result()).status).toBe('cancelled');
  b.send('node','two');expect((await b.result()).id).toBeTruthy();
  console.log('accepted exit POST 1, cancelled, subsequent POST',b.events.filter(m=>m==='post').length);
  expect(b.events.filter(m=>m==='post')).toHaveLength(1);
});
it('wakes a waiting canvas only after the other host commits cancellation',async()=>{
  const [a,b]=await pair();
  a.send('release');a.send('node');
  const first=await a.result();
  b.send('release');b.send('canvas','two');
  await b.wait('queued');
  expect(b.events).not.toContain('post');
  a.send('cancel',first.id);
  expect((await a.result()).status).toBe('cancelled');
  expect((await b.result()).status).toBe('succeeded');
  expect(b.events.filter(m=>m==='post')).toHaveLength(1);
  console.log('waiting canvas POST 0 before cancellation, 1 after');
});

it('holds unknown acceptance after a forced exit without repeating a POST',async()=>{
  root=await mkdtemp(path.join(dir,'shared-'));
  const a=await gateway('unknown');
  a.send('release');a.send('node');await a.wait('post');await stop(a.child);
  const b=await gateway();
  b.send('release');
  for(const id of ['one','two']){
    b.send('node',id);expect((await b.result()).status).toBe('rejected');
  }
  expect(b.events).not.toContain('post');
  console.log('unknown exit POST 1, replay 0');
});

function times(g:Awaited<ReturnType<typeof gateway>>,kind:string){
  return g.events.filter(e=>e.startsWith(kind+'@')).map(e=>Number(e.split('@')[1]));
}
it.each(['rate','limited'])('shared connection clock: %s',async mode=>{
  const [a,b]=await pair(mode);
  a.send(mode==='rate'?'canvas':'node');
  await a.wait('prepared');
  if(mode==='rate'){a.send('policy','60');await a.wait('configured');}
  a.send('release');await a.seen('post');
  if(mode==='limited')expect((await a.result()).status).toBe('retrying');
  b.send('release');b.send('node','two');
  const first=await b.result();
  const t=times(a,'post')[0];
  console.log(mode,'burst POST times (ms)',[0,...times(b,'post').map(n=>n-t)],first.status);
  expect(first.status).toBe('rejected');
  b.send('perf','visible');
  const shared=(await b.result()).perf?.shared?.[0];
  if(mode==='rate'){
    expect(shared?.perMinute).toBe(60);
    expect(shared?.nextAt).toBeGreaterThan(t+800);
  }else expect(shared?.retryAt).toBeGreaterThanOrEqual(t+1000);
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,t+1100-Date.now())));
  b.send('node','two');
  expect((await b.result()).status).toBe('running');
  console.log(mode,'allowed POST gap ms',times(b,'post')[0]-t);
  expect(times(b,'post')[0]-t).toBeGreaterThanOrEqual(990);
  expect(times(a,'post')).toHaveLength(1);
});
async function seedQueries(other=false){
  root=await mkdtemp(path.join(dir,'queries-'));
  const seed=await gateway('two');seed.send('release');
  seed.send('node');const first=await seed.result();
  seed.send('video','two',other?'other':'relay');const second=await seed.result();
  expect(second.status,second.reason).toBe('running');
  await stop(seed.child);
  return [first.id,second.id];
}
it.each([false,true])('shared query peak, independent=%s',async other=>{
  const [first,second]=await seedQueries(other);
  const [a,b]=await Promise.all([gateway('query'),gateway('query')]);
  a.send('poll',first);b.send('original',second);
  const results=await Promise.all([a.result(),b.result()]);
  expect(results.map(x=>x.status)).toEqual(['succeeded','succeeded']);
  const starts=[...times(a,'get'),...times(b,'get')].sort();
  const ends=[...times(a,'end'),...times(b,'end')].sort();
  const peak=starts[1]<ends[0]?2:1;
  console.log('independent',other,'GET starts ms',starts.map(n=>n-starts[0]),'ends ms',ends.map(n=>n-starts[0]),'peak',peak);
  expect(starts).toHaveLength(2);expect(peak).toBe(other?2:1);
});

it.each(['fault','holdQuery','duplicate'])('shared query release: %s',async mode=>{
  const [first,second]=await seedQueries();
  const [a,b]=await Promise.all([gateway(mode==='duplicate'?'query':mode),gateway('query')]);
  a.send('poll',first);await a.seen('get');
  b.send(mode==='duplicate'?'poll':'original',mode==='duplicate'?first:second);
  if(mode==='holdQuery')await stop(a.child);
  else await a.result();
  expect((await b.result()).status).toBe('succeeded');
  expect(times(b,'get')).toHaveLength(mode==='duplicate'?0:1);
  expect(times(b,'post')).toHaveLength(0);
  console.log(mode,'peer GET',times(b,'get').length,'generation POST 0');
});
it('shares Retry-After through restart and delays an approved workflow without replay',async()=>{
  const [a,b]=await pair('limited');
  a.send('release');a.send('node');
  expect((await a.result()).status).toBe('retrying');
  const start=times(a,'post')[0];await stop(a.child);
  const peer=await gateway('rate');
  peer.send('release');peer.send('canvas','two');
  expect((await peer.result()).status).toBe('succeeded');
  expect(times(peer,'post')).toHaveLength(1);
  console.log('restart 429 to approved POST ms',times(peer,'post')[0]-start);
  expect(times(peer,'post')[0]-start).toBeGreaterThanOrEqual(1000);
  b.send('release');b.send('node');
  expect((await b.result()).status).toBe('rejected');
  expect(times(b,'post')).toHaveLength(0);
});
it('stopping a workflow during a peer cooldown dispatches no generation',async()=>{
  const [a,b]=await pair('limited');
  a.send('release');a.send('node');await a.result();
  b.send('release');b.send('canvas','two');await b.wait('queued');
  b.send('stop');expect((await b.result()).status).toBe('stopped');
  expect(times(b,'post')).toHaveLength(0);
});

it('reports only shared connection totals bound to the authorized project while a peer polls',async()=>{
  const [first,second]=await seedQueries();
  const [a,b]=await Promise.all([gateway('holdQuery'),gateway('query')]);
  a.send('poll',first);await a.seen('get');
  b.send('perf','hidden');expect((await b.result()).status).toBe('rejected');
  b.send('perf','visible','other');expect((await b.result()).perf?.shared).toEqual([]);
  b.send('original',second);
  await vi.waitFor(async()=>{
    b.send('perf','visible');
    const perf=(await b.result()).perf;
    expect(perf?.shared).toEqual([{connectionId:'relay',querying:1,waiting:1,queryLimit:1,perMinute:0}]);
    expect(JSON.stringify(perf)).not.toContain(first);
    expect(perf?.live.nodes).toEqual([]);
  });
  a.send('accept');await a.result();await b.result();
  b.send('perf','visible');expect((await b.result()).perf?.shared?.[0]).toMatchObject({querying:0,waiting:0});
});

it('holds original video lookup after a peer query receives Retry-After',async()=>{
  const [first,second]=await seedQueries();
  const [a,b]=await Promise.all([gateway('query429'),gateway('query')]);
  a.send('poll',first);await a.result();
  b.send('original',second);
  expect((await b.result()).status).toBe('succeeded');
  const gap=times(b,'get')[0]-times(a,'get')[0];
  console.log('query 429 to original GET ms',gap);
  expect(gap).toBeGreaterThanOrEqual(1000);
  expect(times(b,'post')).toHaveLength(0);
});
