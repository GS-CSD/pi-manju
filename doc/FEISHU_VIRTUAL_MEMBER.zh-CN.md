# 飞书会议虚拟成员模式

## 目标

虚拟成员模式让 J.A.R.V.I.S 以一个可见的 AI 成员加入飞书会议，而不是隐藏录音或后台监听。用户提供飞书会议链接后，桌面端会打开会议客户端或浏览器，同时在 Meeting Agent 中创建 `feishu_meeting + virtual_member` 会话。

## 当前落地链路

1. 用户在会议面板选择“飞书会议”，填写会议 ID 和会议链接。
2. 点击“以虚拟成员加入飞书”。
3. 前端调用桌面执行桥 `executeDesktopCommand(joinUrl)`。
4. 桌面执行桥把飞书会议链接作为安全 `open_url` 动作交给系统打开。
5. 打开成功后，前端调用 `createMeetingSession` 创建虚拟成员会话。
6. 面板显示入会状态和准备检查项：
   - 会议客户端是否已打开。
   - 主持人授权是否已授予。
   - 虚拟音频输入/输出是否已在运行时登记。
   - ASR / TTS provider 是否已配置。

## 与飞书 CLI 同步的区别

飞书 CLI 同步是异步能力，用于拉取会后纪要、行动项和转写记录。

虚拟成员模式是实时能力，用于让 J.A.R.V.I.S 进入正在进行的会议，通过虚拟扬声器采集会议声音，通过虚拟麦克风把 TTS 回答送回会议。

两者可以同时存在：

- 实时会议问答：虚拟成员模式。
- 会后纪要同步：飞书 CLI 适配器。

## 必需条件

- 一个真实的飞书账号或企业允许的机器人账号。
- 本机能打开飞书会议链接。
- 会议主持人或企业策略允许 AI 成员加入。
- 虚拟音频设备已安装并映射：
  - 会议扬声器输出给 J.A.R.V.I.S ASR。
  - J.A.R.V.I.S TTS 输出给会议麦克风。
- ASR 和 TTS provider 已配置。

## 虚拟音频 readiness

当前前端不会只因为表单里填写了设备 ID 就显示 ready。它会检查 `MeetingAudioBridgeSnapshot.devices`，只有同时存在匹配 ID 的虚拟 input 设备和虚拟 output 设备时，才显示“虚拟音频已配置”。

这个设计让状态更接近真实链路：

- 填写设备 ID：只是用户意图。
- 点击“注册虚拟音频设备”：把 input/output 设备写入运行时快照。
- 运行时快照存在虚拟 input/output：会议面板才显示 ready。
- 点击“扫描系统音频设备”：桌面端会通过 Windows 设备枚举检查本机是否存在匹配的虚拟麦克风和虚拟扬声器。
- 系统扫描命中后，会把匹配到的设备同步写入运行时快照，并在音频桥面板显示 `detected`。

目前扫描桥使用 PowerShell 枚举 `Win32_PnPEntity` 中的音频相关设备，再按当前配置的 input/output label 进行匹配。后续可以继续增强为更精确的 Windows Core Audio endpoint 扫描，以区分默认播放设备、默认录音设备、静音状态和采样率。

## 会议窗口状态扫描

会议面板现在提供“扫描会议窗口状态”按钮，用于判断飞书会议客户端或浏览器会议窗口是否已经被系统拉起。桌面端会通过 PowerShell 枚举当前有标题的窗口进程，然后按平台关键字、会议 ID、会议链接和窗口标题进行匹配。

当前第一版扫描能给出这些状态：

- `in_meeting`：检测到匹配会议窗口，且没有等待室、拒绝或失败信号。
- `waiting_room`：窗口标题或进程信息中出现等待室、waiting、lobby 等信号。
- `rejected`：窗口标题或进程信息中出现拒绝、denied、rejected 等信号。
- `failed`：扫描命令失败或解析窗口列表失败。
- `not_found`：没有找到匹配的会议窗口。

扫描结果会回到会议面板，展示运行状态、活跃窗口标题、进程名、命中的信号和前 8 个窗口候选。这个能力只做状态观察，不会绕过飞书客户端权限，也不会自动点击入会、静音或授权按钮。

扫描结果也会写入当前 Meeting Agent session 的 `windowStatus`：

- `status`：窗口扫描状态，例如 `in_meeting`、`waiting_room`、`rejected`。
- `scannedAtMs`：扫描时间戳。
- `activeWindowTitle` / `activeWindowProcess`：命中的窗口标题和进程名。
- `signals`：命中的判断信号。
- `muted`：标题/进程信号里是否疑似静音。
- `candidateCount`：本次扫描发现的窗口候选数量。
- `message` / `error`：给 UI 和日志使用的摘要。

当前只有扫描到 `in_meeting` 时，前端会把 session 生命周期从 `joining` 推进到 `active`。等待室、拒绝、未找到和失败状态只更新 `windowStatus`，不直接结束会议或强制改写授权状态，避免窗口标题误判造成错误操作。

Meeting Agent 决策也会读取这个字段。对 `virtual_member` 模式，如果当前 session 没有 `windowStatus`，或者 `windowStatus.status` 不是 `in_meeting`，即使已经获得主持人授权，也不会响应会议转写，而是记录 `meeting_window_not_ready` 决策。这样可以避免 J.A.R.V.I.S 在等待室、被拒绝、窗口未找到或扫描失败时误把外部音频当作会议内容回答。

判断顺序是：

1. session 必须存在。
2. 主持人授权必须为 `granted`。
3. session 生命周期必须是 `active`。
4. 虚拟成员模式必须确认 `windowStatus.status === "in_meeting"`。
5. 音频流水线必须确认当前帧对应的 `MeetingAudioBridgeSession` 存在、状态为 `running`，且 `meetingSessionId` 与当前 session 匹配。
6. 最后才进入 final transcript、回声抑制、唤醒词和响应冷却判断。

如果音频桥不存在、已停止、失败，或音频帧挂到了另一个会议 session，pipeline 会在 VAD / ASR 前直接返回 `audio_bridge_not_ready`。这样不会把错误来源的音频送进转写、模型或 TTS，也能节省实时模型调用成本。

后续要把它增强为两层判断：

- 第一层：继续使用窗口标题/进程名做低成本、实时的粗判断。
- 第二层：在用户授权后接入截图 OCR 或视觉模型，识别精确 UI 状态，例如是否还在等待室、麦克风是否静音、是否被主持人拒绝、当前是否正在共享屏幕。

## 安全边界

- 不做隐藏入会。
- 不绕过平台录音、机器人、隐私规则。
- 未获得主持人授权前，Meeting Agent 不应回答会议内容。
- 不能让 J.A.R.V.I.S 的 TTS 再触发自己的 ASR，避免自循环。
- 会议内容进入长期记忆、文件写入或外部工具前，需要权限审批中心确认。

## 下一步

- 接入真实虚拟声卡检测，区分“已填写设备 ID”和“系统中确实存在设备”。
- 给飞书、腾讯会议共用一个 `virtualMemberJoinAdapter`。
- 在会议窗口扫描基础上加入截图 OCR / 视觉模型，识别等待室、入会成功、静音状态、主持人拒绝等更精确 UI 状态。
- 把 Meeting Agent 的响应请求接到 Hermes 调度，再进入 LLM、工具调用和 TTS 播放。
