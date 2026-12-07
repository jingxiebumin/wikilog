/** Titles are plain, single-line labels. Invalid model metadata must not reject an answer. */
export function normalizeQaSessionTitle(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const title = value.trim().replace(/^标题[：:]\s*/u, "").replace(/^["“「『]+|["”」』]+$/gu, "").trim();
  if (!title || Array.from(title).length > 24 || /[\p{Cc}\p{Cf}<>`#*\[\]{}]/u.test(title)) return undefined;
  return title;
}

export function fallbackQaSessionTitle(question: string): string {
  const summary = question.trim().replace(/^请基于《([^》]+)》的原文回答[：:]\s*/u, "$1：")
    .replace(/\s+/gu, " ").replace(/[：:]$/u, "");
  return Array.from(summary || "新问答").slice(0, 24).join("");
}
