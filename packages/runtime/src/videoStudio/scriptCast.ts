import type {StudioNode,VideoProject} from './model';
import type {StoryboardAnalysis} from './storyboardAnalysis';

export type ScriptCharacter=NonNullable<StoryboardAnalysis['cast']>[number];

export function characterParams(boardId:string,card:ScriptCharacter){
  return {castBoardId:boardId,characterName:card.name,characterRole:card.description,
    characterSource:card.source,characterShots:card.shots,prompt:card.name+'：'+card.visual};
}

export function readCharacter(node:StudioNode):ScriptCharacter|undefined{
  const p=node.params;
  if(node.capabilityId!=='character.design'||typeof p.characterName!=='string'||typeof p.castBoardId!=='string'
    || !Array.isArray(p.characterShots))return;
  return {name:p.characterName,description:String(p.characterRole??''),source:String(p.characterSource??''),
    visual:String(p.prompt??''),shots:p.characterShots.filter((v):v is number=>typeof v==='number')};
}

// Manual global cards retain their original scope. Script cards belong to
// one board and only participate in shots selected during script analysis.
export function shotCardEdges(project:VideoProject,boardId:string,sequence:number){
  const byId=new Map(project.graph.nodes.map(n=>[n.id,n]));
  return project.graph.edges.filter(e=>{
    if(e.targetNodeId!==boardId || !['characterCards','sceneCards'].includes(e.targetPortId))return false;
    const source=byId.get(e.sourceNodeId);
    if(!source || source.params.castBoardId!==boardId)return true;
    return readCharacter(source)?.shots.includes(sequence)??false;
  });
}

export function boardCharacters(project:VideoProject,boardId:string){
  const linked=new Set(project.graph.edges.filter(e=>e.targetNodeId===boardId && e.targetPortId==='characterCards').map(e=>e.sourceNodeId));
  return project.graph.nodes.filter(n=>linked.has(n.id)&&n.params.castBoardId===boardId&&readCharacter(n));
}

export function characterVisual(project:VideoProject,n:StudioNode){
  const output=['succeeded','cached'].includes(n.status) && n.outputAssetIds.map(id=>project.assetIndex[id]).find(asset=>asset?.kind==='text'&&asset.text)?.text;
  return (output||String(n.params.prompt??'')).trim();
}

export const portraitInstruction='单一角色定妆图，全身完整入画，纯色背景，清晰呈现主体比例、服装、材质和标志性细节，不加文字。';

export function portraitPrompt(project:VideoProject,picture:StudioNode){
  if(picture.capabilityId!=='image.generate'||typeof picture.params.portraitOf!=='string')return;
  const card=project.graph.nodes.find(n=>n.id===picture.params.portraitOf);
  const actor=card&&readCharacter(card);
  if(!card||!actor||!project.graph.edges.some(e=>e.sourceNodeId===card.id&&e.sourcePortId==='card'&&
      e.targetNodeId===picture.id&&e.targetPortId==='prompt'))throw Error('定妆图缺少对应角色卡，请检查连线。');
  const instruction=String(picture.params.prompt??'').trim();
  const visual=characterVisual(project,card);
  const look=visual.startsWith(actor.name+'：')?visual.slice(actor.name.length+1):visual;
  return [instruction===portraitInstruction+actor.description?portraitInstruction:instruction,
    actor.name,actor.description,look!==actor.description?look:''].filter(Boolean).join('\n');
}
