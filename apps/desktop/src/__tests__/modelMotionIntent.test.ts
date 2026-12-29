import{expect,it}from'vitest';
import{modelMotionIntent}from'../canvas/scene/modelMotionIntent';
import{modelAssetScene}from'../canvas/scene/modelAssetScene';
it.each([
 ['展示一个花瓶，放在地面，不要悬浮也不要旋转',false,false],
 ['展示木桶，不要漂浮或旋转',false,false],
 ['展示雕像，悬浮并旋转',true,true],
 ['展示花瓶，悬浮但不要旋转',true,false],
 ['展示椅子，不要悬浮，但旋转',false,true],
 ['展示花瓶，不要悬浮，缓慢旋转',false,true],
 ['展示花瓶，不要旋转，保持悬浮',true,false],
 ['展示花瓶，不要悬浮并保持旋转',false,true],
 ['展示花瓶，不要保持悬浮',false,false],
 ['展示花瓶，先悬浮，改为放在地面',false,false],
 ['show a vase on the ground, do not float or rotate',false,false],
 ['show a vase floating but not rotating',true,false],
 ['show a chair, no rotation; floating',true,false],
 ['show a vase, not floating but rotate',false,true],
 ['show a vase, not floating and keep rotating',false,true],
 ['show a vase, do not keep floating',false,false],
 ['展示一个花瓶',false,false],
]as const)('finite lexical action scope: %s',(request,floating,rotate)=>expect(modelMotionIntent(request)).toEqual({floating,rotate}));
it.each(['不要不旋转','并非不悬浮','not not rotating','不要落地','停止旋转','不要停止悬浮'])('rejects ambiguous/unsupported scope before staging: %s',request=>expect(()=>modelMotionIntent(request)).toThrow('MODEL_MOTION_INTENT_AMBIGUOUS'));
it.each([
 ['展示一个花瓶，请勿悬浮或旋转',false,false],
 ['展示一个花瓶，避免悬浮和旋转',false,false],
 ['展示木桶，切勿漂浮以及旋转',false,false],
 ['展示雕像，勿浮空也勿转台',false,false],
 ['展示花瓶，避免悬浮但允许旋转',false,true],
 ['展示花瓶，悬浮但避免旋转',true,false],
 ['avoid floating and rotating',false,false],
 ['do not float or rotate, but keep floating',true,false],
 ['悬浮，改为放在地面',false,false],
 ['接地，但改成悬浮并旋转',true,true],
]as const)('prohibitions and explicit correction: %s',(request,floating,rotate)=>expect(modelMotionIntent(request)).toEqual({floating,rotate}));
it.each(['同时接地并悬浮','悬浮和接地','保持悬浮，同时在地面','on the ground and floating','接地，悬浮','先接地再悬浮','请勿不悬浮','避免不旋转','悬浮或接地','旋转且不旋转','改为同时接地并悬浮','悬浮，但同时接地和悬浮'])('asks for clarification rather than overwriting conflicting or unclear controls: %s',request=>expect(()=>modelMotionIntent(request)).toThrow('MODEL_MOTION_INTENT_AMBIGUOUS'));
it.each([
 '如果灯亮，才悬浮并旋转','如果灯亮才悬浮并旋转','假如灯亮。悬浮和旋转','只有灯亮时；才悬浮',
 '先悬浮，然后禁止旋转','先悬浮然后禁止旋转','先不要悬浮，再旋转','悬浮。随后避免旋转',
 'if the light is on, float and rotate','when the light turns on; do not rotate','first float, then do not rotate',
 '先调整灯光，然后保持悬浮','悬浮，等灯亮后再旋转','若灯亮，避免悬浮和旋转',
])('rejects cross-clause conditions and sequencing before skipping a clause or consuming negation: %s',request=>expect(()=>modelMotionIntent(request)).toThrow('MODEL_MOTION_INTENT_AMBIGUOUS'));
it('grounding and floating are generic measured mesh staging choices, not subject templates',()=>{
 const asset={record:{name:'Fixture'},decoded:{bounds:{min:[0,0,2],max:[1,1,3]},primitives:[{name:'mesh',vertices:[[0,0,2],[1,0,2],[0,1,3]],faces:[[0,1,2]],material:{color:[1,1,1,1],metallic:0,roughness:.5}}]}}as any;
 const ground=modelAssetScene('放在地面，不要悬浮也不要旋转',asset),floating=modelAssetScene('悬浮并旋转',asset);
 expect(ground.blender?.ground).toBe(true);expect(Math.min(...ground.objects[0].mesh!.vertices.map(v=>v[2]))).toBe(0);expect(ground.objectMotions??[]).toHaveLength(0);
 expect(floating.blender?.ground).toBe(false);expect(Math.min(...floating.objects[0].mesh!.vertices.map(v=>v[2]))).toBe(.5);expect(floating.objectMotions).toHaveLength(1);
});
