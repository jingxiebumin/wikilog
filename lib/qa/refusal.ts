export type QaRefusalReason = "missing_reference" | "scoped_source_unavailable" | "no_retrieval_results" | "insufficient_evidence" | "invalid_citation";

export const QA_REFUSAL_REASON_TEXT: Record<QaRefusalReason, string> = {
  missing_reference: "请补充所指文章或主题。",
  scoped_source_unavailable: "当前范围来源不可用，请切换为主题问答。",
  no_retrieval_results: "未检索到相关已发布文章，请补充更明确的主题。",
  insufficient_evidence: "模型判断现有文章证据不足，请换个问法或补充主题。",
  invalid_citation: "引用校验未通过，请重新提问。",
};

export function isQaRefusalReason(value: unknown): value is QaRefusalReason {
  return typeof value === "string" && Object.hasOwn(QA_REFUSAL_REASON_TEXT, value);
}
