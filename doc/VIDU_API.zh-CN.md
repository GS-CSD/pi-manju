# Vidu 图片与视频

在「项目操作 → 模型与中转配置 → 官方渠道 → Vidu」填写中国区开放平台的原始 API Key。Studio 自动添加 Token 前缀。保存后，在模型行打开设置，确认账号已开通的能力，再到图片、视频或分镜节点选择。保存连接和选择模型均不会提交生成。

| 模型 | 输入与时长 | 清晰度 |
| --- | --- | --- |
| Q4 Preview | 文字、首帧、首尾帧或 1–15 张图片参考，3–16 秒 | 540p、720p、1080p、2K、4K |
| Q3 Pro | 文字、首帧或首尾帧，1–16 秒 | 540p、720p、1080p |
| Q3 Turbo | 文字、首帧或首尾帧，1–16 秒。1–7 张图片参考模式为 3–15 秒 | 540p、720p、1080p |
| Q2 图片 | 文字或 1–7 张图片参考 | 1080p、2K、4K |

- 选择首帧模式时，未提供图片会使用文字生成。有首帧时画幅跟随图片。在「更多参考设置」填入尾帧 HTTPS 图片地址可生成首尾帧视频。
- 多图参考可连接多个上游图片节点。Q4 Preview 的图片参考模式还可通过上游音频或参考音频地址传入最多 3 段 MP3，每段 3–12 秒。当前未接入视频编辑及主体库。
- 可用公网 HTTPS 图片链接，也可使用项目本地 PNG、JPEG、WebP。内联数据包含在请求体内，总量需小于 20 MB。若超过限制，可压缩图片或使用可访问的图片链接。
- 单条视频在可用时长内一次提交。分镜表按镜头和已有的剪辑分段规则执行，每段单独计费。生成后按原任务 ID 查询，结果链接有效期为 24 小时，请及时下载。取消结果不明确时请先到平台核实。
- [官方模型地图](https://platform.vidu.cn/docs/model-map) · [图片生成](https://platform.vidu.cn/docs/api-reference/image-generation) · [任务查询](https://platform.vidu.cn/docs/api-reference/task-management/task-detail) · [任务取消](https://platform.vidu.cn/docs/api-reference/task-management/cancel-task)
