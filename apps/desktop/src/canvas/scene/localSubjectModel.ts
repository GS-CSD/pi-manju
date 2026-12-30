import {produceCreativeBranches, creativeGeometrySchema, type CreativeGeometry} from '../execution/creativeBranchPool';
import type {WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import type {ModelSubject} from './modelSubjects';
import {seatTubeOnSurface} from './localSurfaceAttachment';

type V = [number,number,number];
type Part = WebModelingPlan['objects'][number];
/** Original editable surface construction. This is an explicit procedural tool,
 * not an asset, a scanned human, generative inference, or a skinning system. */
export async function buildLocalSubject(kind: ModelSubject, prefix: string, signal: AbortSignal): Promise<Part[]> {
  const specs: {geometry:CreativeGeometry; group:string; color:string; roughness:number}[] = [];
  function add(group:string, color:string, geometry:Record<string,unknown>, roughness=.5) {
    specs.push({group,color,roughness,geometry:creativeGeometrySchema.parse({objectName:'part-'+specs.length,...geometry})});
  }
  function loft(group:string,color:string,sections:number[][],roughness=.5) {
    add(group,color,{kind:'loft',points:sections.map(s=>[s[0],s[1],s[2]]),radii:sections.map(s=>[s[3],s[4]]),segments:24,smoothSteps:2},roughness);
  }
  function ellipsoid(group:string,color:string,c:V,r:V,roughness=.5) {
    loft(group,color,Array.from({length:9},(_,i)=>{const a=-Math.PI/2+i/8*Math.PI,s=Math.max(.005,Math.cos(a));return[c[0],c[1],c[2]+r[2]*Math.sin(a),Math.max(.005,r[0]*s),Math.max(.005,r[1]*s)];}),roughness);
  }
  function tube(group:string,color:string,points:V[],radii:[number,number][],roughness=.5) {
    add(group,color,{kind:'tube',points,radii,segments:16,smoothSteps:2},roughness);
  }
  const skin='#be896e',hair='#292322',cloth='#47657a',pants='#3c414c',shoe='#292c32';
  if(kind==='person') {
    // Adult proportions, neutral standing pose, front -Y, sole Z=0.
    loft('jacket',cloth,[[0,0,.89,.18,.105],[0,0,.99,.16,.11],[0,0,1.15,.17,.125],[0,0,1.33,.23,.12],[0,0,1.41,.19,.09],[0,0,1.44,.075,.075]],.72);
    loft('waist',pants,[[0,0,.79,.17,.11],[0,0,.92,.18,.11],[0,0,.96,.16,.105]],.8);
    loft('neck',skin,[[0,0,1.39,.07,.065],[0,0,1.48,.065,.06],[0,-.01,1.52,.085,.07]]);
    loft('face',skin,[[0,-.005,1.49,.045,.047],[0,-.013,1.515,.077,.071],[0,-.005,1.56,.106,.097],[0,0,1.63,.126,.113],[0,.006,1.70,.123,.109],[0,.012,1.76,.094,.085],[0,.012,1.785,.045,.04]],.54);
    // Cap follows the skull; a separate swept fringe gives a visible hairline.
    loft('hair',hair,[[0,.058,1.595,.115,.072],[0,.05,1.67,.13,.085],[0,.027,1.74,.13,.108],[0,.015,1.79,.10,.084],[0,.012,1.819,.035,.03]],.68);
    tube('hair',hair,[[-.11,-.08,1.74],[-.055,-.105,1.765],[.025,-.106,1.76],[.106,-.09,1.72]],[[.025,.025],[.029,.022],[.025,.02],[.012,.016]],.68);
    for(const side of [-1,1]) {
      ellipsoid('ears',skin,[side*.125,.005,1.635],[.023,.026,.047]);
      ellipsoid('eye-whites','#e6d9c7',[side*.047,-.107,1.663],[.027,.017,.013],.25);
      ellipsoid('irises','#343934',[side*.047,-.123,1.663],[.011,.007,.011],.23);
      ellipsoid('pupils','#121919',[side*.047,-.129,1.663],[.005,.005,.007],.18);
      tube('brows',hair,[[side*.021,-.108,1.691],[side*.05,-.114,1.695],[side*.076,-.102,1.688]],[[.005,.006],[.005,.006],[.005,.005]]);
      tube('sleeves',cloth,[[side*.19,0,1.35],[side*.255,0,1.30],[side*.275,-.007,1.12],[side*.28,-.02,1.03]],[[.083,.085],[.085,.085],[.064,.065],[.057,.057]],.72);
      tube('forearms',skin,[[side*.28,-.02,1.04],[side*.292,-.038,.94],[side*.30,-.05,.86]],[[.052,.05],[.045,.04],[.03,.029]]);
      ellipsoid('hands',skin,[side*.303,-.048,.815],[.038,.027,.057]);
      for(let i=0;i<4;i++) {
        const x=side*(.278+i*.017),z=.783-Math.abs(1.5-i)*.006;
        tube('hands',skin,[[x,-.055,z+.018],[x,-.062,z-.019],[x,-.064,z-.042]],[[.009,.01],[.008,.009],[.006,.007]]);
      }
      tube('hands',skin,[[side*.277,-.05,.831],[side*.257,-.071,.805],[side*.26,-.076,.78]],[[.012,.013],[.01,.012],[.007,.009]]);
      loft('trousers',pants,[[side*.10,0,.13,.062,.065],[side*.10,0,.39,.073,.079],[side*.105,0,.53,.076,.081],[side*.098,0,.72,.085,.10],[side*.091,0,.87,.09,.105]],.82);
      ellipsoid('shoes',shoe,[side*.102,-.06,.075],[.081,.173,.075],.45);
    }
    loft('nose',skin,[[0,-.125,1.604,.022,.018],[0,-.14,1.62,.019,.022],[0,-.127,1.649,.011,.015],[0,-.108,1.675,.008,.009]]);
    tube('lips','#935c50',[[-.029,-.109,1.567],[0,-.122,1.569],[.029,-.109,1.567]],[[.005,.005],[.006,.006],[.005,.005]]);
    tube('seams','#293f50',[[0,-.112,.94],[0,-.13,1.16],[0,-.124,1.34],[0,-.08,1.42]],[[.005,.005],[.005,.005],[.005,.005],[.005,.005]]);
    for(const side of [-1,1])tube('seams','#698596',[[side*.025,-.08,1.43],[side*.085,-.122,1.39],[side*.04,-.132,1.33]],[[.01,.008],[.012,.008],[.008,.006]]);
  } else if(kind==='bowl'||kind==='vase') {
    const profile=kind==='bowl'?[[.07,0,0],[.12,0,.025],[.2,0,.09],[.24,0,.20],[.23,0,.21],[.19,0,.11],[.11,0,.04],[.005,0,.035]]:[[.07,0,0],[.12,0,.02],[.18,0,.17],[.15,0,.30],[.07,0,.40],[.075,0,.46],[.065,0,.46],[.06,0,.40],[.14,0,.30],[.17,0,.17],[.11,0,.035],[.005,0,.035]];
    add('ceramic','#b8c7bd',{kind:'lathe',points:profile,segments:48},.24);
  } else if(kind==='lamp') {
    add('base','#535661',{kind:'lathe',segments:40,points:[[.14,0,0],[.16,0,.03],[.13,0,.05],[.03,0,.06],[.025,0,.43],[.07,0,.44]]},.35);
    add('shade','#e8d9bc',{kind:'lathe',segments:48,points:[[.22,0,.36],[.23,0,.38],[.13,0,.67],[.12,0,.67],[.21,0,.38]]},.72);
  } else throw Error('NODE_AGENT_TASK_LOCAL_MODEL_UNSUPPORTED');
  const meshes: {name:string;mesh:NonNullable<Part['mesh']>}[]=[];
  const result=await produceCreativeBranches([{role:prefix,geometry:specs.map(s=>s.geometry)}],{
    signal,onEvent:async()=>{},onResult:async(_job,items)=>{for(const item of items)meshes.push({name:item.objectName,mesh:item.mesh as NonNullable<Part['mesh']>});}
  });
  signal.throwIfAborted();
  if(result.failedRoles.length||meshes.length!==specs.length)throw Error('NODE_AGENT_TASK_LOCAL_MODEL_FAILED');
  const groups=new Map<string,Part>();
  for(const [i,s]of specs.entries()) {
    let part=groups.get(s.group);
    if(!part){part={name:prefix+'-'+s.group,shape:'sphere',bodyGroup:prefix,bodyType:'fixed',location:[0,0,0],rotation:[0,0,0],scale:[1,1,1],color:s.color,roughness:s.roughness,prompt:`local-subject:${kind}; original procedural surface; not a downloaded asset`,surface:{metallic:0,bevel:0,smooth:true,...(s.color===skin?{subsurface:.08}:{})},mesh:{vertices:[],faces:[]}};groups.set(s.group,part);}
    const mesh=meshes[i].mesh,offset=part.mesh!.vertices.length;
    part.mesh!.vertices.push(...mesh.vertices);part.mesh!.faces.push(...mesh.faces.map(face=>face.map(v=>v+offset)));
  }
  if(kind==='person'){
    const face=groups.get('face')!,lips=groups.get('lips')!;
    lips.mesh=seatTubeOnSurface(face.mesh!,lips.mesh!,16);
  }
  return [...groups.values()];
}
