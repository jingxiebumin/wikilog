# Issue 04：区分拒答原因并完成整体回归

Status: completed
Type: task
Blocked by: 01, 02, 03
Implementation: completed
Acceptance: automated-completed; real-model-and-target-environment-pending

## 范围

实现 [规格第 5 节](../spec.md#5-拒答来源与运行边界)，用第 6 节全部场景回归。安全原因码在存储、SSE、客户端展示和历史读取保持一致，保留现有业务及来源校验。

先检查 `lib/qa/service.ts`、`lib/qa/sse.ts`、客户端 SSE 解析、模型回答解析、仓储及 `components/admin-qa.tsx`。数据库需要新增字段时使用兼容迁移。

## 完成条件

- [x] 无指代、定向来源不可用、无检索结果、模型判定不足、引用校验失败分别有可验证原因与中文提示；旧记录无原因码仍可展示。
- [x] 未知 ID、伪造逐字引用和跨片段引用不被接受；不能把字符串匹配描述为独立语义事实验证。
- [x] SSE 最终事件、保存的消息、历史显示一致；供应商故障/超时/取消/不完整流保持失败语义和配额规则。
- [x] 按完整题集自动化验证权限、来源、范围切换、历史、全文/片段、预算及诊断脱敏；运行 `npm test`、lint、typecheck、build。原生 PostgreSQL 4 项因无独立连接配置跳过，待验。
- [x] 在 `docs/qa-acceptance.md` 追加本轮实际自动化结果、迁移说明与人工待验场景，保留旧报告的日期/范围；同步文档实际实现状态。
- [x] 真实 DeepSeek/目标环境尚未验证时明确标待验；不自动启用供应商、部署或宣称准确性已验收。本步 completed 仅指代码与本地自动化完成。

## Comments

2026-12-07：方案已确认，本次仅创建任务文档。

2026-12-08：核对前置 01—03 代码、迁移、测试及提交，未发现阻塞依赖；完成五类安全拒答原因的服务判定、存储、最终 SSE、客户端允许列表和实时/历史中文展示。新增 `0025_qa_refusal_reasons.sql`，旧记录原因保持 NULL；未修改旧迁移、正式开关或已接受 ADR 的业务决定。来源结算复核失败归入 invalid_citation，保留“来源文章已发生变化”提示；配额耗尽沿用旧通道及 NULL 证据原因。供应商失败、超时、取消、不完整流继续使用 failed/timed_out，不伪装成模型证据不足。

TDD 边界：服务 askStream、真实仓储 getSession、SSE 编解码/浏览器解析、管理员组件及兼容迁移。红测暴露原因字段缺失、引用异常提示混用、SSE 0 token 与历史 NULL 不一致、拒答诊断未记录及成功事件携带原因等问题，逐步修复。真实 PGlite service → SSE → getSession 矩阵验证模型证据声明、未知来源、伪造/缺失引用、生成中来源变化、供应商失败/超时/取消/不完整流与成功配额保留；原有混合来源和跨片段引用测试补充原因断言。引用匹配不作为独立语义准确性证明。

验证：工作区 Node.js v24.22.3 下 `npm test` 通过（63 passed、1 skipped 测试文件；433 passed、4 skipped 测试）；迁移补充回归 9 项、最终服务/客户端回归 37 项通过；`npm run lint`、`npm run typecheck`、`npm run build` 通过。完整题集映射、迁移步骤及实际限制见[2026-12-08 验收报告](../../../docs/qa-acceptance.md#问答上下文与拒答原因回归2026-12-08)。

人工待验：本轮未设置 `QA_TEST_DATABASE_URL`，原生 PostgreSQL 多连接配额/来源复核/取消回滚/排队历史 4 项跳过；真实模型解释质量、当前文章/Wiki 全题集及目标环境权限、SSE、迁移和运行设置待负责人验证。没有调用真实 DeepSeek、推送或部署，不宣称生产或准确率验收通过。
