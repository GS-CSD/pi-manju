export const reviewRoles=['摄影指导','美术指导','剪辑师','导演'] as const;
export type Expert=0|1|2;
export type Assignment=
  | {role:0;rows:Array<{id:string;ready:boolean;imageCount:number;ratio?:string;expected?:string;blank:boolean}>}
  | {role:1;rows:Array<{id:string;prompt:string;locks:{text:string;valid:boolean}[]}>;notes:string[]}
  | {role:2;rows:Array<{id:string;edges:number;clips:number;outputs:number;missing:number}>};
export type Answer={role:Expert;rows:{id:string;text:string;blocked:boolean;missing?:string[]}[]};

// These checks are pure so serial and parallel reviews use the same rules.
export function inspectRole(task:Assignment):Answer{
  if(task.role===0)return {role:0,rows:task.rows.map(r=>({
    id:r.id,blocked:!r.ready,text:!r.ready?'无法解析输入，请核对上游产物或参考素材。':
      '图像输入 '+r.imageCount+' 张'+(r.ratio&&r.expected&&r.ratio!==r.expected?'，画幅与项目 '+r.expected+' 不同':'')+
      (r.blank?'，缺少画面描述':'')
  }))};
  if(task.role===1)return {role:1,rows:task.rows.map(r=>{
    const blocked=r.locks.some(l=>!r.prompt.includes(l.text)||!l.valid);
    const missing=task.notes.filter(note=>!r.prompt.includes(note));
    return {id:r.id,blocked,missing,text:(blocked?'视觉锁定内容缺失':'视觉锁定 '+r.locks.length+' 项')+
      '，描述未逐字包含 '+missing.length+' 条约定。'};
  })};
  return {role:2,rows:task.rows.map(r=>({
    id:r.id,blocked:r.missing>0,text:'直接下游 '+r.edges+' 个连接，已入剪 '+r.clips+' 个片段。'+
      (r.missing?'有 '+r.missing+' 项输出缺少素材记录。':r.outputs&&!r.clips?'已有产物尚未入剪。':'')
  }))};
}
