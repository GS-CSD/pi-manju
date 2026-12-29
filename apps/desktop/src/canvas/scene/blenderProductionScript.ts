import {modelMaterialPython} from './modelMaterialContract';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { sampleWebSceneCameraPath, sampleWebSceneObjectMotion, webModelingPlanSchema, blenderProductionActionSchema, type WebModelingPlan, representativePreviewFrames } from '@jarvis/runtime/videoStudio/browser';
import { createSceneGeometry } from '../../renderer/videoStudio/modeling/sceneGeometry';

/** Trusted code only. All editable content crosses JSON, never Python source interpolation. */
export function blenderProductionScript(input: WebModelingPlan, requestedAction: 'build' | 'preview' | 'render',sampleFrames=false): string {
  const plan = webModelingPlanSchema.parse(input);
  const action = blenderProductionActionSchema.parse(requestedAction);
  const duration = plan.durationSeconds ?? 4, count = duration * 24;
  const motions = (plan.objectMotions ?? []).map(motion => ({ bodyGroup: motion.bodyGroup,
    poses: Array.from({ length: count }, (_, i) => sampleWebSceneObjectMotion(motion, i / (count - 1) * duration, duration)) }));
  const active = plan.cameras?.find(camera => camera.id === plan.activeCameraId);
  const start = active ?? plan.camera ?? { position: [0, -10, 4] as [number, number, number], target: [0, 0, 0] as [number, number, number], fov: 40 };
  const cameras = Array.from({ length: count }, (_, i) => {
    const view = sampleWebSceneCameraPath(start, active?.motion, i / (count - 1) * duration, duration);
    const subject = active?.motion?.follow && plan.objects[active.motion.follow.objectIndex];
    const motion = subject && motions.find(item => item.bodyGroup === subject.bodyGroup);
    if (subject && motion) {
      const origin = plan.objects.find(item => item.bodyGroup === subject.bodyGroup)!.location;
      let rotation: number[] = [0, 0, 0];
      for (let frame = 0; frame <= i; frame++) rotation = motion.poses[frame].rotation ?? rotation;
      const position = new THREE.Vector3(...subject.location).sub(new THREE.Vector3(...origin))
        .applyEuler(new THREE.Euler(rotation[0], rotation[1], rotation[2], 'XYZ')).add(new THREE.Vector3(...motion.poses[i].location));
      const offset = position.sub(new THREE.Vector3(...subject.location)).toArray();
      view.position = view.position.map((value, axis) => value + offset[axis]) as [number, number, number];
      view.target = view.target.map((value, axis) => value + offset[axis]) as [number, number, number];
    }
    return view;
  });
  const meshes = plan.objects.map(item => {
    if (item.mesh) return { vertices: item.mesh.vertices, triangles: item.mesh.faces };
    const geometry = createSceneGeometry(THREE, item.shape);
    try {
      const positions = geometry.attributes.position;
      return { vertices: Array.from({ length: positions.count }, (_, i) => [positions.getX(i), positions.getY(i), positions.getZ(i)]),
        triangles: Array.from({ length: (geometry.index?.count ?? positions.count) / 3 }, (_, i) => [0, 1, 2].map(axis => geometry.index?.getX(i * 3 + axis) ?? i * 3 + axis)) };
    } finally { geometry.dispose(); }
  });
  const planKey = createHash('sha256').update(JSON.stringify(plan)).digest('hex');
  const lightSamples = (plan.blender?.lights ?? []).map(light => light.motion ? Array.from({ length: count }, (_, frame) => {
    const at = frame / (count - 1), keys = light.motion!.keyframes;
    const right = Math.max(1, keys.findIndex(key => key.at >= at));
    const a = keys[right - 1], b = keys[right];
    const raw = Math.max(0, Math.min(1, (at - a.at) / (b.at - a.at)));
    const u = light.motion!.easing === 'smooth' ? raw * raw * (3 - 2 * raw) : raw;
    return { position: a.position.map((value, axis) => value + (b.position[axis] - value) * u),
      target: a.target.map((value, axis) => value + (b.target[axis] - value) * u), energy: a.energy + (b.energy - a.energy) * u };
  }) : null);
  const payload = JSON.stringify({ plan, action, planKey, motions, cameras, meshes, lightSamples, previewFrames:sampleFrames?representativePreviewFrames(plan):[1] });
  return String.raw`import bpy, bmesh, json, math, sys, os, hashlib
from mathutils import Euler, Vector
DATA = json.loads(${JSON.stringify(payload)})
ACTION = DATA['action']
plan_path, blend_path, output_dir = sys.argv[-3:]
blend_path, output_dir = os.path.abspath(blend_path), os.path.abspath(output_dir)
with open(plan_path, encoding='utf-8') as stream:
    if json.load(stream) != DATA['plan']:
        raise RuntimeError('Plan does not match host-validated production input')
plan = DATA['plan']
settings = plan.get('blender', {'engine':'eevee','quality':'preview','device':'cpu','worldStrength':1,'ground':True,'lights':[{'name':'Key','type':'area','color':'#ffffff','energy':1200,'position':[4,-4,8],'target':[0,0,0],'size':6}]})
def progress(phase, value, message):
    print('JARVIS_PRODUCTION ' + json.dumps({'phase':phase,'progress':value,'message':message}), flush=True)
def production_error(kind, value, traceback):
    progress('failed',0,'Production '+ACTION+' failed: '+str(value))
    sys.__excepthook__(kind,value,traceback)
sys.excepthook = production_error
def linear_rgb(color):
    values = [int(color[i:i+2],16)/255 for i in (1,3,5)]
    return tuple(v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4 for v in values)
${modelMaterialPython}
def material(name, color, roughness, metallic=0, emission=0, surface=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = linear_rgb(color)+(1,)
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metallic
    surface = surface or {}
    for field, socket in [('coatWeight','Coat Weight'),('coatRoughness','Coat Roughness'),('anisotropy','Anisotropic'),('subsurface','Subsurface Weight')]:
        if field in surface: shader.inputs[socket].default_value = surface[field]
    micro = surface.get('microstructure')
    if micro and not surface.get('pbr'):
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        coords = nodes.new('ShaderNodeTexCoord')
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = micro['scale']
        noise.inputs['Detail'].default_value = 2
        links.new(coords.outputs['Object'],noise.inputs['Vector'])
        span = nodes.new('ShaderNodeMath'); span.operation = 'MULTIPLY_ADD'; span.use_clamp = True
        span.inputs[1].default_value = 2*micro['roughnessVariation']
        span.inputs[2].default_value = roughness-micro['roughnessVariation']
        links.new(noise.outputs['Fac'],span.inputs[0]);links.new(span.outputs[0],shader.inputs['Roughness'])
        bump = nodes.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = .35
        bump.inputs['Distance'].default_value = micro['height']
        links.new(noise.outputs['Fac'],bump.inputs['Height']);links.new(bump.outputs['Normal'],shader.inputs['Normal'])
    pbr = surface.get('pbr')
    if pbr:
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        # Only the host-staged, hash-verified three JPEG channels are readable.
        with open(os.path.join(output_dir,'asset-manifest.json'),encoding='utf-8') as stream: records=json.load(stream)
        record=next((r for r in records if r['key']==pbr['key']),None)
        if not record or record['candidate']['license']!='CC0-1.0': raise RuntimeError('Unverified PBR source')
        uvmap=nodes.new('ShaderNodeUVMap')
        for channel,socket in [('color','Base Color'),('roughness','Roughness'),('normal','Normal')]:
            entry=next(f for f in record['files'] if f['channel']==channel)
            file=os.path.join(output_dir,'textures',pbr['key'],channel+'.jpg')
            with open(file,'rb') as stream: raw=stream.read()
            if hashlib.sha256(raw).hexdigest()!=entry['sha256']:raise RuntimeError('PBR bytes changed')
            image_name='CC0_'+pbr['key']+'_'+channel
            image=bpy.data.images.get(image_name)
            if image is None:
                image=bpy.data.images.load(file,check_existing=False);image.name=image_name
                image.colorspace_settings.name='sRGB' if channel=='color' else 'Non-Color';image.pack()
            tex=nodes.new('ShaderNodeTexImage');tex.image=image;tex.projection='FLAT'
            links.new(uvmap.outputs['UV'],tex.inputs['Vector'])
            if channel=='normal':
                # Same generated UVs and tile scale as color/roughness; OpenGL tangent normal.
                normal=nodes.new('ShaderNodeNormalMap');normal.inputs['Strength'].default_value=.45;links.new(tex.outputs['Color'],normal.inputs['Color']);links.new(normal.outputs['Normal'],shader.inputs['Normal'])
            else: links.new(tex.outputs['Color'],shader.inputs[socket])
    if surface.get('modelMaterial'): bind_model_material(mat,shader,surface['modelMaterial'])
    if emission > 0:
        emission_color = shader.inputs.get('Emission Color') or shader.inputs.get('Emission')
        emission_color.default_value = linear_rgb(color)+(1,)
        shader.inputs['Emission Strength'].default_value = emission
    mat.diffuse_color = linear_rgb(color)+(1,)
    return mat
def aim(obj, position, target):
    obj.location = position
    delta = Vector(target)-Vector(position)
    if delta.length < .000001: raise RuntimeError('Degenerate look-at pose')
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = delta.to_track_quat('-Z','Y')
def configure_device(scene):
    if settings['device'] == 'gpu':
        if os.environ.get('JARVIS_BLENDER_GPU_CONFIRMED') != '1':
            raise RuntimeError('GPU requires explicit host confirmation')
        if settings['engine'] == 'cycles':
            prefs = bpy.context.preferences.addons['cycles'].preferences
            found = False
            for backend in ('OPTIX','CUDA','HIP','METAL','ONEAPI'):
                try:
                    prefs.compute_device_type = backend
                    prefs.get_devices()
                    devices = [device for device in prefs.devices if device.type != 'CPU']
                    if devices:
                        for device in prefs.devices: device.use = device.type != 'CPU'
                        found = True
                        break
                except Exception: continue
            if not found: raise RuntimeError('No confirmed Cycles GPU device available')
            scene.cycles.device = 'GPU'
    elif settings['engine'] == 'cycles': scene.cycles.device = 'CPU'
def configure_output(scene, preview):
    width, height = ((640,360) if preview else ((1920,1080) if plan.get('output',{}).get('resolution') == '1080p' else (1280,720)))
    aspect = plan.get('output',{}).get('aspectRatio','16:9')
    if aspect == '9:16': width,height = height,width
    if aspect == '1:1': width = height = min(width,height)
    scene.render.resolution_x,scene.render.resolution_y,scene.render.resolution_percentage = width,height,100
    samples = 16 if preview else 64
    if settings['engine'] == 'cycles': scene.cycles.samples = samples
    elif hasattr(scene,'eevee'):
        if hasattr(scene.eevee,'taa_render_samples'): scene.eevee.taa_render_samples = samples
    # Blender 4.2+ EEVEE uses scene.eevee.taa_render_samples where available.
    scene.render.threads_mode,scene.render.threads = 'FIXED',4
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.film_transparent = False

def contract(scene):
    # Compare persisted geometry/material/light/camera/animation, not only a marker.
    if len(bpy.data.scenes) != 1 or scene.use_nodes or scene.sequence_editor:
        raise RuntimeError('Additional scenes, compositor and sequencer forbidden')
    if bpy.data.libraries or bpy.data.texts or bpy.data.movieclips or bpy.data.sounds:
        raise RuntimeError('External assets or executable text are forbidden')
    expected_images=3*len(set(item['surface']['pbr']['key'] for item in plan['objects'] if item.get('surface',{}).get('pbr')))
    if any(item.get('surface',{}).get('modelMaterial') for item in plan['objects']):
        with open(os.path.join(output_dir,'model-manifest.json'),encoding='utf-8') as stream: models=json.load(stream)
        image_ids=set()
        for item in plan['objects']:
            ref=item.get('surface',{}).get('modelMaterial')
            if not ref: continue
            source=next(r for r in models if r['key']==ref['key'])['materials'][ref['primitive']]
            for field in ['colorImage','normalImage','metallicRoughnessImage']:
                if source.get(field): image_ids.add((ref['key'],source[field]))
        expected_images+=len(image_ids)
    expected_images+=int(bool(settings.get('hdri')))
    if len(bpy.data.images)!=expected_images or any(not image.packed_file or not image.name.startswith('CC0_') for image in bpy.data.images): raise RuntimeError('Unverified images forbidden')
    for collection in (bpy.data.objects,bpy.data.meshes,bpy.data.materials,bpy.data.worlds,bpy.data.scenes,bpy.data.cameras,bpy.data.lights,bpy.data.node_groups):
        for block in collection:
            if block.animation_data and block.animation_data.drivers: raise RuntimeError('Drivers forbidden')
    def keys(obj):
        animation = obj.animation_data
        if not animation or not animation.action: return []
        action = animation.action
        curves = []
        slot = getattr(animation,'action_slot',None)
        if slot is not None and hasattr(action,'layers'):
            for layer in action.layers:
                for strip in layer.strips:
                    if hasattr(strip,'channelbag'):
                        bag = strip.channelbag(slot)
                        if bag: curves.extend(bag.fcurves)
        elif hasattr(action,'fcurves'): curves = list(action.fcurves)
        return [(curve.data_path,curve.array_index,[(list(key.co),key.interpolation) for key in curve.keyframe_points]) for curve in curves]
    scene.frame_set(1)
    objects = []
    for obj in sorted(scene.objects,key=lambda item:item.name):
        if obj.constraints: raise RuntimeError('Constraints forbidden')
        record = {'name':obj.name,'type':obj.type,'hidden':obj.hide_render,'matrix':[list(row) for row in obj.matrix_world], 'keys':keys(obj), 'dataKeys':keys(obj.data) if obj.data else [],'modifiers':[(m.type, m.width, m.segments) for m in obj.modifiers if m.type == 'BEVEL']}
        if len(record['modifiers']) != len(obj.modifiers): raise RuntimeError('Unexpected modifier')
        if obj.type == 'MESH': record.update(vertices=[list(v.co) for v in obj.data.vertices],faces=[list(p.vertices) for p in obj.data.polygons],smooth=[p.use_smooth for p in obj.data.polygons],materials=[m.name for m in obj.data.materials],uvLayers=[{'name':layer.name,'uv':[list(loop.uv) for loop in layer.data]} for layer in obj.data.uv_layers])
        elif obj.type == 'LIGHT': record.update(kind=obj.data.type,color=list(obj.data.color),energy=obj.data.energy,size=obj.data.size if obj.data.type == 'AREA' else obj.data.shadow_soft_size if obj.data.type == 'POINT' else obj.data.angle)
        elif obj.type == 'CAMERA': record.update(lens=obj.data.lens,sensor=obj.data.sensor_fit)
        else: raise RuntimeError('Unexpected object type')
        objects.append(record)
    def node_contract(tree):
        return {'properties':[(node.name, getattr(node,'operation',None),getattr(node,'use_clamp',None)) for node in tree.nodes], 'nodes':[(node.bl_idname,[(socket.name,list(socket.default_value) if hasattr(socket.default_value,'__len__') and not isinstance(socket.default_value,str) else socket.default_value) for socket in node.inputs if hasattr(socket,'default_value')]) for node in tree.nodes], 'links':[(link.from_node.name,link.from_socket.name,link.to_node.name,link.to_socket.name) for link in tree.links]}
    materials = []
    for mat in bpy.data.materials:
        shader = mat.node_tree.nodes.get('Principled BSDF')
        allowed = {'ShaderNodeOutputMaterial','ShaderNodeBsdfPrincipled','ShaderNodeTexCoord','ShaderNodeTexNoise','ShaderNodeMath','ShaderNodeBump','ShaderNodeTexImage','ShaderNodeVectorMath','ShaderNodeNormalMap','ShaderNodeUVMap','ShaderNodeSeparateColor'}
        if not shader or any(n.bl_idname not in allowed for n in mat.node_tree.nodes): raise RuntimeError('Unexpected material nodes')
        materials.append({'name':mat.name,**({'modelFactors':[(n.name,n.inputs[1].default_value) for n in mat.node_tree.nodes if n.name in ['MM_RoughFactor','MM_MetalFactor']]} if any(n.name=='MM_UV' for n in mat.node_tree.nodes) else {}),'pbrImages':[(n.image.name,n.image.colorspace_settings.name,len(n.image.packed_file.data),hashlib.sha256(n.image.packed_file.data).hexdigest()) for n in mat.node_tree.nodes if n.bl_idname=='ShaderNodeTexImage'], 'color':list(shader.inputs['Base Color'].default_value),'roughness':shader.inputs['Roughness'].default_value,'metallic':shader.inputs['Metallic'].default_value,'nodes':node_contract(mat.node_tree)})
    if len(scene.world.node_tree.nodes) != (3 if settings.get('hdri') else 2): raise RuntimeError('Unexpected world nodes')
    world = scene.world.node_tree.nodes.get('Background')
    result = {'objects':objects,'materials':materials,'camera':scene.camera.name,'frames':[scene.frame_start,scene.frame_end,scene.render.fps], 'engine':scene.render.engine,'world':[list(world.inputs['Color'].default_value),world.inputs['Strength'].default_value],'worldNodes':node_contract(scene.world.node_tree)}
    if settings.get('hdri'):
        node=scene.world.node_tree.nodes.get('CC0 Environment')
        if not node or node.bl_idname!='ShaderNodeTexEnvironment' or node.projection!='EQUIRECTANGULAR': raise RuntimeError('Unexpected HDRI node')
        image=node.image
        result['worldImage']=[image.name,image.colorspace_settings.name,len(image.packed_file.data),hashlib.sha256(image.packed_file.data).hexdigest(),list(image.size)]
    def rounded(value):
        if isinstance(value,float): return round(value,5)
        if isinstance(value,(tuple,list)): return [rounded(v) for v in value]
        if isinstance(value,dict): return {k:rounded(v) for k,v in value.items()}
        return value
    return rounded(result)

progress('validate',.02,'Validated trusted production input')
if ACTION == 'build':
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.use_nodes = False
    scene.sequence_editor_clear()
    if settings['engine'] == 'cycles': scene.render.engine = 'CYCLES'
    else:
        try: scene.render.engine = 'BLENDER_EEVEE_NEXT'
        except TypeError: scene.render.engine = 'BLENDER_EEVEE'
    configure_device(scene)
    configure_output(scene,settings['quality'] == 'preview')
    scene.render.fps = 24
    scene.frame_start,scene.frame_end = 1,len(DATA['cameras'])
    world = bpy.data.worlds.new('JarvisWorld')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes.get('Background').inputs['Color'].default_value = linear_rgb(plan.get('background','#20232b'))+(1,)
    world.node_tree.nodes.get('Background').inputs['Strength'].default_value = settings['worldStrength']
    if settings.get('hdri'):
        with open(os.path.join(output_dir,'hdri-manifest.json'),encoding='utf-8') as stream: hdri=json.load(stream)
        if hdri['key']!=settings['hdri']['key'] or hdri['license']!='CC0-1.0': raise RuntimeError('Unverified HDRI')
        file=os.path.join(output_dir,'world.hdr')
        with open(file,'rb') as stream: raw=stream.read()
        if hashlib.sha256(raw).hexdigest()!=hdri['sha256']: raise RuntimeError('HDRI bytes changed')
        image=bpy.data.images.load(file,check_existing=False);image.name='CC0_HDRI_'+hashlib.sha256(hdri['key'].encode('utf-8')).hexdigest()[:32]
        image.colorspace_settings.name='Linear Rec.709';image.pack()
        environment=world.node_tree.nodes.new('ShaderNodeTexEnvironment');environment.name='CC0 Environment';environment.image=image;environment.projection='EQUIRECTANGULAR'
        world.node_tree.links.new(environment.outputs['Color'],world.node_tree.nodes.get('Background').inputs['Color'])
    object_items = []
    for index,item in enumerate(plan['objects']):
        geometry = DATA['meshes'][index]
        mesh = bpy.data.meshes.new('JarvisMesh%02d'%index)
        mesh.from_pydata(geometry['vertices'],[],geometry['triangles'])
        # Three duplicates vertices at UV/normal seams. Weld coincident vertices
        # without changing the surface so bevels operate on real shared edges.
        if 'mesh' not in item:
            bm = bmesh.new()
            bm.from_mesh(mesh)
            bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=.000001)
            bm.to_mesh(mesh)
            bm.free()
        mesh.update()
        obj = bpy.data.objects.new('Object%02d_'%index+item['name'],mesh)
        scene.collection.objects.link(obj)
        obj['planIndex'] = index
        obj.location,obj.scale = item['location'],item['scale']
        obj.rotation_mode = 'ZYX'
        obj.rotation_euler = item['rotation']
        obj.hide_render = item.get('hidden',False)
        if item.get('mesh',{}).get('uv'):
            layer=mesh.uv_layers.new(name='ModelUV')
            for poly in mesh.polygons:
                for loop_index in poly.loop_indices: layer.data[loop_index].uv=item['mesh']['uv'][mesh.loops[loop_index].vertex_index]
        if item.get('surface',{}).get('pbr'):
            # Host-trusted generated UVs, never run material files or imported blend code.
            bpy.context.view_layer.objects.active=obj;obj.select_set(True)
            bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.uv.cube_project(cube_size=item['surface']['pbr']['tileMeters']);bpy.ops.object.mode_set(mode='OBJECT');obj.select_set(False)
        surface = item.get('surface',{})
        mesh.materials.append(material('Material%02d'%index,item['color'],item['roughness'],surface.get('metallic',0),surface.get('emission',0),surface))
        for polygon in mesh.polygons: polygon.use_smooth = surface.get('smooth',False)
        if surface.get('bevel',0) > 0:
            bevel = obj.modifiers.new('ProductionBevel','BEVEL')
            bevel.width,bevel.segments = surface['bevel'],3
            bevel.limit_method = 'ANGLE'
        object_items.append((obj,item))
        progress('geometry',.05+.35*(index+1)/max(1,len(plan['objects'])),'Built object %d'%(index+1))
    # Keep hidden members and use the unfiltered first member as group origin.
    for motion in DATA['motions']:
        origin = Vector(next(item['location'] for item in plan['objects'] if item.get('bodyGroup') == motion['bodyGroup']))
        for obj,item in object_items:
            if item.get('bodyGroup') != motion['bodyGroup']: continue
            offset = Vector(item['location'])-origin
            local_rotation = Euler(item['rotation'],'ZYX').to_quaternion()
            rotation = Euler((0,0,0),'ZYX').to_quaternion()
            obj.rotation_mode = 'QUATERNION'
            for frame,pose in enumerate(motion['poses'],1):
                if 'rotation' in pose: rotation = Euler(pose['rotation'],'ZYX').to_quaternion()
                obj.location = Vector(pose['location'])+rotation @ offset
                obj.rotation_quaternion = rotation @ local_rotation
                obj.keyframe_insert(data_path='location',frame=frame)
                obj.keyframe_insert(data_path='rotation_quaternion',frame=frame)
    if settings['ground']:
        bpy.ops.mesh.primitive_plane_add(size=40,location=(0,0,plan.get('physics',{}).get('groundZ',-2)))
        bpy.context.object.name = 'JarvisGround'
        bpy.context.object.data.materials.append(material('GroundMaterial','#59636f',.8))
    for index,item in enumerate(settings['lights']):
        data = bpy.data.lights.new('Light%02d_'%index+item['name'],item['type'].upper())
        data.energy,data.color = item['energy'],linear_rgb(item['color'])
        if item['type'] == 'area': data.size = item['size']
        elif item['type'] == 'point': data.shadow_soft_size = item['size']
        else: data.angle = math.radians(item['size'])
        light = bpy.data.objects.new(data.name,data)
        scene.collection.objects.link(light)
        if item['type'] == 'point': light.location = item['position']
        else: aim(light,item['position'],item['target'])
        # Bake light transform and photometric energy at every output frame.
        samples = DATA['lightSamples'][index] if index < len(DATA['lightSamples']) else None
        if samples:
            for frame,pose in enumerate(samples,1):
                if item['type'] == 'point': light.location = pose['position']
                else: aim(light,pose['position'],pose['target'])
                data.energy = pose['energy']
                light.keyframe_insert(data_path='location',frame=frame)
                if item['type'] != 'point': light.keyframe_insert(data_path='rotation_quaternion',frame=frame)
                data.keyframe_insert(data_path='energy',frame=frame)
    data = bpy.data.cameras.new('JarvisCamera')
    camera = bpy.data.objects.new('JarvisCamera',data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    # Three uses vertical FOV. Explicit VERTICAL keeps portrait and square views correct.
    data.sensor_fit = 'VERTICAL'
    for frame,view in enumerate(DATA['cameras'],1):
        aim(camera,view['position'],view['target'])
        data.angle_y = math.radians(view.get('fov',40))
        camera.keyframe_insert(data_path='location',frame=frame)
        camera.keyframe_insert(data_path='rotation_quaternion',frame=frame)
        data.keyframe_insert(data_path='lens',frame=frame)
    scene['jarvis_production_plan'] = DATA['planKey']
    snapshot = contract(scene)
    scene['jarvis_production_contract'] = json.dumps(snapshot,sort_keys=True)
    progress('save',.85,'Saving trusted Blender project')
    bpy.ops.wm.save_as_mainfile(filepath=blend_path,check_existing=False)
    manifest = {'version':1,'planKey':DATA['planKey'],'objects':snapshot['objects'],'materials':snapshot['materials'],'lights':[o for o in snapshot['objects'] if o['type']=='LIGHT'],'cameraSamples':DATA['cameras'],'lightSamples':DATA['lightSamples'],'cameras':plan.get('cameras',[]),'origins':{m['bodyGroup']:next(o['location'] for o in plan['objects'] if o.get('bodyGroup')==m['bodyGroup']) for m in DATA['motions']},'settings':settings,'contract':snapshot}
    with open(os.path.join(output_dir,'manifest.json'),'w',encoding='utf-8') as stream: json.dump(manifest,stream,ensure_ascii=False)
else:
    scene = bpy.context.scene
    if os.path.abspath(bpy.data.filepath) != blend_path or scene.get('jarvis_production_plan') != DATA['planKey']:
        raise RuntimeError('Render requires the host-built saved project in a fresh Blender process')
    with open(os.path.join(output_dir,'manifest.json'),encoding='utf-8') as stream: manifest = json.load(stream)
    snapshot = contract(scene)
    if manifest.get('planKey') != DATA['planKey'] or snapshot != manifest.get('contract') or json.dumps(snapshot,sort_keys=True) != scene.get('jarvis_production_contract'):
        raise RuntimeError('Saved scene contract mismatch')
    configure_device(scene)
    configure_output(scene,ACTION == 'preview' or settings['quality'] == 'preview')
    progress('render',.1,'Rendering verified saved project')
    if ACTION == 'preview':
        scene.render.image_settings.file_format = 'PNG'
        for index,frame in enumerate(DATA['previewFrames']):
            scene.frame_set(frame)
            scene.render.filepath = os.path.join(output_dir,'preview.png' if index == 0 else 'preview-%04d.png'%frame)
            progress('render',.1+.8*index/len(DATA['previewFrames']),'Preview frame %d'%frame)
            bpy.ops.render.render(write_still=True)
    else:
        image = scene.render.image_settings
        if hasattr(image,'media_type'): image.media_type = 'VIDEO'
        image.file_format = 'FFMPEG'
        scene.render.ffmpeg.format,scene.render.ffmpeg.codec = 'MPEG4','H264'
        scene.render.filepath = os.path.join(output_dir,'scene.mp4')
        def frame_done(current,*args):
            progress('render',.1+.85*(current.frame_current-current.frame_start+1)/(current.frame_end-current.frame_start+1),'Rendered frame %d'%current.frame_current)
        bpy.app.handlers.render_write.append(frame_done)
        bpy.ops.render.render(animation=True)
progress('complete',1,'Production '+ACTION+' complete')
`;
}
