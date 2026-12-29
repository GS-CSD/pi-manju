import type {Viewport} from '@xyflow/react';
import type {LayoutPosition,NodeSize} from './autoLayout';

export type Alignment='row'|'column';
type MeasuredNode=LayoutPosition & {measured?:NodeSize};
export function alignSelection(nodes:MeasuredNode[],axis:Alignment):LayoutPosition[]{
  if(nodes.length<2)return [];
  const main=axis==='row'?'x':'y',cross=main==='x'?'y':'x';
  const size=(node:MeasuredNode)=>main==='x'?(node.measured?.width||320):(node.measured?.height||290);
  const sorted=[...nodes].sort((a,b)=>a.position[main]-b.position[main]);
  const last=sorted.at(-1)!;
  let cursor=sorted[0].position[main];
  const anchor=Math.min(...sorted.map(node=>node.position[cross]));
  const span=last.position[main]+size(last)-cursor;
  const gap=Math.max(36,(span-sorted.reduce((total,node)=>total+size(node),0))/(sorted.length-1));
  return sorted.map(node=>{
    const position={...node.position,[main]:Math.round(cursor),[cross]:anchor};
    cursor+=size(node)+gap;
    return {id:node.id,position};
  });
}

export function parseBookmarks(raw:string|null):Viewport[]{
  try{
    const values:unknown=JSON.parse(raw||'[]');
    if(!Array.isArray(values))return [];
    return values.slice(0,6).flatMap(v=>{
      if(!v||![v.x,v.y,v.zoom].every(Number.isFinite)||v.zoom<0.05||v.zoom>2.2||Math.max(Math.abs(v.x),Math.abs(v.y))>1e7)return [];
      return [{x:v.x,y:v.y,zoom:v.zoom}];
    });
  }catch{return [];}
}
