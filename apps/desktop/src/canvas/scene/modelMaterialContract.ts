import {createHash} from 'node:crypto';
import type { DecodedModelPrimitive } from './modelGltf';
import type { ModelAssetRecord } from './modelAssetService';
type RecordWithMaterials = ModelAssetRecord & { materials: DecodedModelPrimitive['material'][] };
export function verifyModelMaterial(mat: any, ref: { key: string; primitive: number }, records: RecordWithMaterials[], fail: () => never) {
  const record = records.find(r => r.key === ref.key), source = record?.materials[ref.primitive];
  if (!record || record.license !== 'CC0-1.0' || !source || !mat?.nodes) fail();
  const graph = mat.nodes, types = ['ShaderNodeBsdfPrincipled', 'ShaderNodeOutputMaterial', 'ShaderNodeUVMap'];
  const links = [['Principled BSDF', 'BSDF', 'Material Output', 'Surface']];
  const images: any[] = [];
  for (const [field, name] of [['colorImage', 'MM_Color'], ['normalImage', 'MM_Normal'], ['metallicRoughnessImage', 'MM_ORM']] as const) {
    const filename = source![field]; if (!filename) continue;
    const file = record!.files.find(f => f.filename === filename); if (!file) fail();
    types.push('ShaderNodeTexImage');
    images.push([`CC0_MODEL_${createHash('sha256').update(ref.key+'/'+filename).digest('hex').slice(0,32)}`,field === 'colorImage' ? 'sRGB' : 'Non-Color', file!.bytes, file!.sha256]);
    links.push(['MM_UV', 'UV', name, 'Vector']);
    if (field === 'colorImage') links.push([name, 'Color', 'Principled BSDF', 'Base Color']);
    else if (field === 'normalImage') {
      types.push('ShaderNodeNormalMap'); links.push([name, 'Color', 'MM_NormalMap', 'Color'], ['MM_NormalMap', 'Normal', 'Principled BSDF', 'Normal']);
      const normal = graph.nodes.find((n: any) => n[0] === 'ShaderNodeNormalMap');
      if (Math.abs((normal?.[1]?.find((s: any) => s[0] === 'Strength')?.[1] ?? Infinity) - source!.normalScale) > .00001) fail();
    } else {
      types.push('ShaderNodeSeparateColor');
      links.push([name, 'Color', 'MM_Channels', 'Color']);
      for(const [channel,socket,factor,nodeName]of [['Green','Roughness',source!.roughness,'MM_RoughFactor'],['Blue','Metallic',source!.metallic,'MM_MetalFactor']]as const){
        if(factor===1)links.push(['MM_Channels',channel,'Principled BSDF',socket]);
        else{types.push('ShaderNodeMath');links.push(['MM_Channels',channel,nodeName,'Value'],[nodeName,'Value','Principled BSDF',socket]);
          const found=graph.properties?.find((p:any)=>p[0]===nodeName);
          if(!found||found[1]!=='MULTIPLY')fail();
          const value=mat.modelFactors?.find((p:any)=>p[0]===nodeName)?.[1];if(value!==factor)fail();
        }
      }
    }
  }
  if (JSON.stringify(mat.pbrImages) !== JSON.stringify(images) || JSON.stringify(graph.links) !== JSON.stringify(links)
    || JSON.stringify(graph.nodes.map((n: any) => n[0]).sort()) !== JSON.stringify(types.sort())) fail();
}
export const modelMaterialPython = String.raw`
def bind_model_material(mat, shader, ref):
    with open(os.path.join(output_dir,'model-manifest.json'),encoding='utf-8') as stream: records=json.load(stream)
    record=next((r for r in records if r['key']==ref['key']),None)
    if not record or record['license']!='CC0-1.0': raise RuntimeError('Unverified model source')
    source=record['materials'][ref['primitive']]
    nodes,links=mat.node_tree.nodes,mat.node_tree.links
    uv=nodes.new('ShaderNodeUVMap');uv.name='MM_UV'
    for field,name in [('colorImage','MM_Color'),('normalImage','MM_Normal'),('metallicRoughnessImage','MM_ORM')]:
        filename=source.get(field)
        if not filename: continue
        entry=next(f for f in record['files'] if f['filename']==filename)
        local=entry.get('productionFilename')
        if local is not None:
            if not isinstance(local,str) or not local.startswith('m/') or not local[2:-4].isdigit() or not local.endswith('.jpg'): raise RuntimeError('Invalid model texture path')
            absolute=os.path.join(output_dir,*local.split('/'))
        else:
            absolute=os.path.join(output_dir,'models',ref['key'],filename)
        # Host-generated short paths stay inside the checked job. Blender's
        # image loader resolves plain relative paths against a different base.
        file=absolute
        with open(file,'rb') as stream: raw=stream.read()
        if hashlib.sha256(raw).hexdigest()!=entry['sha256']: raise RuntimeError('Model texture changed')
        image_name='CC0_MODEL_'+hashlib.sha256((ref['key']+'/'+filename).encode('utf-8')).hexdigest()[:32]
        image=bpy.data.images.get(image_name)
        if image is None:
            image=bpy.data.images.load(file,check_existing=False);image.name=image_name
            image.colorspace_settings.name='sRGB' if field=='colorImage' else 'Non-Color';image.pack()
            if local is not None: image.filepath='//'+local
        tex=nodes.new('ShaderNodeTexImage');tex.name=name;tex.image=image
        links.new(uv.outputs['UV'],tex.inputs['Vector'])
        if field=='colorImage': links.new(tex.outputs['Color'],shader.inputs['Base Color'])
        elif field=='normalImage':
            normal=nodes.new('ShaderNodeNormalMap');normal.name='MM_NormalMap';normal.inputs['Strength'].default_value=source['normalScale']
            links.new(tex.outputs['Color'],normal.inputs['Color']);links.new(normal.outputs['Normal'],shader.inputs['Normal'])
        else:
            channels=nodes.new('ShaderNodeSeparateColor');channels.name='MM_Channels';channels.mode='RGB'
            links.new(tex.outputs['Color'],channels.inputs['Color'])
            for channel,socket,factor,node_name in [('Green','Roughness',source['roughness'],'MM_RoughFactor'),('Blue','Metallic',source['metallic'],'MM_MetalFactor')]:
                if factor==1: links.new(channels.outputs[channel],shader.inputs[socket])
                else:
                    multiply=nodes.new('ShaderNodeMath');multiply.name=node_name;multiply.operation='MULTIPLY';multiply.inputs[1].default_value=factor
                    links.new(channels.outputs[channel],multiply.inputs[0]);links.new(multiply.outputs[0],shader.inputs[socket])
`;
