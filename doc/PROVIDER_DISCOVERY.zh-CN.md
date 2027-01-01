# 模型目录：发现不等于授权

## 数据来源与执行规则

- `MEDIA_PROVIDER_PRESETS` 是连接/协议模板，不是账号模型清单。`mediaProviderCatalogPolicy()` 提供 `remote/preset` 来源、可否刷新及手动补充限制，始终不声称验证了账号权益。
- 远端模式只保存当前连接接口实际返回的 ID，不按内置型号表筛选，不混入默认型号。Cindy 兼容解析器支持 `data/models` 等已支持格式；按 ID 去重，保留新型号。
- 新返回 ID、名称推测、平台元数据和 approved manifest 规则只能给出 `suggested` 候选，不能批准执行。
- 对 Cindy 解析器判为可聊天的目录行，若 manifest 恰好有一个聊天 POST 操作，返回候选 `operationId`、`status:'suggested'`、`verified:false`，UI 可提供确认。没有匹配或操作多义时不猜操作。
- 宿主确认时再次核对 approved manifest、能力、POST 操作。Agent 与路由只消费已确认、具有合法操作的缓存模型；图片/视频节点原有服务端执行校验继续保留。
- DSH 使用同一连接的已确认聊天目录，再与本机已安装 DSH 适配器实际支持 ID 取交集。未支持的新 ID 仍保留在连接目录，但不会因平台返回就被 DSH 执行。ChatGPT 订阅、本机 Pi/CLI 的既有独立目录不改造为 HTTP 预设。

## 官方渠道矩阵

公开文档核对日期：2027-01-02。本轮没有使用真实 Key、请求产品模型或验证任何账号权益。HTTP 200 的站点导航壳不算证实了目录 API；未找到可信账号目录也不等于断言平台永远没有该功能。

| 渠道 | 当前实现的目录模式 | 认证/目录行为与限制 | 本轮公开资料核对 |
| --- | --- | --- | --- |
| OpenAI GPT API | 动态 `GET /v1/models` | 当前连接 Bearer Key；官方称列出组织可用模型。返回不充分证明具体 chat/responses/图片协议可用，仍需能力确认；固定 headers/query 的 Agent 边界不放宽 | [List models](https://platform.openai.com/docs/api-reference/models/list)：正文明确 GET /models、组织目录与 Bearer 示例 |
| DeepSeek 官方文本 | 动态 `GET /models` | 既有 Bearer 认证；目录/能力确认后供节点、DSH 使用。DSH 还受已安装适配器约束 | [Lists Models](https://api-docs.deepseek.com/api/list-models)：正文明确 GET /models，含展示名、模态和按协议元数据 |
| 火山方舟 Seedance、Seedream | 保留既有 `GET /api/v3/models` 路径 | 既有方舟 API Key/Bearer，按各自连接读取完整返回，不把视频/图片名称匹配当成账号开通证明；地区、项目、端点及授权仍以配置/平台为准 | [方舟文档](https://docs.volcengine.com/docs/ark/list-models) 本轮只读到导航壳，未取得 ListModels 正文，故不将现有目录路径宣称为本轮新核验的账号授权接口；需后续复核，不猜替代地址 |
| MiniMax 文本 | 手动/预设 | 保留原地址与 Key。用户可在手动模式补 ID，聊天能力经确认才供相应协议消费；不从文档型号表伪造账号返回 | [接口概览](https://platform.minimaxi.com/docs/api-reference/api-overview) 正文可读；未取得可直接套用当前 Key/基址的账号模型目录合同 |
| MiniMax 图片、H3 视频、TTS | 手动/预设 | 保留生成/查询适配器、Key、原型号。可以保存手动 ID，但执行仍受各适配器支持的型号/输入规则限制，不放开未知型号 | 同上；概览的型号说明不是当前账号开通清单，也不是机器可查询的授权目录 |
| Vidu | 手动/预设，适配器限制 | 当前接口的 Key/Token 规则保持；现有模型地图只作预设参考。存量适配器/服务端白名单不因“目录补充”绕过 | [官方模型地图](https://platform.vidu.cn/docs/model-map) 可读；未证实适用当前连接的账号授权目录接口 |
| 可灵 Kling | 手动/预设，适配器限制 | 保留当前 Key 方式与全部旧协议，不凭新 ID 自动选择生成合同 | [官方 API 文档入口](https://app.klingai.com/global/dev/document-api/quickStart/productIntroduction/overview) 本轮返回 HTTP 405，未完成目录与新认证合同核验，不变更认证、不猜 models URL |
| LiblibAI 开放平台 | 手动/预设，适配器限制 | 原 AK/SK 签名及固定官方地址、型号验证保留。不会把公开模型市场/网页清单误当此账号可执行目录 | [开放平台](https://www.liblib.art/apis) 可访问，但返回前端壳，未取得可信账号授权目录合同 |
| 火山视觉智能 即梦（含旧 image/video 模板） | 手动/预设，适配器限制 | 原 AK/SK 签名、req_key、地区及旧视频接口告警保留；不把方舟 API Key 与视觉智能 AK/SK 混用 | [即梦图片文档](https://docs.volcengine.com/docs/jimeng-ai/jimeng-ai-image-generation-40-interface-documentation?lang=zh) 为仓库原参考；本轮通用文档页只读到导航壳，未证实同认证账号目录，故不新增调用 |
| 百炼 Wan 文/图生视频 | 手动/预设 | 原 DashScope API Key、地域/服务路径保留；可保存手动 ID，但适配器能力与输入参数不据型号名自动升级 | [模型 API 参考](https://help.aliyun.com/zh/model-studio/model-api-reference/)、[模型说明](https://help.aliyun.com/zh/model-studio/getting-started/models) 可读；正文提醒地区有独立域名、Key、模型列表。未取得与现有视频连接同认证的账号目录合同，不能据文本兼容目录推断 Wan 全量权益 |
| OpenAI-compatible、自定义和 Cindy 导入渠道 | 已有 manifest 中声明的远端路径；可切手动 | 只访问连接批准的 origin，Cindy Anthropic 路径继续转换 x-api-key/version；本机无 Key 服务仍需显式私网许可。不能凭“兼容”断言任何端点一定实现 | 复用现有解析器/协议，不新增未核实 URL；404/405 才尝试既有候选路径，其他错误不探测新地址 |

手动/预设目录的 `rawMetadata.catalogSource` 为 `preset` 或 `manual`；远端成功为 `remote`。旧缓存没有此标记时应展示为旧配置/未核验来源，不擅自宣称远端成功。手动渠道不允许调用远端刷新假装完成一次发现。

## 刷新与账号隔离契约

`listProviderConnections()` 每条 summary 可含：

```ts
catalogRefresh?: {
  state: 'success' | 'empty' | 'error';
  attemptedAt: string;
  lastSuccessAt?: string;
}
```

- 成功：只用本次完整结果替换该连接的远端目录；同 ID、同操作的明确人工确认/拒绝才可延续。
- 空数组：记录 `empty`，拒绝刷新 Promise，保留同账号最后成功快照与 `lastSuccessAt`，不塞入预设。
- HTTP/格式/网络错误：记录 `error`，拒绝 Promise，同账号旧快照仍保留。错误回执只存状态/时间，不存供应商响应、凭据或错误正文。
- 新连接从未成功时没有 `lastSuccessAt`。前端不展示该失败状态下的旧模型或确认操作。
- 远端连接的 Key 内容、端点、协议、headers/query、网络授权或凭据池增删/启停变化时，清掉旧目录、能力决策及整个 refresh（含 `lastSuccessAt`）。保存同一个 Key/同一个连接不会无故丢失目录。手动配置保留原有显式型号选择/决策兼容行为，它不是远端账号权益缓存。
- 不允许远端目录混入 `manualModelIds`；需显式切到手动模式。不同 origin 的有凭据连接仍须新建独立连接；共享 manifest 正被其他连接使用时不得原位改写其合同。
- 宿主保存、发现和能力修改共用串行队列。远端路由不在未重新发现的备用 Key 之间自动转移目录资格。

## 父层与 UI 联测

`VideoStudio.tsx` 通过实际使用的 `useProviderCatalogActions` 统一保存、删除、凭据操作、确认、发现与快照重读：

- 用弹窗 epoch、每连接修订、请求序号和 catalog 快照版本丢弃过期 success/error/finally；无明文 Key 进入 guard。
- `ProviderConfigDialog.onContextChange?():void` 由 UI 分支实现并在连接/视图切换、表单端点/协议/凭据编辑、卸载时触发；busy/summary 重渲染不触发。父层另保护 open/bridge 生命周期。
- 父层永不直接合并发现/确认/保存的旧返回。任何真实宿主变更结束后从桥接重读最新 providers/models，表单关闭或切换不能吞掉已经成功的持久化。
- `onSave` 成功正常 resolve connection；父层不自动发现。子层正常顺序为 await 保存 → 校验表单代次 → 按原条件 await 发现 → 再校验 → 清凭据/导航。不会重复发现或因 summary 更新自我失效。
- `onDiscover` 失败 reject `Error & {code:'PROVIDER_CATALOG_REFRESH_FAILED'}`。子层须分段 catch，提示“连接已保存，目录读取失败”，不得误提示保存失败或重复创建。直接刷新按钮也须 catch。非弹窗模型助手原有调用处已具有 catch；不会未处理拒绝。
- `empty/error + lastSuccessAt` 应显示旧快照警告；无最后成功时间时隐藏模型/确认。目录来源标记和可执行资格不同，不能用目录数量当可执行数量。

父层离线延迟 Promise 回归覆盖正常读取、A→B→A、关闭重开、同 ID 换 Key、旧失败不清新 loading、旧快照晚于新快照、旧确认晚于凭据失效，以及保存成功/发现失败分离。集成时需把 UI 分支的 onContextChange 和分段 catch 一并合入后联测。
