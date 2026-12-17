export const automationStatus:Record<string,string>={running:'进行中',completed:'视频已生成',needs_attention:'需要处理',cancelled:'已停止'};
export const automationPhase:Record<string,string>={creating:'从空白创作',rendering:'执行与渲染',repairing:'修正源码',reviewing:'查看实际画面',exporting:'导出完整视频',finished:'任务结束'};
export const automationEvent:Record<string,string>={
 FULL_SCENE_AUTOMATION_PUBLISHED:'成片已回填画布',
 FULL_SCENE_AUTOMATION_PROGRAM_RESERVED:'已预留完整场景首稿创作',FULL_SCENE_AUTOMATION_PROGRAM_CREATED:'完整 Blender Python 首稿已保存为新版本',
 FULL_SCENE_AUTOMATION_TOOL_RESERVED:'正在调用任务工具',FULL_SCENE_AUTOMATION_REPAIR_RESERVED:'已预留本次修复',FULL_SCENE_AUTOMATION_REPAIR_APPLIED:'修复已保存为新版本',
 FULL_SCENE_AUTOMATION_EXECUTION_RESERVED:'已提交隔离执行',FULL_SCENE_AUTOMATION_CAPTURE:'实际三帧已交给模型',FULL_SCENE_AUTOMATION_KEYFRAMES_ACCEPTED:'模型完成关键帧抽样复核',
 FULL_SCENE_AUTOMATION_MOVIE_RESERVED:'已提交全帧视频导出',FULL_SCENE_AUTOMATION_COMPLETED:'真实视频已通过技术检查',FULL_SCENE_AUTOMATION_TOOL_REJECTED:'工具请求未通过校验，已反馈给当前会话'
};
export const automationError:Record<string,string>={
 FULL_SCENE_AUTOMATION_PROGRAM_REQUIRED:'尚未保存完整场景源码，不能执行或导出。',FULL_SCENE_AUTOMATION_PROGRAM_ALREADY_CREATED:'首稿已创建，请沿当前版本修订，未覆盖现有计划。',
 FULL_SCENE_AUTOMATION_CREATION_NOT_AUTHORIZED:'本次任务未授权从空白创作，请继续修订已有源码。',FULL_SCENE_AUTOMATION_BLANK_REQUIRED:'节点已有建模计划，不能按空白任务启动；现有内容已保留。',
 FULL_SCENE_AUTOMATION_PUBLISH_INTERRUPTED:'视频回填前任务已中止，请核对已保存的成片。',
 FULL_SCENE_AUTOMATION_GOAL_REQUIRED:'请先填写有效的场景创作目标（最多20000字），未启动模型。',
 FULL_SCENE_AUTOMATION_EVIDENCE_CHANGED:'交付证据已改变或无法核实，未继续标记完成。',
 FULL_SCENE_AUTOMATION_OUTPUT_CHANGED:'输出规格已改变，未按变更后的规格执行或交付。',FULL_SCENE_AUTOMATION_OUTPUT_UNSUPPORTED:'当前输出规格暂不支持，未自动更改规格。',
 FULL_SCENE_AUTOMATION_ENGINE_UNSUPPORTED:'当前引擎或账号暂不支持持续图像工具回路；未切换引擎。',
 FULL_SCENE_AUTOMATION_MODEL_UNAVAILABLE:'所选模型不可用，任务已停止，未更换模型。',FULL_SCENE_AUTOMATION_MODEL_TIMEOUT:'模型等待超时，未自动重试。',
 FULL_SCENE_AUTOMATION_TIMEOUT:'已到总时长上限，任务已停止。',FULL_SCENE_AUTOMATION_MODEL_BUDGET:'已到模型请求上限，未再发起下一次请求。',FULL_SCENE_AUTOMATION_TOOL_BUDGET:'已到工具调用上限，保留当前版本。',FULL_SCENE_AUTOMATION_REPAIR_BUDGET:'已到修复次数上限，保留当前版本。',
 FULL_SCENE_AUTOMATION_STALE:'项目或源码已被其他操作改变，已暂停以保留你的修改。',FULL_SCENE_AUTOMATION_INCOMPLETE:'模型会话已结束，但尚未交付经过技术验证的视频。',
 FULL_SCENE_AUTOMATION_REPEATED_ERROR:'同一源码上的错误重复出现，已停止无进展重试。',FULL_SCENE_AUTOMATION_INTERRUPTED:'服务曾中断，未自动重放可能计费的调用。',
 FULL_SCENE_AUTOMATION_EXECUTION_STOPPED:'执行条件无法满足，请查看原渲染记录；未降低画质或放宽隔离。',FULL_SCENE_AUTOMATION_RENDER_SETTINGS_CHANGED:'修正改变了已确认的渲染条件，已暂停，未据此交付。',
 FULL_SCENE_AUTOMATION_MOVIE_FAILED:'完整视频导出失败，工程与关键帧已保留。',FULL_SCENE_AUTOMATION_CANCELLED:'已停止，未应用迟到结果。'
};
