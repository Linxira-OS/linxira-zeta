"use client";

/**
 * Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt.
 *
 * Studio rendered markdown through `rehype-highlight` plus its own graphics
 * pipeline; Zeta already owns a markdown pipeline (`@/lib/markdown`: remark-gfm,
 * remark-math, katex) and a shiki code block, so the port keeps Studio's
 * streaming block splitter and table renderer and delegates the leaf renderers
 * to Zeta's.
 */

import { memo, useMemo, useRef, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { CodeBlock } from "@/components/MermaidBlock";
import { markdownRehypePlugins, markdownRemarkPlugins } from "@/lib/markdown";
import { LazyMermaid } from "./LazyMermaid";
import { NumericMarkdownTable } from "./NumericMarkdownTable";
import { scanStreamingMarkdown, type StreamingCodeFence, type StreamingMarkdownScan } from "./markdownBlocks";
import { MarkdownInline } from "./markdownInline";

export { MarkdownInline };

const REMARK = markdownRemarkPlugins;
const REHYPE = markdownRehypePlugins;

function MarkdownBlock({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const components = useMemo<Components>(
    () => ({
      code({ className, children, ...props }) {
        const lang = className?.replace("language-", "").toLowerCase() ?? "";
        const raw = String(children);
        const isBlock = className?.includes("language-") || raw.includes("\n");
        if (!isBlock) return <code className="markdown-inline-code" {...props}>{children}</code>;
        const source = raw.replace(/\n$/, "");
        if (lang === "mermaid") return <LazyMermaid code={source} />;
        return <CodeBlock code={source} lang={lang} />;
      },
      pre({ children }) {
        return <>{children}</>;
      },
      table({ children, node }) {
        return <NumericMarkdownTable node={node} streaming={streaming}>{children}</NumericMarkdownTable>;
      },
      a({ href, children, ...props }) {
        delete props.node;
        return (
          <a href={href} {...props} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      },
      img({ src, alt, ...props }) {
        delete props.node;
        // Local paths go through the file API; remote URLs are left alone.
        // eslint-disable-next-line @next/next/no-img-element
        return <img src={src} alt={alt ?? ""} loading="lazy" {...props} />;
      },
    }),
    [streaming],
  );
  return (
    <div className="md-block">
      <ReactMarkdown remarkPlugins={REMARK} rehypePlugins={REHYPE} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

const MarkdownBlockList = memo(function MarkdownBlockList({ blocks }: { blocks: readonly string[] }) {
  return <>{blocks.map((block, index) => <MarkdownBlock key={`${index}:${block.length}`} text={block} />)}</>;
});

type MarkdownRenderParts = {
  readonly frozen: readonly string[];
  readonly pending: readonly string[];
  readonly tail: string;
  readonly openFence?: StreamingCodeFence;
};

const NO_BLOCKS: readonly string[] = [];

/**
 * Streaming body. Only the tail changes while a reply streams, so the already
 * closed blocks are rendered once and the scanner resumes from the previous
 * frame's state instead of rescanning the whole message.
 */
export const MarkdownText = memo(function MarkdownText({
  text,
  streaming = false,
  truncated = false,
  mark,
}: {
  text: string;
  streaming?: boolean;
  truncated?: boolean;
  mark?: ReactNode;
}) {
  const scan = useRef<StreamingMarkdownScan | null>(null);
  const parts = useMemo<MarkdownRenderParts>(() => {
    if (!streaming) {
      scan.current = null;
      return { frozen: NO_BLOCKS, pending: NO_BLOCKS, tail: text };
    }
    const next = scanStreamingMarkdown(text, scan.current ?? undefined);
    scan.current = next;
    return next;
  }, [streaming, text]);
  return (
    <div className="ev-body">
      <div className={`convo-md${streaming ? " is-streaming" : ""}`}>
        <MarkdownBlockList blocks={parts.frozen} />
        <MarkdownBlockList blocks={parts.pending} />
        {parts.tail.length > 0 ? <MarkdownBlock text={parts.tail} streaming={streaming} /> : null}
        {parts.openFence === undefined ? null : parts.openFence.language.toLowerCase() === "mermaid" ? (
          <LazyMermaid code={parts.openFence.code} />
        ) : (
          <CodeBlock code={parts.openFence.code} lang={parts.openFence.language} />
        )}
      </div>
      {truncated ? mark : null}
    </div>
  );
});
