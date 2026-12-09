export type RankedText = { title: string; body: string; stableKey: string };

const QUESTION_WORDS = /没理解|不理解|再解释|继续说|具体说说|什么|哪些|如何|怎么|为什么|是否|能否|请问|请|介绍|说明|描述|解释|文章|内容|这篇|一下|是什么|讲了|吗|呢/giu;

/** Deterministic lexical terms: Latin technology names stay whole; Chinese uses overlapping bigrams. */
export function normalizeRetrievalQuery(query: string): string[] {
  const normalized = query.normalize("NFKC").toLocaleLowerCase("zh-CN").replace(QUESTION_WORDS, " ");
  const terms = new Set<string>();
  for (const token of normalized.match(/[\p{Script=Han}]+|[a-z0-9]+(?:[._-][a-z0-9]+)*/giu) ?? []) {
    if (/^[\p{Script=Han}]+$/u.test(token)) {
      const chars = Array.from(token);
      if (chars.length >= 2) for (let i = 0; i + 1 < chars.length; i += 1) terms.add(chars.slice(i, i + 2).join(""));
    } else if (token.length > 1 || /^\d$/u.test(token)) terms.add(token);
  }
  return [...terms].slice(0, 24);
}

export function rankRelatedText<T extends RankedText>(items: T[], query: string): T[] {
  const terms = normalizeRetrievalQuery(query);
  if (!terms.length) return [];
  const scored = items.map((item) => {
    const title = item.title.normalize("NFKC").toLocaleLowerCase("zh-CN");
    const body = item.body.normalize("NFKC").toLocaleLowerCase("zh-CN");
    const titleHits = terms.filter((term) => title.includes(term));
    const bodyHits = terms.filter((term) => body.includes(term));
    const latinExact = terms.some((term) => /^[a-z0-9]/u.test(term) && new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}($|[^a-z0-9])`, "u").test(title + " " + body));
    const coverage = new Set([...titleHits, ...bodyHits]).size / terms.length;
    const score = titleHits.length * 5 + bodyHits.length + (titleHits.length === terms.length ? 8 : 0);
    return { item, score, coverage, latinExact, titleHits: titleHits.length };
  });
  return scored.filter(({ coverage, latinExact }) => latinExact || coverage >= (terms.length === 1 ? 0.5 : 0.34))
    .sort((a, b) => b.score - a.score || b.coverage - a.coverage || a.item.title.localeCompare(b.item.title, "zh-CN") || a.item.stableKey.localeCompare(b.item.stableKey))
    .map(({ item }) => item);
}

export type ContextArticle = { articleVersionId: string; title: string; contentText: string };

const SEPARATOR = "\n\n⟦省略的原文片段⟧\n\n";
function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n|(?<=[。！？.!?])\s*(?=[\p{Script=Han}A-Z0-9])/u).map((part) => part.trim()).filter(Boolean);
}

export function selectArticleEvidence(article: ContextArticle, query: string, options: { fullTextMaxChars: number; excerptMaxChars: number; remainingChars: number }): string {
  const text = article.contentText.trim();
  if (!text || options.remainingChars <= 0) return "";
  const cap = Math.min(options.remainingChars, options.fullTextMaxChars);
  if (text.length <= cap) return text;
  const chunks = paragraphs(text);
  const terms = normalizeRetrievalQuery(query);
  const ranked = chunks.map((chunk, index) => ({ chunk, index, score: terms.reduce((sum, term) => sum + (chunk.toLocaleLowerCase("zh-CN").includes(term) ? 1 : 0), 0) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const selected: Array<{ chunk: string; index: number }> = [];
  let used = 0;
  for (const entry of ranked) {
    if (entry.score === 0) continue;
    const chunk = entry.chunk.slice(0, options.excerptMaxChars);
    const cost = chunk.length + (selected.length ? SEPARATOR.length : 0);
    if (used + cost <= cap) { selected.push({ ...entry, chunk }); used += cost; }
  }
  for (const index of [0, chunks.length - 1]) {
    const entry = ranked.find((item) => item.index === index);
    if (!entry || selected.some((item) => item.index === index)) continue;
    const chunk = entry.chunk.slice(0, options.excerptMaxChars);
    const cost = chunk.length + (selected.length ? SEPARATOR.length : 0);
    if (used + cost <= cap) { selected.push({ ...entry, chunk }); used += cost; }
  }
  return selected.sort((a, b) => a.index - b.index).map(({ chunk }) => chunk).join(SEPARATOR) || text.slice(0, Math.min(options.excerptMaxChars, cap));
}

/** Conservative mixed-language estimate; leaves an output reserve from a 32k-token input envelope. */
export function estimateInputTokens(text: string): number {
  let tokens = 0;
  for (const char of text) tokens += /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(char) ? 1 : (char.codePointAt(0) ?? 0) > 0x7f ? 2 : 0.27;
  return Math.ceil(tokens);
}
