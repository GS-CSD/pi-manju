# 用代码制作动画视频

右侧 Agent 使用当前选择的 Pi / Codex / DSH 和供应商编写 HTML/Canvas 动画，提交到现有「代码视频」节点，无需另配 Claude CLI。

示例：做一个6秒产品介绍代码动画，分为两个3秒镜头；深色背景、薄荷绿线条、文字逐段出现，直接提交代码。

## 后台导出

打开任一镜头，点击「后台导出并合成」。本机服务保存源码快照，独立无头 Chromium 按24fps调用 `window.renderFrame(timeSeconds)`，将每帧PNG交给FFmpeg编码H.264。每镜解码帧数验证通过后，自动拼接成MP4并回填项目，保留原时间线与旧成片。

不依赖页面可见性、requestAnimationFrame、captureStream或MediaRecorder。可以切换标签页、关闭进度窗口、刷新或关闭Studio页面；只要本机服务和电脑继续运行，任务就继续。重新进入项目可查看「后台导出」进度。关闭进度不取消，停止任务需点击「取消后台任务」。

成片和各镜头直接保存在本机服务数据目录的 outputs/项目ID/任务ID，浏览器无需补保存。文件通过原同源媒体接口播放。保存源码摘要、视频摘要、帧数和镜头顺序；源代码或输出设置改变时，旧成片保留但不回填为当前结果。

启动使用请求ID防重，同一时间一个后台渲染；服务停止后未完成任务标记中断，不自动重放。可重新启动新批次。服务恰在数据库提交后中断时，恢复已有成片记录，不重复追加。

## 代码与范围

新动画必须定义 `window.renderFrame(timeSeconds)`，按绝对时间重绘整个Canvas；不要自行启动动画循环。无头浏览器无用户账号或现有浏览器配置，开启Chromium原生sandbox；网页离线，拦截外部请求。禁止CDN、网络资源、页面存储和子worker。

最多12镜，每镜1–8秒，总时长96秒，支持小数秒。镜头边界按累计时间舍入到24fps帧格，总帧数等于总时长乘24再四舍五入；不累计逐镜取整误差。画幅统一使用项目设置，最高1080p，尺寸须为偶数。10分钟任务上限，镜头合计及成片分别最多128MiB。不生成音效，也不是AI补帧。

原位修改镜头保留序列身份；改时长时请让Agent同步完整序列安排。旧HTML的页面预览保留；没有renderFrame的旧源码需要先改成上述契约才能后台渲染，不会静默退回前台录制。

## 本机依赖

运行依赖 playwright-core 1.61.1 和 @ffmpeg-installer/ffmpeg 1.1.0。macOS默认查找 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome，Linux查找 /usr/bin/chromium。可通过宿主环境变量 JARVIS_MOTION_CHROMIUM_EXECUTABLE、JARVIS_MOTION_FFMPEG_EXECUTABLE 指定可执行文件。不导入用户Chrome或Cindy会话。

Docker镜像配置安装Chromium、FFmpeg与中文字体，以非root用户运行；宿主内核和容器配置必须允许Chromium沙箱。沙箱无法启动时任务失败，不使用 --no-sandbox 降级。本轮真实联通验收环境为macOS，未宣称Docker/Windows实测通过。

## 参考

[Vibe Motion](https://github.com/vibe-motion) 的HTML/Canvas代码动画思路，以及 [auto-motion](https://github.com/vibe-motion/auto-motion) 的语义拆镜头和精确时长工作流。这里使用项目自己的Agent、后台任务、隔离浏览器和素材数据库，不安装其Claude调度脚本。
