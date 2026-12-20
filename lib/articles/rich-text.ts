export type RichTextMark =
  | "bold"
  | "italic"
  | "strike"
  | "code"
  | { type: "link"; href: string };

export type RichTextInline = { type: "text"; text: string; marks?: RichTextMark[] };
export type RichTextInlineContent = RichTextInline[];
export type RichTextTableAlignment = "left" | "center" | "right" | null;

export type RichTextBlock =
  | { type: "paragraph"; content: RichTextInlineContent }
  | { type: "heading"; level: 1 | 2 | 3 | 4; content: RichTextInlineContent }
  | { type: "bulletList"; items: Array<{ content: RichTextInlineContent }> }
  | { type: "orderedList"; items: Array<{ content: RichTextInlineContent }> }
  | { type: "blockquote"; content: RichTextBlock[] }
  | { type: "table"; alignments: RichTextTableAlignment[]; headers: RichTextInlineContent[]; rows: RichTextInlineContent[][] }
  | { type: "horizontalRule" }
  | { type: "codeBlock"; language?: string; code: string }
  | { type: "image"; source: { kind: "managed"; key: string } | { kind: "external"; url: string }; alt: string; caption?: string };

export type RichTextDocument = { version: 1; blocks: RichTextBlock[] };

export type RichTextProjection = {
  text: string;
  summary: string;
  readMinutes: number;
  managedImageKeys: string[];
};

export class RichTextValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RichTextValidationError";
  }
}

export type RichTextValidationOptions = {
  /** Allows already-saved external images to remain readable while callers migrate them. */
  allowLegacyExternalImages?: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fail = (message: string): never => {
  throw new RichTextValidationError(message);
};

const textValue = (value: unknown, field: string, allowMarkup = false): string => {
  if (typeof value !== "string" || value.length > 100_000 || (!allowMarkup && /<\/?[a-z][^>]*>|<!doctype|<!--/i.test(value))) {
    fail(`${field} 包含无效文本。`);
  }
  return value as string;
};

const codeValue = (value: unknown): string => {
  if (typeof value !== "string" || value.length > 100_000) fail("代码块内容无效。");
  return value as string;
};

export function normalizeRichTextDocument(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.blocks)) return value;
  const normalizeBlock = (item: unknown): unknown => {
    if (!isRecord(item)) return item;
    if (item.type === "codeBlock" && item.code === undefined && Array.isArray(item.content)) {
      const attrs = isRecord(item.attrs) ? item.attrs : {};
      const code = item.content.map((child: unknown) => {
        if (!isRecord(child) || child.type !== "text" || typeof child.text !== "string") return fail("旧代码块文本节点无效。");
        return child.text;
      }).join("");
      return { type: "codeBlock", language: item.language ?? (typeof attrs.language === "string" ? attrs.language : undefined), code };
    }
    if (item.type === "blockquote" && Array.isArray(item.content)) return { ...item, content: item.content.map(normalizeBlock) };
    return item;
  };
  return { ...value, blocks: value.blocks.map(normalizeBlock) };
}

const inlineContent = (value: unknown): RichTextInlineContent => {
  if (!Array.isArray(value) || value.length > 10_000) fail("行内内容格式无效。");
  const items = value as unknown[];
  return items.map((item: unknown) => {
    if (!isRecord(item) || item.type !== "text") fail("行内节点类型不受支持。");
    const itemRecord = item as Record<string, unknown>;
    const marks = itemRecord.marks === undefined ? undefined : (() => {
      if (!Array.isArray(itemRecord.marks) || itemRecord.marks.length > 5) fail("文本标记格式无效。");
      return (itemRecord.marks as unknown[]).map((mark: unknown): RichTextMark => {
        if (typeof mark === "string" && ["bold", "italic", "strike", "code"].includes(mark)) return mark as RichTextMark;
        if (isRecord(mark) && mark.type === "link" && typeof mark.href === "string" && /^https?:\/\/[^\s<>]+$/i.test(mark.href)) {
          return { type: "link", href: mark.href };
        }
        return fail("文本标记或链接不受支持。");
      });
    })();
    const text = textValue(itemRecord.text, "行内节点", marks?.includes("code") ?? false);
    if (!text) fail("行内节点不能为空。");
    return marks ? { type: "text", text, marks } : { type: "text", text };
  });
};

const block = (value: unknown, options: RichTextValidationOptions): RichTextBlock => {
  if (!isRecord(value) || typeof value.type !== "string") fail("正文节点格式无效。");
  const record = value as Record<string, unknown>;
  switch (record.type) {
    case "paragraph":
      return { type: "paragraph", content: inlineContent(record.content) };
    case "heading":
      if (record.level !== 1 && record.level !== 2 && record.level !== 3 && record.level !== 4) fail("标题级别不受支持。");
      return { type: "heading", level: record.level as 1 | 2 | 3 | 4, content: inlineContent(record.content) };
    case "bulletList":
    case "orderedList": {
      if (!Array.isArray(record.items) || record.items.length === 0) fail("列表不能为空。");
      return { type: record.type as "bulletList" | "orderedList", items: (record.items as unknown[]).map((item: unknown) => {
        if (!isRecord(item)) fail("列表项格式无效。");
         return { content: inlineContent((item as Record<string, unknown>).content) };
      }) };
    }
    case "blockquote":
      if (!Array.isArray(record.content) || record.content.length === 0) fail("引用不能为空。");
      return { type: "blockquote", content: (record.content as unknown[]).map((item) => block(item, options)) };
    case "table": {
      if (!Array.isArray(record.alignments) || !Array.isArray(record.headers) || !Array.isArray(record.rows) || record.headers.length === 0) fail("表格格式无效。");
      const alignments = (record.alignments as unknown[]).map((value): RichTextTableAlignment => value === null || value === "left" || value === "center" || value === "right" ? value : fail("表格对齐方式无效。"));
      if (alignments.length !== (record.headers as unknown[]).length) fail("表格列数与表头不一致。");
      const headers = (record.headers as unknown[]).map(inlineContent);
      const rows = (record.rows as unknown[]).map((row) => {
        if (!Array.isArray(row) || row.length !== headers.length) fail("表格行列数不一致。");
        return (row as unknown[]).map(inlineContent);
      });
      return { type: "table", alignments, headers, rows };
    }
    case "horizontalRule":
      return { type: "horizontalRule" };
    case "codeBlock":
      return {
        type: "codeBlock",
        language: record.language === undefined ? undefined : textValue(record.language, "代码语言").slice(0, 40),
        code: codeValue(record.code),
      };
    case "image": {
      if (!isRecord(record.source) || (record.source.kind !== "managed" && record.source.kind !== "external")) fail("图片来源格式无效。");
      const imageSource = record.source as Record<string, unknown>;
      const source = imageSource.kind === "managed"
        ? (typeof imageSource.key === "string" && /^[0-9a-f-]{36}\.(?:jpg|png|webp)$/i.test(imageSource.key)
          ? { kind: "managed" as const, key: imageSource.key }
          : fail("站内图片引用无效。"))
        : (options.allowLegacyExternalImages && typeof imageSource.url === "string" && /^https:\/\/[^\s<>]+$/i.test(imageSource.url)
          ? { kind: "external" as const, url: imageSource.url }
          : fail("文章图片必须通过本站上传后使用。"));
      const alt = textValue(record.alt, "图片替代文本");
      if (!alt.trim()) fail("图片替代文本不能为空。");
      const caption = record.caption === undefined ? undefined : textValue(record.caption, "图片说明");
      return caption === undefined ? { type: "image", source, alt } : { type: "image", source, alt, caption };
    }
    default:
      return fail(`正文节点不受支持：${record.type}`);
  }
};

export function validateRichTextDocument(value: unknown, options: RichTextValidationOptions = {}): RichTextDocument {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.blocks) || value.blocks.length === 0) {
    fail("正文必须是版本 1 的结构化文档。");
  }
  const normalized = normalizeRichTextDocument(value) as Record<string, unknown>;
  return { version: 1, blocks: (normalized.blocks as unknown[]).map((item) => block(item, options)) };
}

const inlineText = (content: RichTextInlineContent) => content.map(({ text }) => text).join("");

function collect(blocks: RichTextBlock[], images: string[], out: string[]): void {
  for (const item of blocks) {
    if (item.type === "image") {
      out.push(item.alt);
      if (item.caption) out.push(item.caption);
      if (item.source.kind === "managed") images.push(item.source.key);
    } else if (item.type === "codeBlock") out.push(item.code);
    else if (item.type === "table") {
      item.headers.forEach((cell) => out.push(inlineText(cell)));
      item.rows.forEach((row) => row.forEach((cell) => out.push(inlineText(cell))));
    } else if (item.type === "horizontalRule") out.push("");
    else if (item.type === "bulletList" || item.type === "orderedList") item.items.forEach(({ content }) => out.push(inlineText(content)));
    else if (item.type === "blockquote") collect(item.content, images, out);
    else if (item.type === "paragraph" || item.type === "heading") out.push(inlineText(item.content));
  }
}

export function projectRichText(document: RichTextDocument): RichTextProjection {
  const validated = validateRichTextDocument(document);
  const parts: string[] = [];
  const managedImageKeys: string[] = [];
  collect(validated.blocks, managedImageKeys, parts);
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
  const firstParagraph = validated.blocks.find((item) => item.type === "paragraph");
  const summary = (firstParagraph ? inlineText(firstParagraph.content) : text).replace(/\s+/g, " ").trim().slice(0, 120);
  const wordCount = text.match(/[\p{Script=Han}]|[A-Za-z0-9]+/gu)?.length ?? 1;
  return { text, summary, readMinutes: Math.max(1, Math.ceil(wordCount / 300)), managedImageKeys: [...new Set(managedImageKeys)] };
}
