# LibTV CLI 直连

Studio 的「LibTV CLI 登录」使用本机 LibTV 账号。它与「LibTV · LiblibAI」开放平台相互独立。CLI 不读取该连接的 AccessKey 或 SecretKey。

## 在本机启用

1. 按 [LibTV CLI 1.2.1 配套包](https://liblibai-web-static.liblib.cloud/cli/1.2.1/libtv-cli-skill.zip)中的安装说明安装 CLI 和 Skill。macOS 的默认 CLI 路径是 `~/.libtv/libtv`。放在其他位置时，请给运行 Studio 的服务配置绝对路径 `JARVIS_LIBTV_EXECUTABLE`。Docker 内的服务不能直接执行 macOS 的二进制文件。
2. 在「项目操作 → 模型与中转配置 → LibTV CLI 登录」点击「浏览器登录」，或在同一系统用户下运行 `libtv login web --open`。已登录时点击刷新即可读取当前目录。凭据由 CLI 自己维护，不要把登录令牌粘贴到对话里。
3. 在右侧 Agent 输入「用 LibTV 的 Lib Image 2.6 Fast 生成一张 16:9 的机甲概念图」或「用 LibTV 的 Kling 4.5 Preview 根据上一张机甲图生成 5 秒视频」。也可在图片、视频节点的模型列表选用 LibTV。

## 按运镜建立工作流

带分段时间的创作请求先进入工作流审阅。支持 `0–3 秒：推近`、`#### 1. 起飞（0-3 秒）` 以及「时间、画面、运镜」表格。追问时只说「使用 LibTV 的模型」会沿用同一项目紧邻的创作描述。时间对齐的镜头表可以补充分段运镜。选择模型不会自动提交生成。

要求一镜到底时，可用 Seedance 2.5 或 2.6 让多个阶段共用一条连续视频。按时间顺序准备参考图，可上传图片替代。分镜表内点击「审阅并运行连续运镜」查看本次补图及视频用量。视频时长和参考图数必须符合模型限制。

## 运行方式

Agent 通过 `studio_skill_get` 读取内置的 `libtv-cli` 指引，使用 `studio_libtv_models` 读取 CLI 的真实目录和参数。Pi 原生加载器只额外加载校验通过的本机 1.2.1 版 `~/.agents/skills/libtv-cli/SKILL.md`。通过 `studio_libtv_generate` 确认一次生成的模型、描述、尺寸、参考图和用量后，系统在 Studio 生成一个结果节点。创建任务可能消耗 LibTV 账号额度，目录可见不代表账号享有所有型号权限。

第一次批准生成时，宿主为当前账号与 Studio 项目创建专用 LibTV 画布，后续复用。只上传这次选定的图片，不需要公网素材地址。宿主调用 `libtv node create --run`，等待 CLI 的终态，再用 `libtv download` 按平台会员规则下载到本机。Studio 的本地项目删除不删除 LibTV 云端副本。

同一云端画布的写入按顺序处理。不能确认结果时请先检查 LibTV 原画布，避免重复扣费。切换 CLI 账号后请刷新并重选模型。当前直接生成工具每轮一次，支持文字与图片参考。分镜自动接续已适配 Kling 4.5 Preview、Seedance 2.5、2.6 及其 Flash 版本，其他型号可按 CLI 返回的参数单独使用。
