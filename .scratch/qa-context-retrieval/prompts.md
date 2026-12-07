# 分步实施提示词

每个代码块用于一个新对话，按 01 → 02 → 03 → 04 顺序执行。沿用同一仓库及前一步提交，不需要另建分支或另开 worktree。下面的技能是新对话的执行指令，本次文档提交未执行 TDD 或功能验收。

## 第一步：文章定向问答

```text
请在 wikilog 仓库实现 .scratch/qa-context-retrieval/issues/01-article-scope.md，只完成本任务。
先读 AGENTS.md、GLOSSARY.md、docs/adr/0003-validate-llm-wiki-before-adoption.md、.scratch/qa-context-retrieval/spec.md 和本任务，核对当前代码及 git status。
使用 mattpocock-skills:tdd，针对文章绑定、失效来源和会话隔离的真实调用路径先写失败测试，再实现。需要设计服务接口时使用 mattpocock-skills:codebase-design；更新实施记录时使用 mattpocock-skills:writing-for-agents。
实现文章页传递稳定文章 ID、服务端持久化范围、按 ID 读取有效原文、范围展示与显式切换，兼容旧会话及历史数据。此步沿用现有原文上限，不提前实现全文预算和多轮历史。
依照任务完成条件验证，运行 npm test 及相关检查。更新本任务 Implementation 和验收记录，不将后续任务标完成。完成后本地提交，提交信息使用 feat: 或 fix: 加中文；不推送、不部署、不修改正式启用开关。最后报告提交号、测试、迁移影响和待办。
```

## 第二步：主题检索和原文预算

```text
请在 wikilog 仓库实现 .scratch/qa-context-retrieval/issues/02-retrieval-context.md，只完成本任务。
先读 AGENTS.md、GLOSSARY.md、docs/adr/0003-validate-llm-wiki-before-adoption.md、.scratch/qa-context-retrieval/spec.md 及 Issues 01、02，检查 Issue 01 的实现、测试和提交。前置未完成时先报告缺口，不跳过依赖；已满足则直接工作。
使用 mattpocock-skills:tdd，先用固定中文/英文题集验证真实仓储和服务路径；使用 mattpocock-skills:codebase-design 组织规范化、排序及上下文预算接口。更新记录时使用 mattpocock-skills:writing-for-agents。
把 Wiki 完整问题包含匹配改为可测试的主题相关排序，保留文章兜底；关联有效文章可直接成为候选。按规格实现短文章全文、长文章多片段、原文去重、字符及整体上下文预算、新设置兼容迁移与后台说明。此步不加入历史对话，不新增向量数据库或检索模型调用。
依照任务完成条件验证，运行 npm test 及相关检查，记录匹配规则与预算参数。更新本任务 Implementation 和验收记录，本地以 feat:/fix: 加中文提交，不推送、不部署、不修改正式启用开关。最后报告提交号、验证、迁移影响和待办。
```

## 第三步：多轮追问

```text
请在 wikilog 仓库实现 .scratch/qa-context-retrieval/issues/03-conversation-history.md，只完成本任务。
先读 AGENTS.md、GLOSSARY.md、docs/adr/0003-validate-llm-wiki-before-adoption.md、.scratch/qa-context-retrieval/spec.md 及 Issues 01—03，核对前两步实现与 git status。依赖有缺口先报告，已满足则直接工作。
使用 mattpocock-skills:tdd，为“首问文章总结→没理解再解释一下”、明确换题、失效历史来源、并发顺序和跨会话隔离建立真实服务到 provider 的回归测试。需要调整上下文接口时使用 mattpocock-skills:codebase-design，更新记录时使用 mattpocock-skills:writing-for-agents。
按规格从服务端取有限成功历史，解析指代与主题切换，重新验证当前原文，接入历史和整体预算。历史回答仅作理解上下文，事实仍须由本轮有效文章支持；保留文章定向范围、标题生成、SSE、引用与配额边界。
依照任务完成条件验证，运行 npm test 及相关检查。更新本任务 Implementation 和验收记录，本地以 feat:/fix: 加中文提交，不推送、不部署、不修改正式启用开关。最后报告提交号、验证结果和待办。
```

## 第四步：拒答原因与整体验收

```text
请在 wikilog 仓库实现 .scratch/qa-context-retrieval/issues/04-refusal-acceptance.md，只完成本任务并回归这组需求。
先读 AGENTS.md、GLOSSARY.md、docs/adr/0003-validate-llm-wiki-before-adoption.md、.scratch/qa-context-retrieval/spec.md、Issues 01—04 和 docs/qa-acceptance.md，核对前三步实际实现。依赖有缺口先报告，已满足则直接工作。
使用 mattpocock-skills:tdd，验证拒答原因的服务端持久化、SSE 和历史展示，以及保留的权限/配额/来源结算规则。更新文档时使用 mattpocock-skills:writing-for-agents；如需改变已接受 ADR 的业务决定，使用 mattpocock-skills:domain-modeling 记录变更，不静默覆盖。
区分缺少指代、来源不可用、检索为空、模型证据不足与引用异常；保留供应商失败/超时/取消通道及严格引用校验。按规格全题集回归，运行 npm test、npm run lint、npm run typecheck、npm run build。
在 docs/qa-acceptance.md 追加实际结果、迁移说明及真实模型/目标环境待验项，更新本任务和相关文档的实际完成状态。未经实际验证不宣称生产或准确率验收通过。本地以 feat:/fix: 加中文提交，不推送、不部署、不修改正式启用开关。最后报告提交号、各项验证结果和需要人工完成的场景。
```
