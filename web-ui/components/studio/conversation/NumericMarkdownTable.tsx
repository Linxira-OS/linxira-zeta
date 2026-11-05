"use client";

/**
 * Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt.
 *
 * Studio drew a chart under wide tables through a worker plus a WebGL texture
 * pool. That chart needed Studio's `graphics/` pipeline (three.js, a dedicated
 * worker, `graphic-pool`), which the migration plan excludes, so the chart is
 * not drawn. What is kept is the part that changes the transcript on its own:
 * column typing, right-aligned numeric columns and the horizontal scroll host.
 *
 * The table is rendered from the hast node rather than from react-markdown's
 * children because per-cell alignment needs the column index; cell text still
 * goes through `MarkdownInline`, so inline code and emphasis inside a cell
 * render as markdown.
 */

import type { Element, ElementContent } from "hast";
import type { ReactNode } from "react";
import { MarkdownInline } from "./markdownInline";

export type NumericTableData = { readonly header: readonly string[]; readonly rows: readonly (readonly string[])[] };

function content(node: ElementContent): string {
  return node.type === "text"
    ? node.value
    : node.type === "element"
      ? node.children.map(content).join("")
      : "";
}

function cellText(cell: Element): string {
  return cell.children.map(content).join("").trim();
}

/** Header + body rows of a markdown table, or undefined when it is not a table. */
export function tableData(node: Element | undefined): NumericTableData | undefined {
  if (!node) return undefined;
  const rows: string[][] = [];
  for (const group of node.children) {
    if (group.type !== "element") continue;
    const candidates =
      group.tagName === "tr"
        ? [group]
        : group.children.filter((row): row is Element => row.type === "element" && row.tagName === "tr");
    for (const row of candidates) {
      rows.push(
        row.children
          .filter((cell): cell is Element => cell.type === "element" && ["th", "td"].includes(cell.tagName))
          .map(cellText),
      );
    }
  }
  const header = rows[0];
  return header === undefined ? undefined : { header, rows: rows.slice(1) };
}

const NUMERIC_CELL = /^[-+]?(?:\d+[.,]?\d*|[.,]\d+)(?:[eE][-+]?\d+)?%?$/u;

/** Columns whose every non-empty body cell is a number. */
export function numericColumns(data: NumericTableData | undefined): ReadonlySet<number> {
  const columns = new Set<number>();
  if (data === undefined || data.rows.length === 0) return columns;
  for (let column = 0; column < data.header.length; column += 1) {
    const values = data.rows.map((row) => (row[column] ?? "").trim()).filter((value) => value.length > 0);
    if (values.length === 0) continue;
    if (values.every((value) => NUMERIC_CELL.test(value.replace(/[\s,_]/gu, "")))) columns.add(column);
  }
  return columns;
}

/**
 * Table host. `streaming` suppresses the alignment pass: a table that is still
 * arriving has no final column typing, and re-typing per frame is wasted work.
 */
export function NumericMarkdownTable({
  node,
  children,
  streaming,
}: {
  node: Element | undefined;
  children: ReactNode;
  streaming: boolean;
}) {
  const data = streaming ? undefined : tableData(node);
  if (data === undefined) {
    return (
      <div className="markdown-table-wrap">
        <table>{children}</table>
      </div>
    );
  }
  const numeric = numericColumns(data);
  const header = node?.children.find((group): group is Element => group.type === "element" && group.tagName === "thead");
  const body = node?.children.find((group): group is Element => group.type === "element" && group.tagName === "tbody");
  const headerCells = header?.children.find((row): row is Element => row.type === "element" && row.tagName === "tr");
  const bodyRows = (body?.children ?? []).filter((row): row is Element => row.type === "element" && row.tagName === "tr");
  return (
    <div className="markdown-table-wrap">
      <table className="md-table-numeric">
        <thead>
          <tr>
            {(headerCells?.children ?? [])
              .filter((cell): cell is Element => cell.type === "element" && ["th", "td"].includes(cell.tagName))
              .map((cell, column) => (
                <th key={column} className={numeric.has(column) ? "is-numeric" : undefined}>
                  <MarkdownInline text={cellText(cell)} />
                </th>
              ))}
          </tr>
        </thead>
        <tbody>
          {bodyRows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.children
                .filter((cell): cell is Element => cell.type === "element" && ["th", "td"].includes(cell.tagName))
                .map((cell, column) => (
                  <td key={column} className={numeric.has(column) ? "is-numeric" : undefined}>
                    <MarkdownInline text={cellText(cell)} />
                  </td>
                ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
