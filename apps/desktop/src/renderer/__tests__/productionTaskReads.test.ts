import {expect,it,vi} from 'vitest';
import {readProductionTask} from '../videoStudio/modeling/productionTaskReads';
import type {VideoStudioBridge} from '../../videoStudioBridge';
it('shares only same host/project/node/task reads and removes rejected entries',async()=>{
 let release!:(v:any)=>void;
 const get=vi.fn(()=>new Promise<any>(r=>release=r)),a={getBlenderProduction:get} as unknown as VideoStudioBridge;
 const one=readProductionTask(a,'p','n','id'),two=readProductionTask(a,'p','n','id');expect(get).toHaveBeenCalledTimes(1);
 release(undefined);await Promise.all([one,two]);
 get.mockRejectedValueOnce(Error('network') as never);await expect(readProductionTask(a,'p','n','id')).rejects.toThrow('network');
 const other=readProductionTask(a,'p','n','id');expect(get).toHaveBeenCalledTimes(3);release(undefined);await other;
 const b={getBlenderProduction:vi.fn(async()=>undefined)} as unknown as VideoStudioBridge;
 const pending=readProductionTask(a,'p','n','id');const resolveFirst=release;
 const node=readProductionTask(a,'p','other','id');const resolveNode=release;
 const project=readProductionTask(a,'other','n','id');const resolveProject=release;
 await readProductionTask(b,'p','n','id');expect(get).toHaveBeenCalledTimes(6);expect(b.getBlenderProduction).toHaveBeenCalledTimes(1);
 resolveFirst(undefined);resolveNode(undefined);resolveProject(undefined);await Promise.all([pending,node,project]);
});
