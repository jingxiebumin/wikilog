import type { ArticleBlock } from "@/lib/content";
import type { RichTextBlock, RichTextDocument } from "@/lib/articles/rich-text";
import type React from "react";
import Image from "next/image";

export type ArticleHeading = { id: string; text: string; level: 2 | 3 };

export function getArticleHeadings(blocks: ArticleBlock[]): ArticleHeading[] {
  const usedIds = new Map<string, number>();
  return blocks.flatMap((block, index) => {
    if (block.type !== "heading") return [];
    const baseId = block.text
      .toLocaleLowerCase("zh-CN")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-|-$/g, "") || `section-${index + 1}`;
    const count = (usedIds.get(baseId) ?? 0) + 1;
    usedIds.set(baseId, count);
    return [{ id: count === 1 ? baseId : `${baseId}-${count}`, text: block.text, level: block.level ?? 2 }];
  });
}

export function ArticleBody({ blocks }: { blocks: ArticleBlock[] }) {
  const headings = getArticleHeadings(blocks);
  let headingIndex = 0;
  return (
    <div className="article-body space-y-5 text-[16px] leading-relaxed text-zinc-800">
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          const heading = headings[headingIndex++];
          const HeadingTag = heading.level === 3 ? "h3" : "h2";
          return <HeadingTag id={heading.id} key={`${block.type}-${index}`}>{block.text}</HeadingTag>;
        }
        if (block.type === "list") {
          return <ul key={`${block.type}-${index}`}>{block.items.map((item) => <li key={item}>{item}</li>)}</ul>;
        }
        if (block.type === "code") {
          return (
            <pre key={`${block.type}-${index}`}>
              <code data-language={block.language}>{block.code}</code>
            </pre>
          );
        }
        if (block.type === "image") return <figure className="article-inline-image" key={`${block.type}-${index}`}><Image alt={block.alt} height={900} src={block.src} unoptimized width={1200} /><figcaption>{block.alt}</figcaption></figure>;
        return <p key={`${block.type}-${index}`}>{block.text}</p>;
      })}
    </div>
  );
}

function inlineNodes(content: { type: "text"; text: string; marks?: Array<"bold" | "italic" | "strike" | "code" | { type: "link"; href: string }> }[]) {
  return content.map((item, index) => {
    let node: React.ReactNode = item.text;
    for (const mark of [...(item.marks ?? [])].reverse()) {
      if (mark === "bold") node = <strong>{node}</strong>;
      else if (mark === "italic") node = <em>{node}</em>;
      else if (mark === "strike") node = <s>{node}</s>;
      else if (mark === "code") node = <code>{node}</code>;
      else node = <a href={mark.href} rel="noreferrer" target="_blank">{node}</a>;
    }
    return <span key={`${item.text}-${index}`}>{node}</span>;
  });
}

function RichTextNode({ block }: { block: RichTextBlock }) {
  if (block.type === "paragraph") return <p>{inlineNodes(block.content)}</p>;
  if (block.type === "heading") {
    const Tag = block.level === 1 ? "h1" : block.level === 3 ? "h3" : "h2";
    return <Tag>{inlineNodes(block.content)}</Tag>;
  }
  if (block.type === "bulletList" || block.type === "orderedList") {
    const Tag = block.type === "bulletList" ? "ul" : "ol";
    return <Tag>{block.items.map((item, index) => <li key={index}>{inlineNodes(item.content)}</li>)}</Tag>;
  }
  if (block.type === "blockquote") return <blockquote>{block.content.map((nested, index) => <RichTextNode block={nested} key={index} />)}</blockquote>;
  if (block.type === "codeBlock") return <pre><code data-language={block.language}>{block.code}</code></pre>;
  if (block.type !== "image") return null;
  const src = block.source.kind === "managed" ? `/api/article-images/${encodeURIComponent(block.source.key)}` : block.source.url;
  return <figure className="article-inline-image"><Image alt={block.alt} height={900} src={src} unoptimized width={1200} />{block.caption ? <figcaption>{block.caption}</figcaption> : null}</figure>;
}

export function RichArticleBody({ document }: { document: RichTextDocument }) {
  return <div className="article-body space-y-5 text-[16px] leading-relaxed text-zinc-800">{document.blocks.map((block, index) => <RichTextNode block={block} key={index} />)}</div>;
}
