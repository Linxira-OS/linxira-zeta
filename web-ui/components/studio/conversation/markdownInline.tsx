"use client";

/** Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt. */

import { memo } from "react";
import ReactMarkdown from "react-markdown";
import { markdownRemarkPlugins } from "@/lib/markdown";

/** Single-line markdown (`**bold**`, `` `code` ``) for table cells and labels. */
export const MarkdownInline = memo(function MarkdownInline({ text }: { text: string }) {
  return (
    <span className="md-inline">
      <ReactMarkdown remarkPlugins={markdownRemarkPlugins} unwrapDisallowed>{text}</ReactMarkdown>
    </span>
  );
});
