import type { ArticleBlock } from "@/lib/content";
import type { RichTextBlock, RichTextDocument, RichTextInlineContent } from "@/lib/articles/rich-text";
import type React from "react";
import Image from "next/image";

export type ArticleHeading = { id: string; text: string; level: 2 | 3 | 4 };
type ArticleContentBlocks = ArticleBlock[] | RichTextDocument;

const inlineText = (content: RichTextInlineContent) => content.map(({ text }) => text).join("");

function createHeadingId(text: string, fallbackIndex: number, usedIds: Set<string>): string {
  const baseId = text
    .trim()
    .toLocaleLowerCase("zh-CN")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "") || `section-${fallbackIndex + 1}`;
  let id = baseId;
  let suffix = 2;
  while (usedIds.has(id)) id = `${baseId}-${suffix++}`;
  usedIds.add(id);
  return id;
}

export function getArticleHeadings(content: ArticleContentBlocks): ArticleHeading[] {
  const usedIds = new Set<string>();
  const headings: ArticleHeading[] = [];
  const addHeading = (text: string, level: 2 | 3 | 4, fallbackIndex: number) => {
    headings.push({ id: createHeadingId(text, fallbackIndex, usedIds), text, level });
  };

  if (Array.isArray(content)) {
    content.forEach((block, index) => {
      if (block.type === "heading") addHeading(block.text, block.level ?? 2, index);
    });
    return headings;
  }

  let headingIndex = 0;
  const visit = (blocks: RichTextBlock[]) => {
    blocks.forEach((block) => {
      if (block.type === "heading" && block.level !== 1) {
        addHeading(inlineText(block.content), block.level, headingIndex++);
      } else if (block.type === "blockquote") {
        visit(block.content);
      }
    });
  };
  visit(content.blocks);
  return headings;
}

export function ArticleBody({ blocks, headings: providedHeadings }: { blocks: ArticleBlock[]; headings?: ArticleHeading[] }) {
  const headings = providedHeadings ?? getArticleHeadings(blocks);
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

function inlineNodes(content: RichTextInlineContent) {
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

function renderRichTextBlocks(blocks: RichTextBlock[], headings: ArticleHeading[], initialHeadingIndex = 0): { nodes: React.ReactNode[]; nextHeadingIndex: number } {
  let headingIndex = initialHeadingIndex;
  const nodes = blocks.map((block, index) => {
    if (block.type === "paragraph") return <p key={index}>{inlineNodes(block.content)}</p>;
    if (block.type === "heading") {
      const Tag = block.level === 1 ? "h1" : block.level === 4 ? "h4" : block.level === 3 ? "h3" : "h2";
      const heading = block.level === 1 ? undefined : headings[headingIndex++];
      return <Tag id={heading?.id} key={index}>{inlineNodes(block.content)}</Tag>;
    }
    if (block.type === "bulletList" || block.type === "orderedList") {
      const Tag = block.type === "bulletList" ? "ul" : "ol";
      return <Tag key={index}>{block.items.map((item, itemIndex) => <li key={itemIndex}>{inlineNodes(item.content)}</li>)}</Tag>;
    }
    if (block.type === "blockquote") {
      const nested = renderRichTextBlocks(block.content, headings, headingIndex);
      headingIndex = nested.nextHeadingIndex;
      return <blockquote key={index}>{nested.nodes}</blockquote>;
    }
    if (block.type === "codeBlock") return <pre data-language={block.language} key={index}><code data-language={block.language}>{block.code}</code></pre>;
    if (block.type === "horizontalRule") return <hr key={index} />;
    if (block.type === "table") return <div className="article-table-scroll" key={index} role="region" aria-label="文章表格" tabIndex={0}>
      <table>
        <thead><tr>{block.headers.map((cell, cellIndex) => <th key={cellIndex} scope="col" style={{ textAlign: block.alignments[cellIndex] ?? undefined }}>{inlineNodes(cell)}</th>)}</tr></thead>
        <tbody>{block.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex} style={{ textAlign: block.alignments[cellIndex] ?? undefined }}>{inlineNodes(cell)}</td>)}</tr>)}</tbody>
      </table>
    </div>;
    if (block.type !== "image") return null;
    const src = block.source.kind === "managed" ? `/api/article-images/${encodeURIComponent(block.source.key)}` : block.source.url;
    return <figure className="article-inline-image" key={index}><Image alt={block.alt} height={900} src={src} unoptimized width={1200} />{block.caption ? <figcaption>{block.caption}</figcaption> : null}</figure>;
  });
  return { nodes, nextHeadingIndex: headingIndex };
}

export function RichArticleBody({ document, headings: providedHeadings }: { document: RichTextDocument; headings?: ArticleHeading[] }) {
  const headings = providedHeadings ?? getArticleHeadings(document);
  const rendered = renderRichTextBlocks(document.blocks, headings);
  return <div className="article-body space-y-5 text-[16px] leading-relaxed text-zinc-800">{rendered.nodes}</div>;
}
