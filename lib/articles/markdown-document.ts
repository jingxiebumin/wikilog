import type { ArticleBlock } from "@/lib/content";
import type { RichTextBlock, RichTextDocument, RichTextInline, RichTextMark } from "./rich-text";

function inlineContent(source: string): RichTextInline[] {
  const pattern = /(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|`[^`]+`|\*[^*\n]+\*|_[^_\n]+_|\[[^\]]+\]\(https:\/\/[^\s)]+\))/g;
  const result: RichTextInline[] = [];
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) result.push({ type: "text", text: source.slice(cursor, index) });
    const token = match[0];
    const link = /^\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/.exec(token);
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
  return result.length ? result : [{ type: "text", text: source || " " }];
}

export function markdownToRichText(markdown: string): RichTextDocument {
  const blocks: RichTextBlock[] = [];
  const lines = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  let paragraph: string[] = [];
  let list: string[] = [];
  let listType: "bulletList" | "orderedList" | undefined;
  let code: string[] = [];
  let codeLanguage = "text";
  let inCode = false;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", content: inlineContent(paragraph.join(" ").trim()) });
    paragraph = [];
  };
  const flushList = () => {
    if (list.length && listType) blocks.push({ type: listType, items: list.map((item) => ({ content: inlineContent(item) })) });
    list = [];
    listType = undefined;
  };

  for (const line of lines) {
    const text = line.trim();
    const fence = /^```([\w-]*)\s*$/.exec(text);
    if (fence) {
      flushParagraph();
      flushList();
      if (inCode) blocks.push({ type: "codeBlock", language: codeLanguage, code: code.join("\n") });
      else codeLanguage = fence[1] || "text";
      code = [];
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      code.push(line);
      continue;
    }
    if (!text) {
      flushParagraph();
      flushList();
      continue;
    }

    const image = /^!\[([^\]]+)\]\((https:\/\/[^\s)]+|\/api\/article-images\/[^\s)]+)\)$/.exec(text);
    if (image) {
      flushParagraph();
      flushList();
      const managed = /^\/api\/article-images\/([0-9a-f-]+\.(?:jpg|png|webp))$/i.exec(image[2]);
      blocks.push(managed
        ? { type: "image", source: { kind: "managed", key: managed[1] }, alt: image[1] }
        : { type: "image", source: { kind: "external", url: image[2] }, alt: image[1] });
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(text);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3, content: inlineContent(heading[2]) });
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(text);
    if (quote) {
      flushParagraph();
      flushList();
      blocks.push({ type: "blockquote", content: [{ type: "paragraph", content: inlineContent(quote[1]) }] });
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

  flushParagraph();
  flushList();
  if (inCode) blocks.push({ type: "codeBlock", language: codeLanguage, code: code.join("\n") });
  return { version: 1, blocks: blocks.length ? blocks : [{ type: "paragraph", content: [{ type: "text", text: " " }] }] };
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
      else if (mark === "code") text = `\`${item.text.replace(/`/g, "\\`")}\``;
      else text = `[${text}](${mark.href})`;
    }
    return text;
  }).join("");
}

function richBlockToMarkdown(block: RichTextBlock): string {
  if (block.type === "paragraph") return inlineToMarkdown(block.content);
  if (block.type === "heading") return `${"#".repeat(block.level)} ${inlineToMarkdown(block.content)}`;
  if (block.type === "bulletList" || block.type === "orderedList") {
    return block.items.map((item, index) => `${block.type === "bulletList" ? "-" : `${index + 1}.`} ${inlineToMarkdown(item.content)}`).join("\n");
  }
  if (block.type === "blockquote") return block.content.map(richBlockToMarkdown).join("\n").split("\n").map((line) => `> ${line}`).join("\n");
  if (block.type === "codeBlock") return `\`\`\`${block.language ?? ""}\n${block.code}\n\`\`\``;
  const src = block.source.kind === "managed" ? `/api/article-images/${encodeURIComponent(block.source.key)}` : block.source.url;
  return `![${block.alt}](${src})`;
}

function legacyBlockToMarkdown(block: ArticleBlock): string {
  if (block.type === "paragraph") return escapeMarkdownText(block.text);
  if (block.type === "heading") return `${"#".repeat(block.level ?? 2)} ${escapeMarkdownText(block.text)}`;
  if (block.type === "list") return block.items.map((item) => `- ${escapeMarkdownText(item)}`).join("\n");
  if (block.type === "code") return `\`\`\`${block.language}\n${block.code}\n\`\`\``;
  return `![${block.alt}](${block.src})`;
}

export function articleContentToMarkdown(content: RichTextDocument | ArticleBlock[]): string {
  const legacy = Array.isArray(content);
  const blocks = legacy ? content.map(legacyBlockToMarkdown) : content.blocks.map(richBlockToMarkdown);
  return blocks.join("\n\n");
}
