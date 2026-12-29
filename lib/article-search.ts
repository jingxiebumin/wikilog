import type { Article, ArticleSearch, SearchResult, SearchHighlight } from "@/lib/content";

function termPattern(term: string): RegExp {
  const literal = term.replace(/[.*+?$^{}()|[\]\\]/g, "\\$&");
  const pattern = /^[A-Za-z0-9]+$/.test(term)
    ? `(?<![A-Za-z0-9])${literal}(?![A-Za-z0-9])`
    : literal;
  return new RegExp(pattern, "i");
}

function highlights(text: string, patterns: RegExp[], start = 0, end = text.length, offset = 0): SearchHighlight[] {
  const ranges = patterns.flatMap((pattern) => {
    // Keep the original surrounding characters available for word boundary checks.
    const global = new RegExp(pattern, "gi");
    global.lastIndex = start;
    const matches: SearchHighlight[] = [];
    for (let match = global.exec(text); match && match.index < end; match = global.exec(text)) {
      const matchEnd = match.index + match[0].length;
      if (matchEnd <= end) matches.push({ start: match.index - start + offset, end: matchEnd - start + offset });
    }
    return matches;
  }).sort((left, right) => left.start - right.start);

  const merged: SearchHighlight[] = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.start < previous.end) previous.end = Math.max(previous.end, range.end);
    else merged.push(range);
  }
  return merged;
}

function excerpt(body: string, match: RegExpExecArray, patterns: RegExp[]) {
  let start = Math.max(0, match.index - 40);
  let end = Math.min(body.length, match.index + match[0].length + 40);
  // Avoid splitting a surrogate pair at either edge of the excerpt.
  if (/[\uDC00-\uDFFF]/.test(body.charAt(start))) start -= 1;
  if (/[\uDC00-\uDFFF]/.test(body.charAt(end))) end += 1;
  const prefix = start > 0 ? "…" : "";
  const suffix = end < body.length ? "…" : "";
  const slice = body.slice(start, end);
  const text = slice.trim();
  start += slice.length - slice.trimStart().length;
  return {
    snippet: prefix + text + suffix,
    snippetHighlights: highlights(body, patterns, start, start + text.length, prefix.length),
  };
}

export function matchArticles(entries: { article: Article; body: string }[], query: string): ArticleSearch {
  if (!query.trim()) return { results: [], relaxed: false };
  const patterns = query.trim().split(/\s+/).map(termPattern);
  const allTerms: SearchResult[] = [];
  const anyTerm: SearchResult[] = [];
  for (const { article, body } of entries) {
    const matches = patterns.map((pattern) => ({ title: pattern.test(article.title), body: pattern.exec(body) }));
    const titleMatch = matches.some((match) => match.title);
    const [bodyMatch] = matches.flatMap(({ body }) => body ? [body] : [])
      .sort((left, right) => left.index - right.index || right[0].length - left[0].length);
    if (!titleMatch && !bodyMatch) continue;

    const summary = bodyMatch ? excerpt(body, bodyMatch, patterns) : {
      snippet: article.summary,
      snippetHighlights: highlights(article.summary, patterns),
    };
    const result: SearchResult = {
      article,
      matchType: titleMatch ? "title" : "body",
      titleHighlights: titleMatch ? highlights(article.title, patterns) : [],
      snippetKind: bodyMatch ? "body" : "summary",
      ...summary,
    };
    if (matches.every((match) => match.title || match.body)) allTerms.push(result);
    else anyTerm.push(result);
  }

  const relaxed = allTerms.length === 0 && patterns.length > 1;
  const results = (relaxed ? anyTerm : allTerms).sort((left, right) => {
    if (left.matchType !== right.matchType) return left.matchType === "title" ? -1 : 1;
    return right.article.publishedAt.localeCompare(left.article.publishedAt);
  });
  return { results, relaxed };
}
