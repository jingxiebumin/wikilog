# 管理员问答服务端 SSE 协议

`POST /api/admin/qa/sessions` 和 `POST /api/admin/qa/sessions/:id/messages`
在请求头包含 `Accept: text/event-stream` 时返回 SSE；现有 `Accept: application/json`
调用继续使用同步 JSON 响应，便于分阶段接入当前管理页面；该兼容路径的上游同样使用 SSE，
先聚合完整响应，再返回 JSON。
请求体仍为 `question`、可选 `modelId` 和 `thinkingMode`。
权限、部署安全门槛、输入和会话所有权校验在开始响应前执行。

管理员问答页面通过 `fetch` 和 `ReadableStream` 消费此协议，提交时明确传递
`thinkingMode`。已有会话的“深度思考”开关通过
`PATCH /api/admin/qa/sessions/:id` 的 `{thinkingMode: "enabled" | "disabled"}`
立即保存，成功后才更新开关。接口要求 active admin、问答可用及会话归属匹配；
切换本身不创建问答消息，也不消耗配额。新会话从系统默认值初始化，首个问题提交时
一起保存会话和模式；沿用不单独保存空会话的规则。

响应为 UTF-8 `text/event-stream`，禁止缓存和代理缓冲。每个事件包含
`event: <type>` 和一个 JSON `data` 对象；对象的 `type` 与事件名称一致。

| 事件 | 主要字段 | 含义 |
| --- | --- | --- |
| `start` | `sessionId`, `messageId` | 已创建处理记录，后续进入排队、检索和生成 |
| `reasoning` | `state: started / finished` | 仅思考状态；不传递推理正文 |
| `delta` | `content` | 从上游结构化 JSON 的顶层 `answer` 字段解码出的文本增量 |
| `done` | `sessionId`, `messageId`, `status`, `answer`, `citations`, `inputTokens`, `outputTokens` | 最终校验与数据库结算已完成 |
| `error` | `code`, `message` | 生成或结算失败；错误文案为安全的通用信息 |
| `cancelled` | `sessionId`, `messageId` | 请求被取消，未按成功回答计次 |

`delta` 是尚未通过最终校验的临时展示内容。消费者必须以 `done` 的最终回答和引用
替换临时内容；遇到 `error`、`cancelled` 或没有终态事件的连接中断，应丢弃临时回答，
不得作为成功结果展示或依赖增量中的事实。`delta` 不包含 JSON 包装、引用字段或推理内容。
页面将增量按小批文字逐步展示，`done` 到达后用最终回答和引用替换；错误、超时、
取消及异常断线都会停止打字机并清除临时回答。生成期间禁止重复提交、切换会话或修改模式。

开始响应前失败仍使用原有 HTTP 错误响应。`start` 后错误通过 `error` 事件表达，
HTTP 200 不代表回答成功。连接已经断开时无法保证 `cancelled` 事件送达；服务端会取消
上游请求，并把本地消息结算为 `failed`。此阶段沿用现有数据库状态，未新增取消状态。

上游使用 DeepSeek Chat Completions 的 `stream: true`、
`stream_options: {include_usage: true}`、明确的 `thinking.type` 和
`response_format: {type: json_object}`，不发送 `max_tokens`。
只有收到 `[DONE]`、最终 `finish_reason=stop`、有效 usage 和完整合法的回答 JSON，
再完成检索来源及逐字引用校验，才允许保存成功结果并原子递增每日成功次数。
最终 `length`、缺失结束标记、无效 JSON/字段、超时、取消和供应商失败均不按成功计次。
没有相关证据或引用无效则保存拒答，不计成功次数。

取消和超时覆盖上游连接及响应读取全过程；浏览器请求中断、响应流取消或消费者关闭
生成器都释放读取资源并记录非成功终态。成功结算前再次检查取消信号，数据库结算事务
是完成边界，已提交的成功结果不因之后的网络断开撤销。

诊断遵循基本设置开关，只记录固定错误分类、状态码、存在性及长度等元数据。
不记录 API Key、Cookie、问题、文章正文、推理正文或回答正文；浏览器错误码使用允许列表。

诊断开关以数据库 `ai_qa_settings.diagnostic_logging_enabled` 为唯一配置来源，默认开启。
provider 和 service 使用本次请求读取的配置快照；没有快照的 provider、普通路由错误和
SSE 路由错误直接读取同一数据库配置。保存后后续请求生效，不需要重启；已开始的请求
继续沿用其快照。旧的 `AI_QA_DIAGNOSTIC_LOGS` 环境变量不再控制日志。
数据库配置读取失败时默认不输出诊断，仍向用户返回安全错误，并关闭问答。

系统设置页及设置 GET/PATCH 返回数据库保存的 `enabled` 和运行时计算的 `available`，
分别表示业务开关与最终可用状态。运行状态只包含 API Key 是否配置、allowlist 有效性、
政策核验标志、数据库可读状态和固定的安全关闭原因，不返回凭据或部署原文。
所有设置读取、保存和重置均要求 active admin，保存时重新校验字段、类型、范围和模型
allowlist。`answer_max_chars` 只保留作历史数据库兼容，不读取、不编辑、不参与业务限制。
