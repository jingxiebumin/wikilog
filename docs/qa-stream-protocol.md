# 管理员问答服务端 SSE 协议

`POST /api/admin/qa/sessions` 和 `POST /api/admin/qa/sessions/:id/messages`
统一返回 SSE，不再按 `Accept` 选择完整 JSON 回答；不发送 Accept 或仍发送
`Accept: application/json` 的生成请求也会得到 SSE。会话列表、详情、删除、模式和系统
设置接口继续使用 JSON。
请求体为 `question`、可选 `modelId` 和 `thinkingMode`；创建会话时可另传稳定数字字符串
`articleId`，服务端验证后绑定。后续请求从所属会话读取范围，不允许重新绑定。
权限、部署安全门槛、输入和会话所有权校验在开始响应前执行。

管理员问答页面通过 `fetch` 和 `ReadableStream` 消费此协议，提交时明确传递
`thinkingMode`。已有会话的“深度思考”开关通过
`PATCH /api/admin/qa/sessions/:id` 的 `{thinkingMode: "enabled" | "disabled"}`
立即保存，成功后才更新开关。接口要求 active admin、问答可用及会话归属匹配；
切换本身不创建问答消息，也不消耗配额。新会话从系统默认值初始化，首个问题提交时
一起保存会话和模式；沿用不单独保存空会话的规则。
文章范围通过同一 PATCH 的 `{scope: "theme"}` 显式清除，保留已有历史。

响应为 UTF-8 `text/event-stream`，禁止缓存和代理缓冲。每个事件包含
`event: <type>` 和一个 JSON `data` 对象；对象的 `type` 与事件名称一致。

| 事件 | 主要字段 | 含义 |
| --- | --- | --- |
| `start` | `sessionId`, `messageId`, 可选 `session` 摘要 | 已创建处理记录，后续进入排队、检索和生成 |
| `reasoning` | `state: started / finished` | 仅思考状态；不传递推理正文 |
| `delta` | `content` | 从上游结构化 JSON 的顶层 `answer` 字段解码出的文本增量 |
| `done` | `sessionId`, `messageId`, `status`, `answer`, `citations`, `inputTokens`, `outputTokens`, 可选 `refusalReason` 和 `session` 摘要 | 最终校验与数据库结算已完成 |
| `error` | `code`, `message` | 生成或结算失败；错误文案为安全的通用信息 |
| `cancelled` | `sessionId`, `messageId` | 请求被取消，未按成功回答计次 |

`delta` 是尚未通过最终校验的临时展示内容。消费者必须以 `done` 的最终回答和引用
替换临时内容；遇到 `error`、`cancelled` 或没有终态事件的连接中断，应丢弃临时回答，
不得作为成功结果展示或依赖增量中的事实。`delta` 不包含 JSON 包装、引用字段或推理内容。
页面将增量按小批文字逐步展示，`done` 到达后用最终回答和引用替换；错误、超时、
取消及异常断线都会停止打字机并清除临时回答。生成期间禁止重复提交、切换会话或修改模式。

问题输入和页面计数按 Unicode 码点计算。页面不依赖 textarea 的 UTF-16 `maxLength`，
达到设置上限时按完整码点截断，因此中文、emoji 和混合文本在页面与服务端使用同一口径。

开始响应前失败仍使用原有 HTTP 错误响应。`start` 后错误通过 `error` 事件表达，
HTTP 200 不代表回答成功。连接已经断开时无法保证 `cancelled` 事件送达；服务端会取消
上游请求，并把本地消息结算为 `failed`。此阶段沿用现有数据库状态，未新增取消状态。

上游使用 DeepSeek Chat Completions 的 `stream: true`、
`stream_options: {include_usage: true}`、明确的 `thinking.type` 和
`response_format: {type: json_object}`，不发送 `max_tokens`。
传输解析器将上游 `reasoning_content` 立即收敛为 `hasReasoningContent` 存在标志，
service 只产生思考状态，不传递或保存完整推理。
只有收到 `[DONE]`、最终 `finish_reason=stop`、有效 usage 和完整合法的回答 JSON，
再完成检索来源及逐字引用校验，才允许保存成功结果并原子递增每日成功次数。
最终结算事务还会锁定并复核引用文章的当前发布版本与原文；生成期间来源下架、
删除或切换版本时保存拒答，不保存引用，也不消耗成功配额。
最终 `length`、缺失结束标记、无效 JSON/字段、超时、取消和供应商失败均不按成功计次。
没有相关证据或引用无效则保存拒答，不计成功次数。

拒答安全原因码同时保存至 `qa_messages.refusal_reason`，会话详情返回 `refusalReason`，
`done` 与刷新后的历史展示同一原因。中文提示映射集中在 `lib/qa/refusal.ts`：

| 原因码 | 判定边界 |
| --- | --- |
| `missing_reference` | 主题追问无文章范围及可用成功历史，请补充对象 |
| `scoped_source_unavailable` | 定向来源当前不可用，提示显式切换主题范围 |
| `no_retrieval_results` | 当前检索和预算筛选后无可送模原文，请补充主题 |
| `insufficient_evidence` | 模型明确拒答或证据声明为 false |
| `invalid_citation` | 来源 ID、逐字原文、片段边界、必需引用或结算来源复核不通过 |

存在非法引用时优先记录 `invalid_citation`；模型拒答/证据不足且未附引用仍记
`insufficient_evidence`。来源在结算时变化的回答保留“来源文章已发生变化，请重新提问”提示。
逐字与可用性校验不能独立证明回答事实的语义正确性，模型证据声明继续保留。
成功配额耗尽沿用 `refused` 及原中文提示，原因码为 NULL；它不属于证据拒答。
供应商失败、超时、取消和不完整流保持 `error`/`cancelled` 及 failed/timed_out 通道，原因码为 NULL。
旧记录 NULL 原因不回猜，仍显示原回答和“拒答”；未知客户端原因码降级为通用拒答。
未调用供应商的前置拒答保存 0 token，与最终 SSE 一致；模型已完成的拒答保留真实 usage。

新增兼容迁移 `0025_qa_refusal_reasons.sql` 仅添加可空的允许列表原因列，保留旧消息、引用、
配额与设置；随应用升级前先通过现有迁移命令应用。该迁移不修改正式启用开关。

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

历史问答详情会在读取引用时重新判断保存的文章版本、当前发布版本和引用片段：匹配时保留当前文章链接；
版本或原文变化时显示“来源已更新”；文章下架、删除或版本不可用时显示“来源已下架或删除”。两种失效状态都保留
数据库中的引用片段供管理员查看，不提供旧版本公开访问，也不会把旧文章正文发送到浏览器。

升级时保留 0018/0019 迁移及所有历史字段，新增 0020 将 `qa_messages.question` 的
数据库防御上限从 2,000 放宽为设置允许的 10,000；当前业务上限仍按每次读取的设置校验，
默认 2,000。处理中崩溃消息的回收等待 380 秒（最大配置请求 300 秒 + 排队 65 秒 +
余量 15 秒），避免误回收仍在允许处理窗口内的请求；正常供应商请求仍默认 60 秒超时。
