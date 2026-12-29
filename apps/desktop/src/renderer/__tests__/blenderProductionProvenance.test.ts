import {expect,it} from 'vitest';
import {blenderProductionProvenance} from '../videoStudio/modeling/blenderProductionProvenance';
import {createRainNightExample} from '../videoStudio/modeling/rainNightExample';
it('keeps the complete authored mesh plan only once while retaining immutable host provenance',()=>{
 const plan=createRainNightExample();
 const params=blenderProductionProvenance({id:'blender_task',nodeId:'stage',planKey:'a'.repeat(64)},'source_revision');
 expect(params).toEqual({sourceSceneNodeId:'stage',sourceRevision:'source_revision',renderEngine:'blender-production',productionTaskId:'blender_task',productionPlanKey:'a'.repeat(64)});
 expect(JSON.stringify(params).length).toBeLessThan(400);
 const existing={graph:{nodes:[{params:{modelingPlan:plan}}]}};
 expect(new TextEncoder().encode(JSON.stringify({...existing,assetIndex:{video:{provenance:{params}}}})).length).toBeLessThan(2*1024*1024);
 expect(params).not.toHaveProperty('modelingPlan');
});
