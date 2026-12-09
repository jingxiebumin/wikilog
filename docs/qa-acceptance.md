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

## 问答上下文与拒答原因回归（2026-12-08）

范围：`.scratch/qa-context-retrieval/` Issues 01—04。先核对前三步提交
`2d7d5a6`（文章范围）、`d016a5f`（主题检索及预算）、`54cc11c`（有限历史），
再完成 Issue 04；本节是本轮实际结果，上方 2026-12-05 报告保留其日期与验证范围。
本轮没有调用真实 DeepSeek，没有部署、修改正式启用开关或迁移应用现有数据库。
代码与自动化完成不代表生产或模型准确率验收通过。

### 原因、协议和结算

新增五类安全原因码及统一中文建议。存储、最终 SSE、浏览器解码和历史展示的字段映射、
判定优先级以 [SSE 协议](./qa-stream-protocol.md) 为准。程序分别区分缺少指代、
定向来源不可用、检索为空、模型证据不足和引用异常；引用异常时不接受模型的临时回答。
模型已完成的拒答保留 usage；未调用模型的拒答存 0 token，修复此前 SSE 返回 0、
历史落库 NULL 的不一致。三类前置拒答结算也检查取消信号。

未知 ID、伪造引用、合法与非法混合引用、无必需引用、跨送模片段拼接继续拒答。
来源在最终结算前下架、更新版本或改变原文时继续复核并拒答，清空引用且不增加成功计数。
这些检查验证来源身份、逐字匹配和当前可用性，不能独立验证每个事实的语义正确性；
`refused` 和 `evidence_supported` 模型声明仍保留。

供应商失败、不完整流与无效结果仍走 error/failed；超时走 error/timed_out，
取消走 cancelled/failed，均不写入证据拒答原因或增加成功计数。配额耗尽沿用原有
refused 状态和提示，证据原因列为 NULL。只有最终成功按上海完成日期原子计数。
客户端丢弃失败、取消及异常 EOF 的临时增量。诊断仅增加固定 stage/reason，使用
数据库配置快照；关闭或缺省时静默，不记录问题、文章、回答、密钥和完整推理。

### 全题集覆盖

自动化材料与 provider 响应均为确定性夹具；以下每行都在本轮完整测试中执行。

| 规格场景 | 实际自动化证据与边界 |
| --- | --- |
| 文章页首问总结，再追问“没理解，再解释一下” | question-input、文章入口/页面、service 和 repository 验证稳定 ID、直接读取当前原文、成功历史及范围优先 |
| 刷新继续、另一会话/管理员 | repository 的 fresh getSession、范围清除/所有权、成功历史查询及 UI 重读验证隔离；拒答的实时 SSE 与刷新展示验证五类提示 |
| “Docker 是什么”与“Docker 容器技术” | retrieval 固定题集与 Wiki 仓储验证大小写、问法、标题优先、多词覆盖、稳定排序和最低相关条件 |
| 文章仅标题含 Docker、无 Wiki | repository → service → 模拟 provider 验证文章兜底且短文全文送模 |
| 无范围/历史的泛指问题 | service 拒绝泛词随机选文；新增真实 repository → askStream → SSE 编码/浏览器解码 → getSession 验证 missing_reference 持久化一致 |
| Wiki 来源失效或材料不支持主题 | Wiki 仓储过滤失效来源，service 验证文章兜底；模型证据声明不足时拒答，Wiki 正文不独立成为事实证据；文本匹配不承诺语义理解 |
| Redis 后问 Docker、定向会话换题 | service 验证明确新技术名优先，定向拒答给出显式切换建议；repository/UI 验证清除范围保留消息 |
| 短文、长文、多候选与预算 | retrieval/service 验证全文、多段逐字边界、去重、数量/单篇/总字符、历史及输入 token 估算；跨片段引用返回 invalid_citation |
| 历史来源下架、删除、更新或生成中变化 | repository/service 验证当前版本重读、失效历史不作新证据、引用快照保留和结算复核 |
| 模型拒答、未知 ID、伪造引用、供应商失败 | 新增真实仓储/SSE/历史矩阵验证原因、中文最终回答、usage、清空引用与失败终态；仅成功耗配额，后续合法成功达到上限后才出现配额拒答 |

权限和运行边界还由现有 routes、settings、provider/stream 用例回归：active admin、
首次改密、所有权、模型 allowlist、问题长度、部署关闭门槛、排队时间、取消/超时、
不重试、严格完整流与诊断脱敏。原生 PostgreSQL 的多连接队列/配额锁行为单列待验，
PGlite 的单连接事务串行化不作为此项通过依据。

### 迁移与发布准备

- 新增 `0025_qa_refusal_reasons.sql`，仅给消息增加可空允许列表列 `refusal_reason`。旧成功、拒答消息均保留 NULL，不根据旧文案猜原因；原问题、回答、引用、配额与设置原样保留。
- 迁移测试从空库与 0018—0025 前的八种边界升级，比较旧会话/成功及拒答消息/引用/配额，验证默认 NULL 和非法原因拒绝。没有修改任何旧迁移。
- 本组前置迁移 0022（会话文章范围）、0023（文章及整体输入预算）、0024（历史预算）随现有 `npm run db:migrate` 顺序应用；具体默认值及上下限见 Issues 01—03。迁移均未在应用现有数据库执行。
- 发布目标应先完成备份并在目标兼容数据库演练全部未应用迁移，再启动新代码；新代码读取新增列，不能先于迁移运行。回退旧代码可保留该可空列。任何迁移或本地测试均不表示可以打开正式问答开关。

### 本轮验证

运行环境为工作区 Node.js v24.22.3。系统 Node v16.20.2 不满足项目 engines，
曾导致 Vitest 无法导入 `node:util.styleText`；指定工作区 Node 后运行下列验证。

| 验证 | 实际结果 |
| --- | --- |
| TDD 红测 | 服务原因码断言失败后实现；中文提示断言失败后实现；真实仓储/SSE 发现 0/NULL usage 不一致后修复；诊断与客户端成功事件原因过滤先失败后修复 |
| `npm test` | 63 个测试文件通过、1 个跳过；433 passed、4 skipped，共 437 项 |
| 迁移补充回归 | `lib/qa/migrations.test.ts` 9 项通过，含旧拒答记录与新增列允许列表 |
| 最终服务/客户端回归 | `lib/qa/service.test.ts`、`lib/qa/client-stream.test.ts` 共 37 项通过，含跨片段原因断言与日志缺省关闭 |
| `npm run lint` | 通过 |
| `npm run typecheck` | 通过；首次检查发现新增日志函数未兼容可缺省开关，修复为默认关闭后通过 |
| `npm run build` | 通过，生产编译、TypeScript 检查及 21 个静态页面生成完成 |
| `git diff --check` | 通过，无空白错误 |
| 原生 PostgreSQL | 未配置 `QA_TEST_DATABASE_URL`，4 项按设计 skipped；未使用应用 `DATABASE_URL`，本轮没有建立验收 schema |

### 人工待验

- 在政策核验记录及启用门槛满足的合法环境，以站内实际文章/Wiki 执行上方全部题集，逐项核对解释质量、引用对事实的语义支持、换题/追问及拒答建议。模拟回答不能替代真实模型准确性验收。
- 在显式配置的本地独立 `QA_TEST_DATABASE_URL` 执行 `lib/qa/postgres-acceptance.test.ts` 的 4 项多连接用例，并确认 `qa_acceptance_*` 临时 schema 清理为 0；本轮无连接配置，不能沿用 12 月 5 日的通过结果替代新代码验证。
- 在目标环境验证迁移顺序/旧数据保留、权限三角色（未登录/reader/admin）、会话刷新与隔离、SSE 代理缓冲和断线取消、超时、来源生成中变化、成功配额并发结算、数据库诊断开关及脱敏。
- 正式启用与部署继续由负责人另行操作；本任务未进行这些操作，未宣称生产或准确率验收通过。

## Issue 03：上下文问题后续修复（2026-12-08）

完成 Issue 03 后的复核发现文章定向长文追问会以“再解释一下”重新选段，空检索词令证据退回文章开头；历史 `changed`/`unavailable` 引用虽标记失效，quote 仍会进入模型请求。此次仅修改 `lib/qa/service.ts`、`lib/qa/retrieval.ts`、`lib/qa/deepseek.ts`、对应 service/retrieval/provider 测试及 Issue 03/本验收记录。

- 文章定向会话每轮重新读取当前有效文章版本。当前问题为追问且没有有效检索词时，服务端从最近成功问答向更早记录回溯，选取最近一条含有效检索词的问题作为 evidence query，再在当前版本正文重新选择片段。检索规范化会去掉“没理解”“再解释”等追问套话，避免残留泛词。明确新主题仍使用当前问题。
- 找不到任何有效历史主题问题时，限定在绑定文章正文上用确定性的 `selectArticleEvidence` 回退；它按固定正文顺序选择片段，不调用 Wiki 或全库文章检索。范围来源不可用仍以 `scoped_source_unavailable` 拒答。
- 历史问题和回答继续作为指代背景。只有 availability 明确为 `current` 的历史引用保留引用元数据与 quote；`changed`、`unavailable` 和 availability 缺失的引用不进入 conversationHistory。DeepSeek 请求序列化再次执行 current 过滤。
- 指代追问将历史引用文章 ID 交给 `findCurrentSourcesForHistory`，只把可重新获取的当前有效版本加入本轮 sources。下架、删除或无有效版本的文章从本轮证据移除；旧引用 quote 不作为替代证据。当前事实仍依赖本轮来源及最终引用校验。

新增测试覆盖文章中间章节追问、版本更新后重选当前正文、追问套话无检索词、无有效历史主题时的稳定范围内回退、current/changed/unavailable/缺失状态混合引用、历史问答背景保留、`findCurrentSourcesForHistory` 当前来源重读、失效来源缺失时拒答，以及 provider 请求体中不含失效或未知状态 quote。

| 验证 | 结果 |
| --- | --- |
| TDD 红测 | `npm test -- --run lib/qa/service.test.ts lib/qa/deepseek.test.ts` 首次运行 4 项新断言失败，分别暴露旧开头片段与失效 quote 进入请求；修复后聚焦回归通过 |
| 聚焦回归 | service、DeepSeek provider、retrieval、repository 共 4 个测试文件，87 项通过 |
| `npm test` | 63 个测试文件通过、1 个跳过；438 passed、4 skipped |
| `npm run lint` | 通过 |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过，生产编译、TypeScript 检查和 21 个静态页面生成完成 |
| `git diff --check` | 通过 |

尚未执行的验收项：

- 原生 PostgreSQL 多连接队列/配额验收；完整测试中的 4 项数据库专用用例按配置跳过。
- 真实 DeepSeek 回答质量和语义引用支持人工验收；本任务没有调用真实供应商。
- 目标环境迁移、权限、会话隔离、SSE 缓冲/断线取消、超时、来源变化及并发结算人工验收。
- 正式启用与部署仍由负责人另行操作；本任务未部署、未修改问答启用开关。
