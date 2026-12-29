import {timedPromptText} from './timedPrompt';
import {formatShotTable,parseShotTable} from './shotTable';
import { createVideoStudioCapabilityRegistry } from './capabilityRegistry';
import type { JsonObject, JsonValue, StudioNode, VideoProject } from './model';

// Edge identity validation shares this resolver with graph validation; defer registry creation until use.
let registry:ReturnType<typeof createVideoStudioCapabilityRegistry>|undefined;
const TEXT_NODES = new Set(['storyboard.text','brief.input','script.write','storyboard.plan','character.design','scene.design']);
const UNAVAILABLE = new Set(['blocked','stale','failed','cancelled','running','queued','retrying','paused']);

export function assetValue(project: VideoProject, id: string): JsonObject {
  const asset = project.assetIndex[id];
  if (!asset) throw new Error(`Missing Agent output asset: ${id}.`);
  return { id: asset.id, kind: asset.kind, uri: asset.uri,
    ...(asset.kind === 'image' && asset.provenance.source === 'generated' && asset.provenance.providerConnectionId ? { providerGenerated: true } : {}),
    ...(asset.kind === 'text' && asset.text ? { text: asset.text } : {}),
    ...(asset.mimeType ? { mimeType: asset.mimeType } : {}), ...(asset.checksum ? { checksum: asset.checksum } : {}) };
}

export function outputsFor(project: VideoProject, node: StudioNode): Record<string, JsonValue[]> {
  const outputs: Record<string, JsonValue[]> = {};
  if (UNAVAILABLE.has(node.status)) return outputs;
  if(node.capabilityId==='storyboard.shot'){
    const edge=project.graph.edges.find(e=>e.targetNodeId===node.id&&e.targetPortId==='text'&&e.sourcePortId==='text');
    const text=project.graph.nodes.find(n=>n.id===edge?.sourceNodeId);
    if(text?.capabilityId==='storyboard.text' && text.params.boardId===node.params.boardId && text.params.sequence===node.params.sequence){
      const p=node.params;
      const picture=project.graph.edges.find(e=>e.targetNodeId===node.id&&e.targetPortId==='image'&&e.sourcePortId==='image');
      const image=project.graph.nodes.find(n=>n.id===picture?.sourceNodeId);
      const still=image&&['succeeded','cached'].includes(image.status)&&image.outputAssetIds.length===1?project.assetIndex[image.outputAssetIds[0]]:undefined;
      outputs.shot=[{kind:'text',sequence:Number(p.sequence),...(still?.kind==='image'&&{image:assetValue(project,still.id)}),text:formatShotTable({shared:'',rows:[{duration:Number(p.duration),description:String(text.params.prompt??''),
        motion:String(p.motion??''),action:String(p.action??''),framing:String(p.framing??''),analysis:String(p.analysis??''),source:String(p.source??'')}]})}];
    }
    return outputs;
  }
  const linked = linkedStoryboardText(project,node);
  if (linked) return { storyboard: [{kind:'text',text:linked}] };
  const capability = (registry??=createVideoStudioCapabilityRegistry()).get(node.capabilityId, node.capabilityVersion);
  for (const port of capability?.outputPorts ?? []) {
    const assets = ['succeeded','cached'].includes(node.status)
      ? node.outputAssetIds.filter(id => port.assetKinds.includes(project.assetIndex[id]?.kind)).map(id => assetValue(project, id)) : [];
    if (assets.length) outputs[port.id] = assets;
    else if (!node.providerBinding && TEXT_NODES.has(node.capabilityId) && port.assetKinds.includes('text') && typeof node.params.prompt === 'string' && node.params.prompt.trim()) {
      outputs[port.id] = [{ kind: 'text', text: node.params.prompt }];
    }
  }
  return outputs;
}

/** Resolve a single ready text without pulling media or unrelated upstream prompts. */
export function inputText(project:VideoProject, node:StudioNode, port:string) {
  const edge = project.graph.edges.find(e => e.targetNodeId === node.id && e.targetPortId === port);
  const source = edge && project.graph.nodes.find(n => n.id === edge.sourceNodeId);
  const binding = node.inputs[port]?.[0];
  const values = source && edge ? outputsFor(project,source)[edge.sourcePortId]
    : binding?.kind === 'asset' ? [assetValue(project,binding.assetId)] : binding ? [binding.value] : [];
  const value = values?.[0];
  if (values?.length === 1 && typeof value === 'string' && value.trim()) return value.trim();
  if (values?.length !== 1 || !value || typeof value !== 'object' || Array.isArray(value) || value.kind !== 'text' || typeof value.text !== 'string' || !value.text.trim()) {
    throw Error('分段需要唯一且已就绪的上游文本，请先完成文本节点。');
  }
  return value.text.trim();
}

/** Only an empty, unbound board can follow a ready, structured text source.
 * A script or a user request must never be mistaken for a finished table. */
export function linkedStoryboardText(project:VideoProject, board:StudioNode):string | undefined {
  if (board.capabilityId!=='storyboard.plan' || board.providerBinding || board.status!=='draft' ||
      board.outputAssetIds.length || String(board.params.prompt ?? '').trim()) return;
  const inputs=project.graph.edges.filter(edge=>edge.targetNodeId===board.id && ['brief','script'].includes(edge.targetPortId));
  if (inputs.length!==1 || board.inputs.brief?.length || board.inputs.script?.length) return;
  const upstream=project.graph.nodes.find(node=>node.id===inputs[0].sourceNodeId);
  if (!upstream || !['brief.input','script.write'].includes(upstream.capabilityId)) return;
  try {
    const text=inputText(project,board,inputs[0].targetPortId);
    if (parseShotTable(text)?.rows.length) return text;
    return timedPromptText(text);
  } catch { /* Keep the editor available for malformed or pending input. */ }
}
