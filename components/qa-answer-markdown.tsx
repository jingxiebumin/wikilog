"use client";

import { Fragment, useMemo, type ReactNode } from "react";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Nodes, Definition } from "mdast";

type AnswerCitation = { url: string; availability?: "current" | "changed" | "unavailable" };

/** Only links already supplied by the server's verified citation data can become anchors. */
function citationLinks(citations: readonly AnswerCitation[]): Set<string> {
  return new Set(citations.filter(({ availability }) => availability !== "changed" && availability !== "unavailable").map(({ url }) => url)
    .filter((url) => /^\/articles\/[a-zA-Z0-9_-]+(?:\?version=[a-zA-Z0-9_-]+)?$/u.test(url)));
}

function renderAnswer(source: string, citations: readonly AnswerCitation[]): ReactNode {
  const root = fromMarkdown(source);
  const allowedLinks = citationLinks(citations);
  const definitions = new Map<string, Definition>();
  const visit = (node: Nodes, depth = 0) => {
    // A rendering resource guard, not a business character limit: retain the full text on fallback.
    if (depth > 64) throw new Error("Markdown nesting exceeds the rendering limit.");
    if (node.type === "definition") definitions.set(node.identifier.toUpperCase(), node);
    if ("children" in node) for (const child of node.children) visit(child, depth + 1);
  };
  visit(root);

  const renderNode = (node: Nodes): ReactNode => {
    const children = () => "children" in node
      ? node.children.map((child, index) => <Fragment key={index}>{renderNode(child)}</Fragment>) : null;
    switch (node.type) {
      case "root": return children();
      case "text": return node.value;
      case "paragraph": return <p>{children()}</p>;
      case "heading": {
        // Keep the page title as its only h1; answer headings begin at h2.
        const Tag = node.depth === 1 ? "h2" : node.depth === 2 ? "h3" : node.depth === 3 ? "h4" : node.depth === 4 ? "h5" : "h6";
        return <Tag>{children()}</Tag>;
      }
      case "strong": return <strong>{children()}</strong>;
      case "emphasis": return <em>{children()}</em>;
      case "list": return node.ordered
        ? <ol start={typeof node.start === "number" && Number.isSafeInteger(node.start) && node.start > 0 ? node.start : undefined}>{children()}</ol>
        : <ul>{children()}</ul>;
      case "listItem": return <li>{children()}</li>;
      case "blockquote": return <blockquote>{children()}</blockquote>;
      case "inlineCode": return <code>{node.value}</code>;
      case "code": return <pre><code>{node.value}</code></pre>;
      case "break": return <br />;
      case "link": return allowedLinks.has(node.url)
        ? <a href={node.url} rel="noopener noreferrer" target="_blank">{children()}</a> : children();
      case "linkReference": {
        const url = definitions.get(node.identifier.toUpperCase())?.url;
        return url && allowedLinks.has(url) ? <a href={url} rel="noopener noreferrer" target="_blank">{children()}</a> : children();
      }
      // Never parse raw HTML, load images, interpret code fence metadata, or spread AST properties.
      case "image":
      case "imageReference": return node.alt ?? "";
      case "html":
      case "definition":
      default: return null;
    }
  };
  return renderNode(root);
}

/** Model answers have their own Markdown boundary; article-editor JSON is not involved. */
export function QaAnswerMarkdown({ answer, citations }: { answer: string; citations: readonly AnswerCitation[] }) {
  const rendered = useMemo(() => {
    try {
      return { failed: false, content: renderAnswer(answer, citations) };
    } catch {
      // React escapes the entire original string; do not log private model output or parser errors.
      return { failed: true, content: answer };
    }
  }, [answer, citations]);

  return rendered.failed
    ? <p className="qa-answer m-0 whitespace-pre-wrap break-words">{rendered.content}</p>
    : <div className="qa-answer qa-answer-markdown min-w-0 break-words">{rendered.content}</div>;
}
