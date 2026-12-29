import{expect,it,vi}from'vitest';
import{webModelingPlanSchema}from'@jarvis/runtime/videoStudio/browser';
import{runCreativeVisualReview}from'../canvas/execution/creativeVisualReview';
const plan=webModelingPlanSchema.parse({version:1,objects:[]});
it.each(['none','ownerTaskId','projectId','nodeId','id','frame','cameraKey','pngDigest','planKey','width','height'])('revalidates full production identity after a local simulated visual reply: %s',async field=>{
 const proof={ownerTaskId:'creative-owner',projectId:'p',nodeId:'n',id:'sample',frame:49,cameraKey:'a'.repeat(64),pngDigest:'b'.repeat(64),planKey:'c'.repeat(64),width:640,height:360};
 const production={readPreviewImage:vi.fn(async()=>({proof:structuredClone(proof),dataUrl:'data:image/png;base64,aGVsbG8='})),verifyPreview:vi.fn(async()=>({...proof,...(field==='none'?{}:{[field]:typeof proof[field as keyof typeof proof]==='number'?999:'changed'})}))};
 const task={id:'creative-owner',projectId:'p',nodeId:'n',createdAt:new Date().toISOString(),currentRevision:'r',dossier:{request:'fixture only',sample:{id:'sample',status:'succeeded',frames:[{frame:49,pngDigest:proof.pngDigest,cameraKey:proof.cameraKey}]}}};
 const persist=vi.fn(async()=>{}),session=vi.fn(async(spec:any)=>{await spec.execute('studio_creative_visual_emit',{data:JSON.stringify({summary:'Simulated response, not a visual judgement',issues:[]})});});
 const ctx={task,input:{engine:'pi',model:{provider:'local-fixture',id:'no-model'},approvedVisualReview:true},controller:new AbortController(),current:vi.fn(async()=>{}),persist,roleSession:session};
 const call=runCreativeVisualReview(ctx as never,production as never,plan);
 if(field==='none'){await call;expect((task.dossier as any).visualReview).toBeDefined();expect(persist).toHaveBeenCalledTimes(1);}
 else{await expect(call).rejects.toThrow('NODE_AGENT_TASK_PREVIEW_EVIDENCE_CHANGED');expect((task.dossier as any).visualReview).toBeUndefined();expect(persist).not.toHaveBeenCalled();}
 expect(session).toHaveBeenCalledTimes(1);expect(production.verifyPreview).toHaveBeenCalledTimes(1);
 console.log('ISOLATED VISUAL IDENTITY',field,'opinion',Boolean((task.dossier as any).visualReview));
});
