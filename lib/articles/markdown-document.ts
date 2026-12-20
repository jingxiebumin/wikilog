import type { ArticleBlock } from "@/lib/content";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Nodes } from "mdast";
import type { RichTextBlock, RichTextDocument, RichTextInline, RichTextMark, RichTextTableAlignment } from "./rich-text";

export class MarkdownSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarkdownSyntaxError";
  }
}

function inlineContent(source: string): RichTextInline[] {
  const pattern = /(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|`[^`]+`|\*[^*\n]+\*|_[^_\n]+_|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
  const result: RichTextInline[] = [];
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) result.push({ type: "text", text: source.slice(cursor, index) });
    const token = match[0];
    const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
    if (link) result.push({ type: "text", text: link[1], marks: [{ type: "link", href: link[2] }] });
    else {
      const mark: RichTextMark = token.startsWith("**") || token.startsWith("__") ? "bold"
        : token.startsWith("~~") ? "strike"
          : token.startsWith("`") ? "code" : "italic";
      const edge = mark === "bold" || mark === "strike" ? 2 : 1;
      result.push({ type: "text", text: token.slice(edge, -edge), marks: [mark] });
    }
    cursor = index + token.length;
  }
  if (cursor < source.length) result.push({ type: "text", text: source.slice(cursor) });
  return result;
}

function splitTableRow(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let escaped = false;
  const row = line.trim();
  for (const char of row) {
    if (escaped) {
      cell += char === "|" || char === "\\" ? char : `\\${char}`;
      escaped = false;
    } else if (char === "\\") {
      escaped = true;
    } else if (char === "|") {
      cells.push(cell.trim());
      cell = "";
    } else cell += char;
  }
  if (escaped) cell += "\\";
  cells.push(cell.trim());
  if (row.startsWith("|")) cells.shift();
  if (row.endsWith("|") && cells[cells.length - 1] === "") cells.pop();
  return cells;
}

function tableAlignment(cell: string): RichTextTableAlignment {
  if (cell.startsWith(":") && cell.endsWith(":")) return "center";
  if (cell.startsWith(":")) return "left";
  if (cell.endsWith(":")) return "right";
  return null;
}

function parseTableHeader(header: string, delimiter: string) {
  if (!header.includes("|")) return undefined;
  const headers = splitTableRow(header);
  const separators = splitTableRow(delimiter);
  if (!headers.some(Boolean) || headers.length !== separators.length || !separators.every((cell) => /^:?-{3,}:?$/.test(cell))) return undefined;
  return { headers: headers.map(inlineContent), alignments: separators.map(tableAlignment) };
}

export function markdownToRichText(markdown: string, options: { allowUnclosedCode?: boolean } = {}): RichTextDocument {
  const blocks: RichTextBlock[] = [];
  const lines = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  let paragraph: string[] = [];
  let list: string[] = [];
  let listType: "bulletList" | "orderedList" | undefined;
  let code: string[] = [];
  let codeLanguage = "text";
  let codeFence = "";
  let codeStartLine = 0;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", content: inlineContent(paragraph.join(" ").trim()) });
    paragraph = [];
  };
  const flushList = () => {
    if (list.length && listType) blocks.push({ type: listType, items: list.map((item) => ({ content: inlineContent(item) })) });
    list = [];
    listType = undefined;
  };
  const flushAll = () => { flushParagraph(); flushList(); };

  // Frontmatter stays in source_mdx. Article metadata comes from the form.
  let firstBodyLine = 0;
  if (lines[0] === "---") {
    const end = lines.findIndex((line, index) => index > 0 && line === "---");
    if (end > 1 && /^[A-Za-z_][\w-]*\s*:/.test(lines[1])) firstBodyLine = end + 1;
  }

  for (let lineIndex = firstBodyLine; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const text = line.trim();
    if (codeFence) {
      const closing = /^(`{3,}|~{3,})\s*$/.exec(text);
      if (closing && closing[1][0] === codeFence[0] && closing[1].length >= codeFence.length) {
        blocks.push({ type: "codeBlock", language: codeLanguage, code: code.join("\n") });
        codeFence = "";
        code = [];
      } else code.push(line);
      continue;
    }
    const fence = /^(`{3,}|~{3,})([A-Za-z0-9_+#.-]*)\s*$/.exec(text);
    if (fence) {
      flushAll();
      codeFence = fence[1];
      codeLanguage = fence[2] || "text";
      codeStartLine = lineIndex + 1;
      continue;
    }
    if (!text) { flushAll(); continue; }

    const table = parseTableHeader(text, lines[lineIndex + 1] ?? "");
    if (table) {
      flushAll();
      const rows: RichTextInline[][][] = [];
      let next = lineIndex + 2;
      while (next < lines.length && lines[next].trim() && lines[next].includes("|")) {
        const cells = splitTableRow(lines[next]);
        rows.push(table.headers.map((_, index) => inlineContent(cells[index] ?? "")));
        next += 1;
      }
      blocks.push({ type: "table", ...table, rows });
      lineIndex = next - 1;
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(text)) {
      flushAll();
      blocks.push({ type: "horizontalRule" });
      continue;
    }
    const image = /^!\[([^\]]+)\]\((https:\/\/[^\s)]+|\/api\/article-images\/[^\s)]+)\)$/.exec(text);
    if (image) {
      flushAll();
      const managed = /^\/api\/article-images\/([0-9a-f-]+\.(?:jpg|png|webp))$/i.exec(image[2]);
      blocks.push(managed
        ? { type: "image", source: { kind: "managed", key: managed[1] }, alt: image[1] }
        : { type: "image", source: { kind: "external", url: image[2] }, alt: image[1] });
      continue;
    }
    const heading = /^(#{1,4})\s+(.+)$/.exec(text);
    if (heading) {
      flushAll();
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3 | 4, content: inlineContent(heading[2]) });
      continue;
    }
    if (/^>/.test(text)) {
      flushAll();
      const quoteBlocks: RichTextBlock[] = [];
      let quoteParagraph: string[] = [];
      const flushQuoteParagraph = () => {
        if (quoteParagraph.length) quoteBlocks.push({ type: "paragraph", content: inlineContent(quoteParagraph.join(" ")) });
        quoteParagraph = [];
      };
      while (lineIndex < lines.length && /^>/.test(lines[lineIndex].trim())) {
        const quoteLine = lines[lineIndex].trim().replace(/^>\s?/, "");
        if (quoteLine.trim()) quoteParagraph.push(quoteLine);
        else flushQuoteParagraph();
        lineIndex += 1;
      }
      flushQuoteParagraph();
      if (quoteBlocks.length) blocks.push({ type: "blockquote", content: quoteBlocks });
      lineIndex -= 1;
      continue;
    }
    const ordered = /^\d+[.)]\s+(.+)$/.exec(text);
    const bullet = /^[-*+]\s+(.+)$/.exec(text);
    const nextListType = ordered ? "orderedList" : bullet ? "bulletList" : undefined;
    if (nextListType) {
      flushParagraph();
      if (listType && listType !== nextListType) flushList();
      listType = nextListType;
      list.push((ordered ?? bullet)![1]);
      continue;
    }
    flushList();
    paragraph.push(text);
  }
  if (codeFence) {
    if (!options.allowUnclosedCode) throw new MarkdownSyntaxError(`代码块未闭合（起始于第 ${codeStartLine} 行）。`);
    blocks.push({ type: "codeBlock", language: codeLanguage, code: code.join("\n") });
  }
  flushAll();
  return { version: 1, blocks: blocks.length ? blocks : [{ type: "paragraph", content: [] }] };
}

function escapeMarkdownText(value: string): string {
  return value.replace(/([\\`*_{}\[\]<>])/g, "\\$1");
}

function inlineToMarkdown(items: RichTextInline[]): string {
  return items.map((item) => {
    let text = escapeMarkdownText(item.text);
    for (const mark of item.marks ?? []) {
      if (mark === "bold") text = `**${text}**`;
      else if (mark === "italic") text = `*${text}*`;
      else if (mark === "strike") text = `~~${text}~~`;
      else if (mark === "code") text = "`" + item.text.replace(/`/g, "\\`") + "`";
      else text = `[${text}](${mark.href})`;
    }
    return text;
  }).join("");
}

function tableCellToMarkdown(cell: RichTextInline[]): string {
  return inlineToMarkdown(cell).replace(/\|/g, "\\|");
}

function richBlockToMarkdown(block: RichTextBlock): string {
  if (block.type === "paragraph") return inlineToMarkdown(block.content);
  if (block.type === "heading") return `${"#".repeat(block.level)} ${inlineToMarkdown(block.content)}`;
  if (block.type === "bulletList" || block.type === "orderedList") {
    return block.items.map((item, index) => `${block.type === "bulletList" ? "-" : `${index + 1}.`} ${inlineToMarkdown(item.content)}`).join("\n");
  }
  if (block.type === "blockquote") return block.content.map(richBlockToMarkdown).join("\n\n").split("\n").map((line) => `> ${line}`).join("\n");
  if (block.type === "codeBlock") {
    const longestFence = Math.max(2, ...(block.code.match(/`+/g) ?? []).map((value) => value.length));
    const fence = "`".repeat(longestFence + 1);
    return `${fence}${block.language ?? ""}\n${block.code}\n${fence}`;
  }
  if (block.type === "horizontalRule") return "---";
  if (block.type === "table") {
    const markers = block.alignments.map((alignment) => alignment === "left" ? ":---" : alignment === "right" ? "---:" : alignment === "center" ? ":---:" : "---");
    return [
      `| ${block.headers.map(tableCellToMarkdown).join(" | ")} |`,
      `| ${markers.join(" | ")} |`,
      ...block.rows.map((row) => `| ${row.map(tableCellToMarkdown).join(" | ")} |`),
    ].join("\n");
  }
  const src = block.source.kind === "managed" ? `/api/article-images/${encodeURIComponent(block.source.key)}` : block.source.url;
  return `![${block.alt}](${src})`;
}

function legacyBlockToMarkdown(block: ArticleBlock): string {
  if (block.type === "paragraph") return escapeMarkdownText(block.text);
  if (block.type === "heading") return `${"#".repeat(block.level ?? 2)} ${escapeMarkdownText(block.text)}`;
  if (block.type === "list") return block.items.map((item) => `- ${escapeMarkdownText(item)}`).join("\n");
  if (block.type === "code") return richBlockToMarkdown({ type: "codeBlock", language: block.language, code: block.code });
  return `![${block.alt}](${block.src})`;
}

export function articleContentToMarkdown(content: RichTextDocument | ArticleBlock[]): string {
  const blocks = Array.isArray(content) ? content.map(legacyBlockToMarkdown) : content.blocks.map(richBlockToMarkdown);
  return blocks.join("\n\n");
}

export function markdownForClipboard(markdown: string, origin: string): string {
  const images: Nodes[] = [];
  const definitions: Nodes[] = [];
  const imageReferences = new Set<string>();
  const visit = (node: Nodes) => {
    if (node.type === "image") images.push(node);
    if (node.type === "definition") definitions.push(node);
    if (node.type === "imageReference") imageReferences.add(node.identifier);
    if ("children" in node) node.children.forEach(visit);
  };
  visit(fromMarkdown(markdown));
  const destinations = [...images, ...definitions.filter((node) => node.type === "definition" && imageReferences.has(node.identifier))];
  // Replace source ranges backwards so all other Markdown, including code, stays exact.
  let result = markdown;
  for (const node of destinations.sort((left, right) => (right.position?.start.offset ?? 0) - (left.position?.start.offset ?? 0))) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) continue;
    const destination = node.type === "image" ? /(\]\(\s*<?)(\/(?!\/)[^\s)>]+|\.{1,2}\/[^\s)>]+)/ : /(\]:\s*<?)(\/(?!\/)[^\s>]+|\.{1,2}\/[^\s>]+)/;
    const replacement = markdown.slice(start, end).replace(destination,
      (_, prefix: string, src: string) => prefix + new URL(src, origin).href);
    result = result.slice(0, start) + replacement + result.slice(end);
  }
  return result;
}
