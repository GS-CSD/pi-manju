import {z} from 'zod';
import {preferenceStore} from './preferenceStore';

const id=z.string().regex(/^(?:configured|subscription|copilot|connection:[A-Za-z0-9][A-Za-z0-9._-]{0,159})$/);
const name=z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f]+$/);
const order=z.array(id).max(4096).refine(ids=>ids.length===new Set(ids).size);
const config=z.object({
  version:z.literal(1),revision:z.number().int().positive().safe(),order,aliases:z.record(id,name)
}).strict();
const change=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('initialize'),order}).strict(),
  z.object({kind:z.literal('move'),items:order,from:id,to:id,after:z.boolean()}).strict(),
  z.object({kind:z.literal('rename'),id,name:name.nullable()}).strict()
]);
export type ProviderLayout=z.infer<typeof config>;
export type ProviderLayoutChange=z.infer<typeof change>;

/** Presentation only. The order used for credential lookup and provider fingerprints is never changed. */
export function createProviderLayoutStore(directory:string){
  const initial:ProviderLayout={version:1,revision:0,order:[],aliases:{}};
  return preferenceStore(directory,'provider-layout.json',initial,config,change,(current,patch)=>{
    const next={...current,revision:current.revision+1};
    if(patch.kind==='initialize'){
      if(current.order.length || !patch.order.length)return current;
      next.order=patch.order;
    }else if(patch.kind==='rename'){
      next.aliases={...current.aliases};
      if(patch.name===null)delete next.aliases[patch.id];
      else next.aliases[patch.id]=patch.name;
    }else{
      if(patch.from===patch.to||!patch.items.includes(patch.from)||!patch.items.includes(patch.to))throw Error('Invalid move');
      // Rebase a single move against the latest ordering, retaining temporarily absent providers.
      next.order=[...new Set([...current.order,...patch.items])].filter(item=>item!==patch.from);
      next.order.splice(next.order.indexOf(patch.to)+Number(patch.after),0,patch.from);
    }
    return next;
  });
}
