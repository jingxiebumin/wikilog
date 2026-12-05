# 管理员问答最终代码验收

日期：2026-12-05。依据：SPEC、ADR-0003、Issue 07、数据政策接受记录、SSE 和 Markdown 边界文档。
本报告覆盖代码、迁移和自动化验证；真实 DeepSeek 回答准确性、当前文章/Wiki 内容及目标环境仍需人工验收。
不据自动化测试结果宣称生产问答已经开放，也不修改部署安全开关。

## 旧规则清理与修复

- 生成 POST 接口统一返回 SSE，移除按 Accept 选择 JSON 的兼容分支、同步 service 方法和 provider 聚合方法。列表、详情、模式和系统设置继续使用 JSON。
- 回答不按字符数截断或拒绝；`answerMaxChars` 和按其计算输出 token 的业务代码均已移除。保留的 `answer_max_chars` 只存在于历史迁移、兼容性测试和说明中。
- 每次 DeepSeek 请求发送 `stream: true`、`stream_options.include_usage: true`、明确的 `thinking.type` 及 `response_format: json_object`，不发送 `max_tokens`，失败不自动重试。
- 上游解析器直接把完整推理片段转换为 `hasReasoningContent`，完整推理不离开解析边界、不落库、不进入日志或页面。
- 修正数据库问题长度仍固定为 2,000 的约束，并修正文章仓储仍把可配置来源数硬截为 5 的旧行为。
- 生成期间文章发生下架、删除、切换版本或原文改变时，最终结算重新校验来源与逐字引用；锁定文章、版本及分类至事务提交，防止失效引用被计为成功。
- 崩溃任务回收等待覆盖最大允许的请求与排队时间，避免配置较长超时时提前回收活动请求。
- 管理员页面选择数据库保存的默认模型；普通问答请求和模式 PATCH 保留原始输入类型，拒绝数组/对象伪装的字符串或模式。
- 清理 product-scope 和本地 spec 中的旧 800 字说明，更新 SPEC 的接口签名与 provider 路径。Issue 07 保留历史评论，当前实现状态指向本报告。

Wiki AI 生成仍由独立配置硬关闭；其历史 provider 不属于管理员问答执行路径，本轮未启用或修改它。

## 数据迁移与默认值

0018 和 0019 保持原文件，不删除历史列。0019 为已有会话和消息回填 `thinking_mode='disabled'`，
系统默认模式为 disabled、诊断日志为 true。启用默认 false、每日成功默认 5、问题默认 2,000、
供应商请求超时默认 60 秒，原有检索和上下文默认值保持不变。

新增 `0020_qa_question_length_ceiling.sql`，仅将问题列的防御上限调整到 10,000；有效业务上限仍由
服务端数据库设置逐请求校验。它不更新会话、消息、引用、配额、既有设置或成功计数。
已有自定义思考模式、诊断开关及历史回答上限列值保持原样。

测试从空库执行所有迁移，并分别从 0018、0019、0020 之前的数据库状态升级，逐行比较原有
会话、消息、引用和配额；覆盖旧默认值回填、已有 enabled/disabled 值保留、Unicode 问题上限及
每日成功配置超过 5 的情况。还覆盖缺少旧审计列的既有问答表形态。
发布时使用现有 `npm run db:migrate` 执行新增迁移；本轮没有对应用现有 schema 执行迁移。

## SSE 协议与结算

| 事件 | 内容与处理 |
| --- | --- |
| start | messageId、sessionId；已建立服务端处理记录 |
| reasoning | started/finished 状态，不含推理正文 |
| delta | 只解码 JSON 顶层 answer 的文本增量；页面暂时按安全纯文本逐步展示 |
| done | 校验和结算后的最终回答、成功/拒答状态、系统引用与 token 用量 |
| error | 允许列表内的内部错误码和安全提示；页面统一映射中文，不展示上游错误详情 |
| cancelled | 消息与会话标识；请求已取消，不消耗成功配额 |

只有 `[DONE]`、最终 stop、完整合法 JSON、有效用量、有效文章版本和引用全部成立，才可提交成功。
length、缺少结束标记、空内容、JSON 不完整和无效字段均失败；证据不足、引用不合法或来源失效均拒答。
成功配额与消息、引用在一个数据库事务中结算，并发不能超过配置上限。

start 前的授权、配置、输入和所有权错误返回安全 HTTP 错误；start 后通过 error 事件返回失败。
浏览器断开或取消会传播 AbortSignal 到 DeepSeek fetch 和响应读取。取消落库为 failed，页面当次显示
“用户取消”；刷新后显示持久化失败终态。超时落库 timed_out，其他失败 failed，拒答 refused，成功 succeeded。
客户端丢弃失败、取消或异常 EOF 前的临时回答。事务提交是完成边界，已提交成功不会因后续断线撤销。

## 模式与安全边界

- 系统默认模式：`ai_qa_settings.default_thinking_mode`。
- 会话当前模式：`qa_sessions.thinking_mode`；已有会话切换通过 PATCH 保存，新会话首问时保存。
- 消息实际模式：`qa_messages.thinking_mode`；以后改变系统或会话模式不改写历史消息。
- 每次请求验证 active admin、首次改密状态、会话所有权、模型 allowlist、问题长度及部署安全门槛。
- 来源只限检索选中的当前已发布文章版本，Wiki 只作定位；送模数量和字符数按设置限制。
- 诊断开关唯一来源是数据库；请求使用服务端快照，无法读取配置时默认静默且关闭问答。日志仅含固定分类、状态码、存在标志及允许的数据库/网络错误码。
- 不记录 API Key、Cookie、完整问题、文章、回答或推理；不读取并转储供应商 HTTP 错误正文，不向浏览器暴露密钥或堆栈。
- Markdown 用独立节点白名单生成 React 元素，禁止 HTML、脚本、iframe、任意组件、危险 URL 和任意属性。可点击链接只来自系统校验的引用；异常降级为完整转义纯文本。

## 验证结果

| 验证 | 结果 |
| --- | --- |
| `npm test` | 59 个测试文件、369 项测试通过；未设置 `QA_TEST_DATABASE_URL` 时 3 项真实 PostgreSQL 用例按设计跳过 |
| `npm run lint` | 通过 |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过，生产编译、类型检查和页面生成完成 |
| PostgreSQL 独立验收 | 显式设置本地 `QA_TEST_DATABASE_URL` 后 3 项通过：真实多连接并发配额、来源下架后的拒答结算、取消回滚 |
| 临时 schema 清理 | 验证本地数据库中 `qa_acceptance_*` schema 数量为 0 |

迁移测试、provider/解析器/service/路由/仓储/设置、管理员 UI、Markdown、Unicode 输入与增量、权限、并发、
超时与取消用例均包含在上述测试中。没有执行真实 DeepSeek API 调用，未验证供应商在线响应质量。

真实 PostgreSQL 用例需显式提供本地 `QA_TEST_DATABASE_URL`，
只创建随机命名的 `qa_acceptance_*` 临时 schema，并在测试结束清理；不使用应用的 DATABASE_URL，
不改应用表数据。PGlite 测试不能证明多连接锁行为，因此另以真实 PostgreSQL 覆盖并发配额、
来源失效结算和取消回滚。

## 修改文件

本轮在上次验收基础上新增 Unicode 输入/增量修复、历史引用状态展示及对应测试；上次验收中的 27 个文件清单仍保留，新增文件与变更如下。

### 实现与迁移

- `app/api/admin/qa/sessions/[id]/messages/route.ts`
- `app/api/admin/qa/sessions/[id]/route.ts`
- `app/api/admin/qa/sessions/route.ts`
- `components/admin-qa.tsx`
- `db/migrations/0020_qa_question_length_ceiling.sql`
- `lib/qa/deepseek.ts`
- `lib/qa/index.ts`
- `lib/qa/question-input.ts`
- `lib/qa/repository.ts`
- `lib/qa/service.ts`
- `lib/qa/sse.ts`

### 测试

- `lib/admin-qa-stream-ui.test.ts`
- `lib/qa/deepseek.test.ts`
- `lib/qa/migrations.test.ts`
- `lib/qa/postgres-acceptance.test.ts`
- `lib/qa/repository.test.ts`
- `lib/qa/service.test.ts`
- `lib/qa/settings.test.ts`
- `lib/qa/sse.test.ts`
- `lib/qa/stream-routes.test.ts`
- `lib/qa/stream-service.test.ts`

### 文档

- `.scratch/personal-tech-blog/issues/07-article-qa.md`
- `.scratch/personal-tech-blog/spec.md`
- `docs/SPEC.md`
- `docs/product-scope.md`
- `docs/qa-acceptance.md`
- `docs/qa-stream-protocol.md`

## 本轮收尾修复（2026-12-05）

- 修复 AnswerDeltaProjector 在原始或 JSON 转义 emoji 位于回答末尾时漏发最后字符的问题；测试覆盖单块、分块、转义和最终拼接。
- 页面移除 textarea 的 UTF-16 `maxLength`，改用共享 Unicode 码点计数和完整码点截断；服务端继续使用同一口径。
- 历史 citation 读取时重新判断当前发布版本、正文片段和文章状态，标记 `current`、`changed` 或 `unavailable`；页面在失效时不提供当前文章链接，保留并展示当时引用片段。没有新增历史版本公开访问，也没有公开下架/删除正文。
- 本轮未调用真实 DeepSeek、未修改运行设置或部署开关；真实供应商、目标部署和三角色人工验收仍待完成。

本轮收尾后相关回归测试共 369 项通过；未提供本地 PostgreSQL 连接时会保留 3 项真实多连接验收为 skipped，
本轮已使用本地临时 schema 显式运行并通过它们。
