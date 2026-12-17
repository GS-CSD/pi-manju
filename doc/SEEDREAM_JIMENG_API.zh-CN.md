# Seedream 与即梦官方 API

在画布的「项目操作 → 模型与中转配置」中新增连接，选择相应接口。保存配置不会调用生成接口；保存后确认模型能力，再在图片或视频节点选择该模型并审批执行。

## 连接配置

| 接口类型 | 必填凭据 | 模型配置 |
| --- | --- | --- |
| Seedream 官方 · 火山方舟 | 方舟 API Key | 读取账号模型目录 |
| 即梦 Jimeng AI · 图片 | 火山引擎 Access Key、Secret Key | 预填 `jimeng_seedream46_cvtob`、`jimeng_t2i_v40`，按账号权限保留 |
| 即梦 Jimeng AI · 视频（存量接口） | 火山引擎 Access Key、Secret Key | `jimeng_ti2v_v30_pro` |

在「官方渠道 → 即梦 Jimeng AI」只需保存一次 AK/SK。可勾选账号已开通的模型，后续用「补充内置模型」增加遗漏的型号。原先单独保存的即梦图片、视频连接仍可使用，旧节点无需重新绑定。

接口地址与协议参数自动设置。即梦使用官方 AK/SK 签名，不能填写方舟 API Key 或即梦网页 Cookie；网页会员也不代表已开通 API。密钥只在宿主凭据存储中保存，不进入项目画布或模型目录。编辑即梦连接时，AK/SK 同时留空可保留原凭据，更新时须成对填写。

## 图片能力

Seedream 支持文字生成、图片编辑和多图参考，当前每次生成一张图片。按可识别的模型版本限制尺寸和参考图数量：

| Seedream 版本 | 尺寸档 | 最多参考图 |
| --- | --- | --- |
| 5.5、5.0 Pro / Flash | 1K、1.5K、2K | 10 |
| 5.0 Lite | 2K、3K、4K | 14 |
| 4.5 | 2K、4K | 14 |
| 4.0 | 1K、2K、4K | 14 |

支持自定义尺寸的请求会检查像素面积与宽高比。opaque Endpoint ID 无法判断实际模型版本，建议保留「模型默认」尺寸；参考图上限保守设为 10。新版型号不发送不支持的组图参数；水印和可用输出格式可在图片节点设置。

即梦图片接口支持文字与图片参考：4.0 最多 10 张，4.6 最多 14 张，当前强制单图输出。即梦图片生成通过 image_urls 接收 JPEG、PNG 链接。本地参考图需要配置可从公网访问的 Studio 素材地址，提交时生成临时签名链接，不依赖 OSS。未配置时可输入公网 HTTPS 图片链接或仅用文字生成。请求体限制为 10 MB。

默认的尾帧衔接可将前一镜图片作为 Seedream 或即梦图片节点的输入，沿用现有工作流和结果回填。

## 视频能力与存储

即梦 3.0 Pro 支持文字或一张首帧生成视频，普通视频节点可一次提交 5 或 10 秒，使用接口默认清晰度。分镜表沿用逐镜分段规则。本地视频首帧可以直接传入 JPEG 或 PNG 数据。首帧输入时按图片比例构图，请保持画幅为「模型默认」。不支持尾帧、多图参考、参考 MP4 或参考音频；这些输入会在提交前被拦截。

官方已将该即梦视频接口标记为下线中，仅适用于仍有权限的存量账号。新视频工作流可使用已有的 Seedance 官方接口；建模 MP4 参考也应选择支持参考视频的 Seedance 型号。

即梦使用模型连接中的凭据。图片输入方式见[本机素材与远程引用](MEDIA_STORAGE.zh-CN.md)。

即梦异步任务提交后，系统使用原 `task_id` 和 `req_key` 签名查询，业务成功码与完成状态都满足后才采纳输出。提交结果不明确时暂停核查，避免自动重提生成。

## 官方资料

- [Seedream 图片生成 API](https://docs.volcengine.com/docs/ark/image-generation-api?lang=zh)
- [即梦图片 4.0](https://docs.volcengine.com/docs/jimeng-ai/jimeng-ai-image-generation-40-interface-documentation?lang=zh)
- [即梦图片 4.6](https://docs.volcengine.com/docs/jimeng-ai/jimeng-ai-image-generation-46-interface-documentation?lang=zh)
- [即梦视频 3.0 Pro](https://docs.volcengine.com/docs/jimeng-ai/jimeng-ai-video-generation-30-pro-interface-documentation?lang=zh)

实际可用模型以账号权限为准。本次通过模拟响应与隔离配置页面验证，未使用真实凭据进行收费生成。
