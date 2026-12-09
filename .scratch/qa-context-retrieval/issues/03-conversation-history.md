# Issue 03：让连续追问使用有限历史和当前证据

Status: completed
Type: task
Blocked by: 01, 02
Implementation: completed

2026-12-08 后续修复：完成 Issue 03 验收后发现两处上下文处理遗漏，已按原范围修复并回归。文章定向会话仍在每轮读取当前有效版本正文；当前追问没有有效检索词时，从最近的成功历史向前找最近一条含有效检索词的问题，基于该查询在当前版本正文重新选择片段。检索规范化会把“没理解”“再解释”等追问套话去掉，避免残留泛词被当成主题。若历史问题均无有效检索词，则在绑定文章范围内采用 `selectArticleEvidence` 的确定性正文回退，不执行 Wiki 或全库文章检索。显式新主题仍以当前问题检索，文章下架/删除继续走 `scoped_source_unavailable`。

送往模型的历史继续保留成功问题和回答；只有状态明确为 `current` 的历史引用可携带 quote 和元数据。`changed`、`unavailable`、缺少 availability 的旧/mock 引用都不发送。指代追问仍将历史引用文章 ID 交给 `findCurrentSourcesForHistory`，重新读取当前有效发布版本；无法读取的文章不进入本轮 sources，旧 quote 不作兜底证据。DeepSeek provider 序列化处也只保留明确 current 引用，避免旧数据或其他调用方绕过 service 过滤。

新增/调整测试：长定向文章中段主题追问并在文章更新后重选当前版本段落；无有效历史主题时确定性回退且不越过文章范围；验证“没理解，再解释一下”规范化后无检索词；current/changed/unavailable/availability 缺失混合引用过滤；历史背景保留并重新获取当前文章；来源不可用时不使用旧 quote；provider 请求 JSON 不包含失效或未知状态的 quote。红测分别在 `service.test.ts`、`deepseek.test.ts` 和 `retrieval.test.ts` 的最小命令中复现，修复后通过。

## 范围

实现 [规格第 4 节](../spec.md#4-多轮对话的使用边界)，将最近成功问答用于指代与主题理解，重新获取引用文章的有效正文。接入第 3 节历史预算，并在组合历史后再次约束总输入规模。

先检查 `lib/qa/service.ts`、`lib/qa/repository.ts`、`lib/qa/deepseek.ts`、会话排序及 provider 请求测试。与 Issue 01 的范围切换、Issue 02 的候选规则协调；首问标题生成继续独立工作。

## 完成条件

- [x] 服务端按顺序取历史；当前问题不重复，无未完成、失败或其他会话消息混入；等待前序结算后读取。
- [x] “没理解，再解释一下”及指代式追问继承有效主题和文章候选；Redis 后明确问 Docker 会换题，定向会话要求显式切换。
- [x] 文章更新/下架后历史快照不能充当新证据；历史回答只作上下文，模型请求明确区分规则与材料。
- [x] 历史数量/字符上限与整体预算均生效，裁剪有稳定顺序且不会损坏证据边界。
- [x] 测试真实 askStream → provider 请求路径、队列及会话隔离；`npm test` 和相关检查通过，本步标 completed。

## Comments

2026-12-07：方案已确认，本次仅创建任务文档。

2026-12-08：完成连续追问实现。每轮在现有队列等待后按管理员、会话、当前提交序号读取最近成功消息；仓储查询在数据库限制历史轮数，只返回当前提交前的 `succeeded` 消息，并动态检查历史引用来源状态。失败、拒答、排队中、处理中、超时和其他会话消息不会进入模型历史。历史回答与引用快照作为单独的 conversationHistory 字段发送，系统提示明确其只用于指代和背景；回答事实仍必须由本轮当前有效文章逐字引用支持。

指代追问继承最近成功问题以定位主题，并把历史引用文章映射到当前发布版本，再按现有文章数量、全文/片段、总字符与整体 token 预算筛选。明确出现新英文技术名称时以当前问题检索，不强制继承之前的来源。没有可用历史或文章范围时，“再解释一下”“这篇文章讲了什么”等模糊问题会请求补充对象。定向文章继续优先；失效时仍提示显式切换。首问标题、SSE 增量、最终引用/来源复核与成功配额流程保持原路径。

设置与迁移：新增 `historyMaxTurns`（默认 6，范围 1–20）和 `historyMaxChars`（默认 8,000，范围 1,000–30,000），加入数据库迁移 `0024_qa_conversation_history.sql`、服务端设置读写/校验、后台问答设置表单及安全重置。现有文章和输入整体预算继续共享；组装时先移除最旧历史，再按既有顺序裁剪 Wiki 与文章，引用只在所选原文证据段内校验。

验收记录：TDD 先新增服务到模拟 provider 的首问/追问、明确换题、失效引用、空历史拒绝与历史预算测试；PGlite 仓储验收覆盖真实服务经仓储和 provider 的成功历史、失败轮次过滤、文章发布版本更新与跨管理员隔离。另增加原生 PostgreSQL 并发队列验收，验证前一请求完成后才为后一请求读取成功历史。provider 协议测试检查系统规则、独立历史字段与当前原文字段。迁移测试覆盖空库默认值和既有数据兼容；后台表单测试覆盖新增参数。

本次后续修复完整验证：`npm test` 通过（63 个文件通过、1 个跳过；438 passed、4 skipped）；`npm run lint`、`npm run typecheck`、`npm run build` 与 `git diff --check` 通过。原生 PostgreSQL、真实 DeepSeek 和目标环境人工验收尚未执行，见[验收报告](../../../docs/qa-acceptance.md#issue-03-上下文问题后续修复2026-12-08)。

验证：`npm test -- --maxWorkers=4` 通过（63 个测试文件通过、1 个 PostgreSQL 专用文件跳过；420 passed、4 skipped）；`npm run typecheck`、`npm run lint` 与 `git diff --check` 通过。为兼容当前 shell 的旧系统 Node，使用工作区 Node.js v24.22.3 运行；系统 Node v16.20.2 无法加载 Vitest 所需的 `node:util.styleText`。本环境未设置 `QA_TEST_DATABASE_URL`，原生 PostgreSQL 并发测试已加入但跳过；PGlite 仓储和端到端 service/provider 测试已执行。未调用真实供应商、未部署、未修改问答正式启用开关。
