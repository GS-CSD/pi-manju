# Three.js 代码场景

用户选择 JavaScript / Three.js 时，直接编写场景程序。使用原 model.generate 节点保存 v3 three-program，运行与导出由页面沙箱执行。

1. 调用 studio_3d_capabilities 读取 browser.program 契约。修改已有节点时用 studio_node_get 读取源码及目标。
2. 编写 script 函数体。宿主传入 THREE、renderer、width、height。返回 {scene,camera,update(timeSeconds),dispose?}，scene 是 THREE.Scene，camera 是 THREE.Camera。update 使用从0开始的绝对秒数，支持重新从头录制和循环预览。
3. 几何、材质、灯光、阴影、雾和相机动画均由代码实现。使用宿主已打包的 Three.js，资源可使用程序生成的纹理和几何。沙箱禁止网络、存储和父页面访问，源码中不写 import、CDN、模块导入或 HTML script 标签。
4. 用 studio_web_scene_draft({planJson,nodeId?}) 提交。planJson 包含 version=3、kind="three-program"、title、script、durationSeconds、fps、output。新建时省略nodeId，修订时填写现有建模节点ID。保留原始需求和其他节点。
5. 页面提供运行预览、编辑保存源码、让 Agent 修改代码、源码下载和 MP4 导出。版本记录可作为下一次修订的基线。仅源代码生成完成时报告“代码已生成，待运行预览”。仅在实际视频回填后报告导出完成。

输出 durationSeconds 为1–120，fps 为24/30/60，output.aspectRatio 为16:9/9:16/1:1，output.resolution 为720p/1080p。先按用户内容安排主体和镜头，再选择时长。当前提供核心 Three.js，OrbitControls、加载器等 addons 尚未注入。

复杂场景把同一父物体下重复的网格按几何与材质合并为 InstancedMesh，保持独立运动的轮组和相机分别可控。每次 update(t) 从绝对时间直接计算位置、转角、雾与曝光。对随机布局使用固定种子，重访同一帧应得到相同画面。跨尺度地形与行星按同一曲率渐变衔接，检查过渡段画面。

预览可暂停并定位起始、中间、末尾或任意一帧。界面提供后台逐帧导出时，宿主从已保存的 v3 源码按 i / fps 逐帧渲染。不要使用页面时钟或自行启动动画循环。页面实时录制仍受设备负载和页面可见性影响。只有任务成功并回填项目后，才能报告后台成片已保存。
