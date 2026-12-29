import {supportsNodeCapability,type VideoProject,type StudioNode,type DiscoveredModel} from '@jarvis/runtime/videoStudio/browser';

export function relevantModels(p:VideoProject,node:StudioNode,models:DiscoveredModel[],connections:Set<string>){
  const counts=new Map<string,number>();
  for(const n of p.graph.nodes){
    const b=n.providerBinding;
    if(n.capabilityId!==node.capabilityId||!b||n.status!=='succeeded'||!n.outputAssetIds.some(id=>p.assetIndex[id]))continue;
    const key=JSON.stringify([b.connectionId,b.modelId,b.operationId]);
    counts.set(key,(counts.get(key)??0)+1);
  }
  return models.filter(m=>connections.has(m.connectionId)).flatMap(m=>m.capabilities.flatMap(c=>{
    if(!c.verified||c.status==='rejected'||!c.operationId||!supportsNodeCapability(node.capabilityId,c.id))return [];
    const binding={connectionId:m.connectionId,modelId:m.remoteId,operationId:c.operationId};
    const key=JSON.stringify([binding.connectionId,binding.modelId,binding.operationId]);
    return [{key,binding,name:m.displayName,count:counts.get(key)??0}];
  })).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name));
}

// Integer millionths avoid binary rounding of small per-image quotes.
export function quotedCost(rate:string,quantity:string){
  if(!/^\d{1,6}(\.\d{1,6})?$/.test(rate)||!/^\d{1,5}$/.test(quantity))return;
  const [whole,fraction='']=rate.split('.');
  const units=Number(whole)*1e6+Number(fraction.padEnd(6,'0'));
  const total=units*Number(quantity);
  if(total<=0||!Number.isSafeInteger(total))return;
  return Math.floor(total/1e6)+'.'+String(total%1e6).padStart(6,'0').replace(/0{1,4}$/,'');
}
