# Blender 产品首帧工作流（PNG 兼容路径）

新增 MP4 建模流程见 [视频导出与建模 MP4 参考](VIDEO_EXPORT_MODELING_MP4.zh-CN.md)。以下说明保留旧 PNG 节点，不代表新节点只能输出图片。

## 范围

本期实现 `blender.render` 本地画布节点：**导入可信 GLB 产品资产 → 配置静态镜头 → Blender 渲染 PNG → 连接现有图生视频节点**。

这不是完整商业级生产系统，也不包含 AI 自动建模服务、人物绑定、动画预演、视频转视频、自动付费提交或云端素材上传。不要把静态首帧当作能精确控制视频动作的方案。

## 使用

1. 安装 Blender 4.x。macOS 默认查找 `/Applications/Blender.app/Contents/MacOS/Blender`；Linux/Windows 默认查找 PATH 中的 `blender`。其他位置通过启动服务前设置 `JARVIS_BLENDER_EXECUTABLE` 配置，不接受画布参数传入执行文件或命令。
2. 安装依赖并启动完整本机预览：根目录 `pnpm --filter @jarvis/desktop preview`（会构建界面和网关）。也可在构建后运行 Electron 桌面端。根 `pnpm dev` 当前不是完整 Studio 网关，不用于验收本功能。依赖安装时若禁用了安装脚本，运行 Electron 前需另外确认其二进制已经安装；浏览器预览不依赖 Electron 二进制。
3. 在视频画布添加 **Blender 3D 首帧** 节点。
4. 填入本机 `.glb` 文件的绝对路径。GLB 必须内嵌材质/贴图，最大 64 MB；不接受 `.blend`、外部资源、网络地址或用户 Python 脚本。
5. 配置分辨率、方位角、仰角、距离和背景颜色。距离相对于归一化产品包围盒；模型会居中并归一化大小。默认使用 CPU Cycles、32 samples、4 threads 和三点布光。
6. 点击 **批准并渲染首帧**。渲染不会上传模型或调用付费视频 API。可取消；两分钟超时自动终止。失败不自动重试。
7. 将输出 **image** 端口连接到视频节点 **image** 输入。输入视频提示词、选择支持该输入的已验证模型，再单独批准视频生成。

## 视频供应商边界

输出以 PNG 本地文件保存，沿用现有视频输入准备逻辑。当前 MiniMax H3 / Hailuo 适配器支持将本项目的生成 PNG 转成内联图片发送；测试验证了请求构造，**未调用真实付费服务验证账号/模型可用性**。

Seedance、Wan 及其他只接收公网 HTTPS 图片地址的当前适配器不能直接读取本地 PNG。需要后续实现带授权、过期和项目隔离的素材上传；本期不会静默上传素材，也不会对所有供应商伪称兼容。

## 状态、存储与追溯

- 桌面：Electron userData 下 `video-studio/blender-renders/<job>/` 存任务、模型快照、受控脚本和渲染配置；`video-studio/outputs/<project>/<job>/frame.png` 存图片。
- 预览：`apps/desktop/.jarvis-video-studio-preview/` 下相同结构。
- 状态为 queued/running/succeeded/failed/cancelled，原子写任务 JSON；当前仅一个渲染 Worker。
- 页面保留任务标识并轮询，组件重新打开后可恢复查询。服务重启后的活动任务标记中断，不自动重新执行。
- 模型和图片记录 SHA-256、源项目版本及镜头参数。
- 应用结果前核对项目、节点和参数；修改参数后旧首帧变 stale，整图执行要求先重新渲染。新首帧会使下游结果失效。
- 原始模型、渲染快照及输出目前保留在本机，尚无配额、自动清理和云端资产版本管理。

## 安全限制

使用固定应用 Python 脚本、`--factory-startup --disable-autoexec`、独立子进程和环境变量白名单，不将 API 密钥传给 Blender。预览 API 沿用同源 JSON/custom-header 校验。

**独立子进程不是 OS 沙箱**：尚没有容器、网络隔离或硬内存限制。不要导入未知来源的模型；多租户/公网商业部署前必须补充 Worker 隔离、磁盘和内存配额、权限/审计、资产授权以及人工质量验收。

## 验证

新增测试覆盖模型校验、审批、任务持久化、取消、并发限制、重启中断、首帧连接和视频请求构造、参数变更及 UI 不自动执行。服务测试使用模拟 Worker，不等于真实 Blender 渲染验收。

此机器未发现 Blender，因此实际渲染和真实视频供应商联调仍待完成。
