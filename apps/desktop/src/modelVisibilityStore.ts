import {preferenceStore} from './preferenceStore';
import {z} from 'zod';

// These are the same JSON tuples used by the Studio selectors. Validate both
// parts, including canonical encoding, before accepting an old browser preference.
const part=z.string().min(1).max(512).regex(/^[^\u0000-\u001f\u007f]+$/u);
const pair=z.tuple([part,part]);
const key=z.string().max(2200).refine(value=>{
  try {
    const parsed=pair.safeParse(JSON.parse(value));
    return parsed.success && JSON.stringify(parsed.data)===value;
  } catch {return false;}
});
const keys=z.array(key).max(20000);
const config=z.object({version:z.literal(1),revision:z.number().int().positive().safe(),hidden:keys}).strict();
const change=z.object({ids:keys.min(1),visible:z.boolean(),initializeOnly:z.literal(true).optional()}).strict();
export type ModelVisibilitySnapshot=z.infer<typeof config>;
export type ModelVisibilityChange=z.infer<typeof change>;

export function createModelVisibilityStore(directory:string){
  const initial:ModelVisibilitySnapshot={version:1,revision:0,hidden:[]};
  return preferenceStore(directory,'model-visibility.json',initial,config,change,(current,patch)=>{
    if(patch.initializeOnly && current.revision!==0)return current;
    const hidden=new Set(current.hidden);
    for(const id of patch.ids)if(patch.visible)hidden.delete(id);else hidden.add(id);
    return {version:current.version,revision:current.revision+1,hidden:[...hidden].sort()};
  });
}
