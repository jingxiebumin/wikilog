# Issue 01：保存文章定向问答范围

Status: ready-for-agent
Type: task
Blocked by: 无
Implementation: pending

## 范围

实现 [规格第 1 节](../spec.md#1-文章定向问答)，覆盖文章入口、输入解析、会话持久化、服务端查询、会话摘要和范围展示/切换。旧会话兼容主题问答。定向文章可以按 ID 直接读到原文，不依赖关键词检索。

先检查 `app/articles/[slug]/page.tsx`、`components/admin-qa.tsx`、`lib/qa/question-input.ts`、`lib/qa/service.ts`、`lib/qa/repository.ts` 及会话路由/迁移。实际结构以代码为准。

本步沿用现有原文长度上限；全文预算与多轮历史由后续任务完成。用户只说“再解释一下”时，本步保证来源仍是指定文章；结合上一轮回答理解指代的完整行为待 Issue 03 验收。

## 完成条件

- [ ] 稳定文章 ID 在服务端验证后绑定，刷新/重新打开可恢复，明确切换后进入主题问答。
- [ ] 下架/删除/失效来源、文章更新、旧会话、伪造 ID、越权及跨会话隔离均有真实服务/仓储路径测试。
- [ ] 兼容迁移保留历史消息、引用、配额和既有设置，不修改旧迁移文件。
- [ ] `npm test` 和相关类型/页面验证通过，记录修改、验证、迁移影响及待办；仅本步实现状态更新为 completed。

## Comments

2026-12-07：方案已确认，本次仅创建任务文档。
