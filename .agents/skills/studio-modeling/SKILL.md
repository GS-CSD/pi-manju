---
name: studio-modeling
description: Design editable 3D scenes, materials, camera motion and render handoff in JARVIS Studio. Use for model.generate, 3D modeling, unshaded or unfinished-looking results, material refinement, scene preview or requests for rendered output.
---

# 建模设计与复核

根据用户当前需求规划通用 3D 场景。主体、动作、空间和镜头由需求决定，设计细节由本 Skill 的参考文档维护。

## 工作流

1. 用户选择 JavaScript / Three.js，或要求直接生成网页三维代码时，读取 `references/three-scene-program.md` 并提交 v3 代码场景。以下完整 Blender 空白任务流程仅适用于 Blender。宿主提供已授权的 `studio_scene_*` 任务工具时，直接读取 `references/automatic-scene-task.md` 并按其流程工作；能力与原文通过本任务的实际工具读取。普通会话用 `studio_3d_capabilities` 查询当前数据契约和实际能力，编辑旧场景时用 `studio_node_get` 查看完整计划及依赖。只调用当前工具清单中实际提供的工具。
2. 按本轮工作读取相应设计文档，路径相对于本 Skill 的目录：
   - 完整建模、材质节点、实际灯光、精细结构，或用户指出积木式结果不完整：读 `references/full-scene-program.md`，使用完整 Blender 程序与原页面执行/实渲复核。
   - 基础几何预演的外观和渲染交付：读 `references/render-delivery.md`，只用于 v1 计划；不能用其限制代替完整建模。
   - 主体、物体比例、组合或空间布局：读 `references/scene-design.md`。
   - 对象路径、物理行为或连续运镜：读 `references/motion-and-camera.md`。
   - 宿主提供已授权的 `studio_scene_*` 持续任务工具：读 `references/automatic-scene-task.md`，在同一会话根据实际工具结果持续修改、执行和看图。
   - 修复候选或提交草案前：读 `references/review-loop.md`。
3. 剧本驱动的任务先用 `studio_script_read` 读取所选原文，并以 `studio_script_validate` 校验引用；保持既有角色、场景身份和本项目素材引用。
4. Blender 完整创作与实际渲染默认从空白开始：普通规划会话只用原画布草案创建目标明确、没有 `modelingPlan` 的 `model.generate` 节点，交统一节点 Agent 任务入口授权；完整艺术程序由该任务的同一个会话起稿、执行、看图并修改，不先在规划会话写好源码。宿主已提供 scoped 工具时直接按 `automatic-scene-task.md` 创作。用户明确只要源码或设计草案时，仍可用 `studio_blender_scene_draft` 提交待审阅 v2 程序；明确只要基础几何时用 `studio_web_scene_draft` 提交 v1。继续已有场景沿用原节点、当前 `baseRevision` 和原始 `sourceRequest`。
5. 完整场景复核使用宿主执行后提供的真实 Blender 渲染帧；v1 截图复核使用当前 WebGL 视口。两者都使用当前选定的 Pi/Codex/DSH 对话模型，明确图片来源与版本。所选模型必须支持图片输入；模型拒绝图片时，提示切换到已配置的多模态模型，不把文本回复称为视觉检查。
6. v2 普通模式按 `references/full-scene-program.md` 执行与单轮复核；已授权的持续任务按 `references/automatic-scene-task.md` 完成工具回路。以下连续截图规则仅适用于 v1。v1 按 `references/review-loop.md` 区分单次复核与连续截图优化。单次复核返回待审阅草案；用户启动连续优化后，宿主校验并应用当前节点的场景修正，重新渲染和截图，再发起下一轮。轮数由问题是否解决决定，不设固定上限。满足目标时返回明确复核结论。
7. 每轮修正基于本轮最新画布版本、实际附图和当前请求，保留原节点身份、原始剧本目标和其他参数。连续模式的自动应用仅限所选建模节点的 `modelingPlan`；新建节点、改连线、素材生成与上传沿用各自的显式操作入口。已有待审阅方案时先处理该方案。
8. 工具失败恢复：优先使用当前注册表中的 `studio_project_get`、`studio_node_get`、`studio_capabilities` 等实际工具名；若返回 `tool_input_invalid`、`scene_plan_invalid` 或 `canvas_proposal_invalid`，逐项读取 `issues` 的路径和契约，修正同一次请求后重试，不重复提交相同参数，也不把工具失败改写成自然语言假成功。
9. 按当前格式对应的参考文档报告真实交付状态、未实现效果及原页面下一步。用户要渲染而本轮只有方案时标记“设计草案 · 尚未渲染”；页面预演和显式导出与草案提交分开进行。

## 提交前质量底线

每次提交或修正前按同一顺序自检，避免只满足 schema：

1. **主体**：列出每个可见主体的用途、形状、尺度、初始位置和支撑关系；楼梯、地面、墙体等静态环境在 v1 明确使用 `bodyType: "fixed"`，v2 则创建真实 Blender 静态环境，避免模板地面遮挡。
2. **外观**：主体、结构与环境有明确材质分区。v2 把材质节点、灯光和环境落实到 Blender 场景；v1 仅使用其契约支持的颜色、粗糙度和背景。文字提示词不是 shader 或灯具。用户明确白模时遵循其要求。
3. **角色**：若存在 `brief.characterCards`，每个角色主体绑定真实 `characterCardId`，对象 `prompt` 写出外观锚点、动作、材质和镜头一致性；没有角色卡时说明缺失，不编造 ID。
4. **动作**：v2 使用真实 Blender 对象/组合和动画关键帧；v1 需要连续动作时使用 `bodyGroup` + `objectMotions`，关键帧从 `at: 0` 到 `at: 1`，起点等于对象初始位置，终点表达用户目标；不把 `events` 当行走或骨骼动画。
5. **镜头**：v2 设置真实命名相机、`scene.camera` 与连续动画；v1 使用命名 `cameras`，`activeCameraId`、顶层 `camera` 与当前机位完全一致；跟拍的 `follow.objectIndex` 指向可见主体，检查起点、转折和终点构图。
6. **输出**：固定 `output`、`durationSeconds` 和画幅；检查主体不埋入地面、不悬空、不被环境遮挡，镜头路径不穿过主体。
7. **证据**：结构校验、参数复核、截图复核、页面预演和 MP4 导出分别标记；没有后两者时只说“参数已复核”，不说画面或成片已通过。

这份清单优先于示例记忆；不同主体、动作和故事只替换数据，不删掉检查步骤。

## 判断边界

物体、对象组、运动轨迹和机位是不同设计层。选择能表达需求的组合，并说明简化几何与目标效果之间的差距。参数复核可以检查几何尺寸、关系和路径；只有实际查看预演或渲染画面后才能报告视觉检查结果。

Skill 不授予生成、上传、凭据配置或执行审批。真实网格重建和 skeletal binding（骨骼绑定）按当前可用能力判断。用户停止或运行期限结束时，保留未解决问题并如实说明。
