"use client";

import { useEditor, EditorContent } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import { useEffect } from "react";
import type { RichTextBlock, RichTextDocument, RichTextInline, RichTextMark } from "@/lib/articles/rich-text";

const inlineFromJson = (content: JSONContent[] = []): RichTextInline[] => content.flatMap((node) => {
  if (node.type !== "text" || typeof node.text !== "string") return [];
  const marks: RichTextMark[] = [];
  for (const mark of node.marks ?? []) {
    if (mark.type === "link" && typeof mark.attrs?.href === "string") marks.push({ type: "link", href: mark.attrs.href });
    else if (mark.type === "bold" || mark.type === "italic" || mark.type === "strike" || mark.type === "code") marks.push(mark.type);
  }
  return [{ type: "text", text: node.text, ...(marks.length ? { marks } : {}) }];
});

function blockFromJson(node: JSONContent): RichTextBlock[] {
  if (node.type === "paragraph") return [{ type: "paragraph", content: inlineFromJson(node.content) }];
  if (node.type === "heading") {
    const level = node.attrs?.level;
    if (level !== 1 && level !== 2 && level !== 3 && level !== 4) return [];
    return [{ type: "heading", level, content: inlineFromJson(node.content) }];
  }
  if (node.type === "bulletList" || node.type === "orderedList") {
    const items = (node.content ?? []).filter((item) => item.type === "listItem").map((item) => ({
      content: inlineFromJson(item.content?.flatMap((child) => child.content ?? [])),
    }));
    return items.length ? [{ type: node.type, items }] : [];
  }
  if (node.type === "blockquote") return [{ type: "blockquote", content: (node.content ?? []).flatMap(blockFromJson) }];
  if (node.type === "codeBlock") return [{ type: "codeBlock", language: typeof node.attrs?.language === "string" ? node.attrs.language : undefined, code: (node.content ?? []).map((child) => child.text ?? "").join("") }];
  if (node.type === "image" && typeof node.attrs?.src === "string") {
    const src = node.attrs.src;
    const managed = /^\/api\/article-images\/([0-9a-f-]{36}\.(?:jpg|png|webp))$/i.exec(src);
    const source = managed ? { kind: "managed" as const, key: managed[1] } : { kind: "external" as const, url: src };
    return [{ type: "image", source, alt: typeof node.attrs.alt === "string" && node.attrs.alt ? node.attrs.alt : "图片", ...(typeof node.attrs.caption === "string" && node.attrs.caption ? { caption: node.attrs.caption } : {}) }];
  }
  return [];
}

function toDomain(json: JSONContent): RichTextDocument {
  const blocks = (json.content ?? []).flatMap(blockFromJson);
  return { version: 1, blocks: blocks.length ? blocks : [{ type: "paragraph", content: [{ type: "text", text: "" }] }] };
}

function inlineToJson(content: RichTextInline[]): JSONContent[] {
  return content.map((item) => ({
    type: "text",
    text: item.text,
    marks: (item.marks ?? []).map((mark) => typeof mark === "string" ? { type: mark } : { type: "link", attrs: { href: mark.href } }),
  }));
}

function blockToJson(block: RichTextBlock): JSONContent {
  if (block.type === "paragraph") return { type: "paragraph", content: inlineToJson(block.content) };
  if (block.type === "heading") return { type: "heading", attrs: { level: block.level }, content: inlineToJson(block.content) };
  if (block.type === "bulletList" || block.type === "orderedList") return {
    type: block.type,
    content: block.items.map((item) => ({ type: "listItem", content: [{ type: "paragraph", content: inlineToJson(item.content) }] })),
  };
  if (block.type === "blockquote") return { type: "blockquote", content: block.content.map(blockToJson) };
  if (block.type === "codeBlock") return { type: "codeBlock", attrs: { language: block.language ?? null }, content: block.code ? [{ type: "text", text: block.code }] : [] };
  if (block.type === "horizontalRule") return { type: "horizontalRule" };
  if (block.type === "table") {
    const rows = [block.headers, ...block.rows];
    const text = rows.map((row) => row.map((cell) => cell.map(({ text: value }) => value).join("")).join(" | ")).join("; ");
    return { type: "paragraph", content: [{ type: "text", text }] };
  }
  return { type: "image", attrs: {
    src: block.source.kind === "managed" ? `/api/article-images/${block.source.key}` : block.source.url,
    alt: block.alt,
    caption: block.caption ?? "",
  } };
}

function toJson(document: RichTextDocument): JSONContent {
  return { type: "doc", content: document.blocks.map(blockToJson) };
}

export function RichTextEditor({ value, onChange, onUpload }: {
  value: RichTextDocument;
  onChange: (value: RichTextDocument) => void;
  onUpload: (file: File) => Promise<string>;
}) {
  const editor = useEditor({
    extensions: [StarterKit, Image.extend({ addAttributes() { return { ...this.parent?.(), caption: { default: "" } }; } }), Link.configure({ protocols: ["https"] })],
    content: toJson(value),
    editorProps: {
      attributes: { class: "min-h-64 rounded-lg border border-zinc-200 p-3 outline-none" },
      handlePaste: (_view, event) => {
        const file = Array.from(event.clipboardData?.files ?? []).find((item) => item.type.startsWith("image/"));
        if (!file || !editor) return false;
        event.preventDefault();
        void onUpload(file).then((src) => editor.chain().focus().setImage({ src, alt: file.name }).updateAttributes("image", { caption: "" }).run());
        return true;
      },
    },
    onUpdate: ({ editor: current }) => onChange(toDomain(current.getJSON())),
  });

  useEffect(() => {
    if (editor && JSON.stringify(toDomain(editor.getJSON())) !== JSON.stringify(value)) editor.commands.setContent(toJson(value), { emitUpdate: false });
  }, [editor, value]);

  if (!editor) return null;
  const button = (label: string, action: () => void, active = false) => <button aria-pressed={active} className="rounded border px-2 py-1 text-sm" onClick={action} type="button">{label}</button>;
  const addImage = () => {
    const input = document.createElement("input");
    input.accept = "image/jpeg,image/png,image/webp";
    input.type = "file";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      void onUpload(file).then((src) => {
        const alt = window.prompt("图片替代文本", file.name.replace(/\.[^.]+$/, ""))?.trim();
        if (!alt) return;
        const caption = window.prompt("图片说明（可选）", "") ?? "";
        editor.chain().focus().setImage({ src, alt }).updateAttributes("image", { caption }).run();
      });
    };
    input.click();
  };
  const addLink = () => {
    const href = window.prompt("输入 HTTPS 链接地址");
    if (href && /^https:\/\//i.test(href)) editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
  };
  const editImageCaption = () => {
    const image = editor.getAttributes("image");
    if (!image.src) return;
    const caption = window.prompt("图片说明", image.caption ?? "");
    if (caption !== null) editor.chain().focus().updateAttributes("image", { caption }).run();
  };

  return <div className="space-y-2">
    <div aria-label="正文格式" className="flex flex-wrap gap-1">
      {button("段落", () => editor.chain().focus().setParagraph().run())}
      {button("标题", () => editor.chain().focus().toggleHeading({ level: 2 }).run(), editor.isActive("heading"))}
      {button("粗体", () => editor.chain().focus().toggleBold().run(), editor.isActive("bold"))}
      {button("斜体", () => editor.chain().focus().toggleItalic().run(), editor.isActive("italic"))}
      {button("删除线", () => editor.chain().focus().toggleStrike().run(), editor.isActive("strike"))}
      {button("行内代码", () => editor.chain().focus().toggleCode().run(), editor.isActive("code"))}
      {button("有序列表", () => editor.chain().focus().toggleOrderedList().run(), editor.isActive("orderedList"))}
      {button("无序列表", () => editor.chain().focus().toggleBulletList().run(), editor.isActive("bulletList"))}
      {button("引用", () => editor.chain().focus().toggleBlockquote().run(), editor.isActive("blockquote"))}
      {button("代码块", () => editor.chain().focus().toggleCodeBlock().run(), editor.isActive("codeBlock"))}
      {button("链接", addLink, editor.isActive("link"))}
      {button("图片", addImage)}
      {button("图片说明", editImageCaption, editor.isActive("image"))}
      {button("撤销", () => editor.chain().focus().undo().run())}
      {button("重做", () => editor.chain().focus().redo().run())}
    </div>
    <EditorContent editor={editor} />
  </div>;
}
