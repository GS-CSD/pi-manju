import { access, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { webModelingPlanSchema, type WebModelingPlan } from "@jarvis/runtime/videoStudio/browser";
import { buildSceneRenderEvidence, SCENE_RENDER_MAX_BYTES } from './canvas/scene/renderEvidence';

export type BlenderCapability = { available: boolean; executable?: string; version?: string; message: string; formats: string[] };
export type BlenderSceneRenderInput = { projectId: string; nodeId: string; plan: WebModelingPlan };
export type BlenderSceneRenderResult = { id: string; projectId: string; nodeId: string; engine: "blender"; uri: string; filePath: string; durationSeconds: number; mimeType: "video/mp4"; createdAt: string };

async function candidateExecutables(): Promise<string[]> {
  const configured = process.env.JARVIS_BLENDER_EXECUTABLE?.trim();
  const paths = configured ? [configured] : [];
  if(process.platform === "darwin"){
    for(const root of ["/Applications",path.join(os.homedir(),"Applications")]){
      paths.push(path.join(root,"Blender.app/Contents/MacOS/Blender"));
      const entries=await readdir(root,{withFileTypes:true}).catch(()=>[]);
      for(const entry of entries.filter(e=>/^Blender[ .-].*\.app$/i.test(e.name)).sort((a,b)=>b.name.localeCompare(a.name,undefined,{numeric:true}))){
        paths.push(path.join(root,entry.name,"Contents/MacOS/Blender"));
      }
    }
  } else if(process.platform === "win32"){
    const root=path.join(process.env.ProgramFiles || "C:\\Program Files","Blender Foundation");
    const entries=await readdir(root,{withFileTypes:true}).catch(()=>[]);
    for(const entry of entries.filter(e=>e.isDirectory() && /^Blender(?: [0-9].*)?$/i.test(e.name)).sort((a,b)=>b.name.localeCompare(a.name,undefined,{numeric:true}))){
      paths.push(path.join(root,entry.name,"blender.exe"));
    }
  }
  paths.push(process.platform==="win32"?"blender.exe":"blender");
  return [...new Set(paths)];
}

function runVersion(executable: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ["--version"], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let output = "";
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error("timeout")); }, 4_000);
    child.stdout.on("data", chunk => { output += String(chunk); });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", code => { clearTimeout(timer); if (code === 0 && /^Blender\s+\d/i.test(output.trim())) resolve(output.trim().split(/\r?\n/, 1)[0]); else reject(new Error("unavailable")); });
  });
}

const configureVideoOutput = `settings = bpy.context.scene.render.image_settings
if hasattr(settings, 'media_type'):
    settings.media_type = 'VIDEO'
settings.file_format = 'FFMPEG'
bpy.context.scene.render.ffmpeg.format = 'MPEG4'
bpy.context.scene.render.ffmpeg.codec = 'H264'`;

function supportsVideoOutput(executable: string): Promise<boolean> {
  return new Promise(resolve => {
    const script = `import bpy\n${configureVideoOutput}\nprint('JARVIS_VIDEO_OUTPUT_OK')`;
    const child = spawn(executable, ["--background", "--factory-startup", "--disable-autoexec", "--python-exit-code", "1", "--python-expr", script], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let output = "";
    child.stdout.on("data", chunk => { output = (output + String(chunk)).slice(-4096); });
    const timer = setTimeout(() => { child.kill("SIGTERM"); resolve(false); }, 8_000);
    child.once("error", () => { clearTimeout(timer); resolve(false); });
    child.once("close", code => { clearTimeout(timer); resolve(code === 0 && output.includes('JARVIS_VIDEO_OUTPUT_OK')); });
  });
}

export async function detectBlender(): Promise<BlenderCapability> {
  for (const executable of await candidateExecutables()) {
    try {
      if (path.isAbsolute(executable)) await access(executable, constants.X_OK);
      const version = await runVersion(executable);
      const video = await supportsVideoOutput(executable);
      return { available: true, executable, version, formats: video ? ["mp4", "png"] : ["png"], message: video ? `已检测到 ${version}` : `已检测到 ${version}，但当前 Blender 不支持 MP4 输出，将使用 Three.js 渲染视频。` };
    } catch { /* Try the next configured or platform executable. */ }
  }
  return { available: false, formats: [], message: "未检测到 Blender，将使用 Three.js 浏览器渲染。" };
}

function pythonScript(): string {
  return String.raw`import bpy, json, math, sys
from mathutils import Vector

plan_path, output_path = sys.argv[-2], sys.argv[-1]
with open(plan_path, 'r', encoding='utf-8') as stream:
    plan = json.load(stream)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
try:
    scene.render.engine = 'BLENDER_EEVEE_NEXT'
except Exception:
    scene.render.engine = 'BLENDER_EEVEE'
${configureVideoOutput}
scene.render.fps = int(plan.get('fps', 24))
duration = int(plan.get('durationSeconds', 4))
scene.frame_start, scene.frame_end = 1, max(1, int(duration * scene.render.fps))
output = plan.get('output') or {}
resolution = output.get('resolution', '720p')
width, height = (1920, 1080) if resolution == '1080p' else (1280, 720)
aspect = output.get('aspectRatio', '16:9')
if aspect == '9:16': width, height = height, width
if aspect == '1:1': width = height = min(width, height)
scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = width, height, 100
scene.render.filepath = output_path

def linear_rgb(hex_value):
    values = [int(hex_value[i:i+2], 16) / 255 for i in (0, 2, 4)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in values)

background = plan.get('background', '#20232b').lstrip('#')
if scene.world is None:
    scene.world = bpy.data.worlds.new('JarvisWorld')
if len(background) == 6:
    scene.world.use_nodes = True
    scene.world.node_tree.nodes.get('Background').inputs['Color'].default_value = linear_rgb(background) + (1,)

def material(color, roughness):
    value = color.lstrip('#')
    rgba = linear_rgb(value) + (1,)
    mat = bpy.data.materials.new('JarvisMaterial')
    mat.diffuse_color = rgba
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = rgba
    shader.inputs['Roughness'].default_value = float(roughness)
    return mat

objects = []
object_items = []
for item in plan.get('objects', []):
    if item.get('hidden'): continue
    shape, location, scale = item.get('shape', 'cube'), item.get('location', [0, 0, 0]), item.get('scale', [1, 1, 1])
    if shape == 'sphere' or shape == 'apple': bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, location=location)
    elif shape == 'cylinder': bpy.ops.mesh.primitive_cylinder_add(vertices=32, location=location)
    elif shape == 'cone': bpy.ops.mesh.primitive_cone_add(vertices=32, location=location)
    elif shape == 'torus': bpy.ops.mesh.primitive_torus_add(major_segments=32, minor_segments=12, location=location)
    else: bpy.ops.mesh.primitive_cube_add(location=location)
    obj = bpy.context.object
    obj.name = str(item.get('name', 'Object'))
    obj.scale = scale
    obj.rotation_euler = item.get('rotation', [0, 0, 0])
    obj.data.materials.append(material(item.get('color', '#cc3333'), item.get('roughness', .4)))
    objects.append(obj)
    if shape == 'apple':
        obj.scale.z *= .88
    object_items.append((obj, item))

# Keep object motion consistent with the browser preview. Motion is authored as
# normalized keyframes and Blender interpolates the transform between them.
for motion in plan.get('objectMotions', []):
    group = [(obj, item) for obj, item in object_items if item.get('bodyGroup') == motion.get('bodyGroup')]
    if not group: continue
    origin = Vector(group[0][0].location)
    for obj, item in group:
        offset = Vector(obj.location) - origin
        for point in motion.get('keyframes', []):
            frame = 1 + round(float(point.get('at', 0)) * (scene.frame_end - 1))
            obj.location = Vector(point.get('location', list(obj.location))) + offset
            rotation = point.get('rotation')
            if rotation is not None: obj.rotation_euler = rotation
            obj.keyframe_insert(data_path='location', frame=frame)
            if rotation is not None: obj.keyframe_insert(data_path='rotation_euler', frame=frame)

floor_z = float((plan.get('physics') or {}).get('groundZ', -2))
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, floor_z))
floor = bpy.context.object
floor.name = 'JarvisGround'
floor.data.materials.append(material('#59636f', .8))

bpy.ops.object.light_add(type='AREA', location=(4, -4, 8))
bpy.context.object.data.energy = 1200
bpy.context.object.data.shape = 'DISK'
bpy.context.object.data.size = 6

camera_plan = plan.get('camera') or {'position': [0, -10, 4], 'target': [0, 0, 0], 'fov': 40}
bpy.ops.object.camera_add(location=camera_plan['position'])
camera = bpy.context.object
scene.camera = camera
camera.data.lens = 50
camera.data.angle = math.radians(float(camera_plan.get('fov', 40)))
def point_camera(position, target):
    camera.location = position
    camera.rotation_euler = (Vector(target) - camera.location).to_track_quat('-Z', 'Y').to_euler()
point_camera(camera_plan['position'], camera_plan['target'])

motion = None
active_id = plan.get('activeCameraId')
for candidate in plan.get('cameras', []):
    if candidate.get('id') == active_id: motion = candidate.get('motion'); camera_plan = candidate; break
if motion:
    points = [{'at': 0, 'camera': camera_plan}] + list(motion.get('waypoints', [])) + [{'at': 1, 'camera': motion['end']}]
    for point in points:
        frame = 1 + round(float(point['at']) * (scene.frame_end - 1))
        point_camera(point['camera']['position'], point['camera']['target'])
        camera.keyframe_insert(data_path='location', frame=frame)
        camera.keyframe_insert(data_path='rotation_euler', frame=frame)
    follow = motion.get('follow')
    if follow and 0 <= int(follow.get('objectIndex', -1)) < len(objects):
        tracking = camera.constraints.new(type='TRACK_TO')
        tracking.target = objects[int(follow.get('objectIndex'))]
        tracking.track_axis = 'TRACK_NEGATIVE_Z'
        tracking.up_axis = 'UP_Y'

scene.render.film_transparent = False
scene.render.image_settings.color_mode = 'RGB'
bpy.ops.render.render(animation=True)
`;
}

export function createBlenderSceneRenderService(outputDirectory: string) {
  let capability: Promise<BlenderCapability> | undefined;
  let detecting = false;
  const getCapability = (refresh = false): Promise<BlenderCapability> => {
    if (!capability || (refresh && !detecting)) {
      detecting = true;
      capability = detectBlender().finally(()=>{detecting=false;});
    }
    return capability;
  };
  return {
    capabilities: getCapability,
    async render(input: BlenderSceneRenderInput): Promise<BlenderSceneRenderResult> {
      // Validate before probing processes or constructing filesystem paths.
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(input.projectId) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(input.nodeId)) throw Error('无效的 Blender 项目或节点 ID。');
      const plan = webModelingPlanSchema.parse(input.plan);
      const available = await getCapability();
      if (!available.available || !available.executable) throw Error("Blender 不可用，请安装 Blender 或改用 Three.js。 ");
      if (!available.formats.includes('mp4')) throw Error('当前 Blender 不支持 MP4 输出，请改用 Three.js。');
      const id = `modeling_${randomUUID()}`;
      const directory = path.join(outputDirectory, input.projectId, id);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const planPath = path.join(directory, "plan.json");
      const scriptPath = path.join(directory, "render.py");
      const outputPath = path.join(directory, "scene.mp4");
      await writeFile(planPath, JSON.stringify(plan), { mode: 0o600 });
      await writeFile(scriptPath, pythonScript(), { mode: 0o700 });
      await new Promise<void>((resolve, reject) => {
        const child = spawn(available.executable!, ["--background", "--factory-startup", "--disable-autoexec", "--python-exit-code", "1", "--python", scriptPath, "--", planPath, outputPath], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
        let error = "";
        const timer = setTimeout(() => { child.kill("SIGTERM"); reject(Error("Blender 渲染超时，请检查场景复杂度。")); }, 10 * 60_000);
        child.stderr.on("data", chunk => { error += String(chunk).slice(-2_000); });
        child.once("error", reason => { clearTimeout(timer); reject(reason); });
        child.once("close", code => { clearTimeout(timer); if (code === 0) resolve(); else reject(Error(`Blender 渲染失败${error ? `：${error.trim()}` : "。"}`)); });
      });
      const file = await stat(outputPath);
      if (!file.isFile() || file.size < 128 || file.size > SCENE_RENDER_MAX_BYTES) throw Error("Blender 未生成有效 MP4，或文件超过 64 MB。 ");
      const createdAt = new Date().toISOString();
      const evidence = buildSceneRenderEvidence({ renderId: id, projectId: input.projectId, nodeId: input.nodeId, plan, createdAt }, await readFile(outputPath));
      await writeFile(path.join(directory, 'render-evidence.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 });
      return { id, projectId: input.projectId, nodeId: input.nodeId, engine: "blender", uri: pathToFileURL(outputPath).href, filePath: outputPath, durationSeconds: evidence.output.durationSeconds, mimeType: "video/mp4", createdAt };
    }
  };
}

export const blenderSceneRenderScriptForTest = pythonScript;
