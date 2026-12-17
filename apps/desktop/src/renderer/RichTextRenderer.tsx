import { createElement, Fragment, type ReactNode } from "react";

type RichTextRendererProps = {
  text: string;
  streaming?: boolean;
  allowHtml?: boolean;
};

const SAFE_HTML_TAGS = new Set([
  "a",
  "blockquote",
  "br",
  "code",
  "div",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "i",
  "li",
  "ol",
  "p",
  "pre",
  "span",
  "strong",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul"
]);

const DROPPED_HTML_TAGS = new Set(["script", "style", "iframe", "object", "embed", "link", "meta"]);

function safeUrl(value: string | null): string | undefined {
  if (!value) {
    return undefined;
  }

  try {
    const url = new URL(value, window.location.href);
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:" ? value : undefined;
  } catch {
    return undefined;
  }
}

function inlineNodes(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)]\(([^)\s]+)\)|<br\s*\/?>)/gi;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text))) {
    if (match.index > cursor) {
      nodes.push(text.slice(cursor, match.index));
    }

    const [raw, , boldText, codeText, linkText, linkHref] = match;
    const key = `${keyPrefix}_${match.index}`;
    if (/^<br/i.test(raw)) {
      nodes.push(<br key={key} />);
    } else if (typeof boldText === "string") {
      nodes.push(<strong key={key}>{boldText}</strong>);
    } else if (typeof codeText === "string") {
      nodes.push(<code key={key}>{codeText}</code>);
    } else if (typeof linkText === "string" && typeof linkHref === "string") {
      const href = safeUrl(linkHref);
      nodes.push(
        href ? (
          <a href={href} key={key} rel="noreferrer" target="_blank">
            {linkText}
          </a>
        ) : (
          linkText
        )
      );
    }

    cursor = match.index + raw.length;
  }

  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }

  return nodes;
}

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map(cell => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = tableCells(line);
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

function isTableStart(lines: string[], index: number): boolean {
  return lines[index]?.includes("|") && typeof lines[index + 1] === "string" && isTableSeparator(lines[index + 1]);
}

function renderMarkdownTable(lines: string[], start: number, key: string): { node: ReactNode; next: number } {
  const headers = tableCells(lines[start]);
  const rows: string[][] = [];
  let index = start + 2;

  while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
    rows.push(tableCells(lines[index]));
    index += 1;
  }

  return {
    next: index,
    node: (
      <div className="rich-table-scroll" key={key}>
        <table>
          <thead>
            <tr>
              {headers.map((header, headerIndex) => (
                <th key={`${key}_h_${headerIndex}`}>{inlineNodes(header, `${key}_h_${headerIndex}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={`${key}_r_${rowIndex}`}>
                {headers.map((_, cellIndex) => (
                  <td key={`${key}_r_${rowIndex}_${cellIndex}`}>{inlineNodes(row[cellIndex] ?? "", `${key}_r_${rowIndex}_${cellIndex}`)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  };
}

function safeHtmlNode(node: ChildNode, key: string): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? "";
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (DROPPED_HTML_TAGS.has(tag)) {
    return null;
  }

  const children = Array.from(element.childNodes).map((child, index) => safeHtmlNode(child, `${key}_${index}`));
  if (!SAFE_HTML_TAGS.has(tag)) {
    return <Fragment key={key}>{children}</Fragment>;
  }

  const props: Record<string, unknown> = { key };
  if (tag === "a") {
    const href = safeUrl(element.getAttribute("href"));
    if (!href) {
      return <Fragment key={key}>{children}</Fragment>;
    }
    props.href = href;
    props.target = "_blank";
    props.rel = "noreferrer";
  }

  if (tag === "table") {
    props.className = "rich-html-table";
  }

  return createElement(tag, props, children);
}

function renderSafeHtmlBlock(html: string, key: string): ReactNode {
  if (typeof DOMParser === "undefined") {
    return <p key={key}>{html}</p>;
  }

  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const children = Array.from(doc.body.firstElementChild?.childNodes ?? []).map((node, index) => safeHtmlNode(node, `${key}_${index}`));
  return (
    <div className="rich-html-block" key={key}>
      {children}
    </div>
  );
}

function htmlBlockTag(line: string): string | null {
  return line.trim().match(/^<(table|ul|ol|pre|blockquote|h[1-6]|p|div)\b/i)?.[1]?.toLowerCase() ?? null;
}

function isSpecialBlockStart(lines: string[], index: number): boolean {
  const trimmed = lines[index].trim();
  return (
    !trimmed ||
    trimmed.startsWith("```") ||
    /^#{1,6}\s+/.test(trimmed) ||
    /^[-*]\s+/.test(trimmed) ||
    /^\d+[.)]\s+/.test(trimmed) ||
    isTableStart(lines, index) ||
    Boolean(htmlBlockTag(trimmed))
  );
}

function renderBlocks(text: string, allowHtml: boolean): ReactNode[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    const key = `rich_block_${index}`;

    if (!trimmed) {
      index += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith("```")) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) {
        index += 1;
      }
      blocks.push(
        <pre className="rich-code-block" key={key}>
          {language ? <span>{language}</span> : null}
          <code>{codeLines.join("\n")}</code>
        </pre>
      );
      continue;
    }

    const htmlTag = allowHtml ? htmlBlockTag(trimmed) : null;
    if (htmlTag) {
      const htmlLines = [line];
      index += 1;
      while (index < lines.length && !lines[index].toLowerCase().includes(`</${htmlTag}>`)) {
        htmlLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) {
        htmlLines.push(lines[index]);
        index += 1;
      }
      blocks.push(renderSafeHtmlBlock(htmlLines.join("\n"), key));
      continue;
    }

    if (isTableStart(lines, index)) {
      const table = renderMarkdownTable(lines, index, key);
      blocks.push(table.node);
      index = table.next;
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = Math.min(heading[1].length, 4);
      blocks.push(createElement(`h${level}`, { key }, inlineNodes(heading[2], key)));
      index += 1;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed) || /^\d+[.)]\s+/.test(trimmed)) {
      const ordered = /^\d+[.)]\s+/.test(trimmed);
      const items: string[] = [];
      while (index < lines.length) {
        const itemMatch = lines[index].trim().match(ordered ? /^\d+[.)]\s+(.+)$/ : /^[-*]\s+(.+)$/);
        if (!itemMatch) {
          break;
        }
        items.push(itemMatch[1]);
        index += 1;
      }
      blocks.push(
        createElement(
          ordered ? "ol" : "ul",
          { key },
          items.map((item, itemIndex) => <li key={`${key}_${itemIndex}`}>{inlineNodes(item, `${key}_${itemIndex}`)}</li>)
        )
      );
      continue;
    }

    const paragraphLines = [line];
    index += 1;
    while (index < lines.length && !isSpecialBlockStart(lines, index)) {
      paragraphLines.push(lines[index]);
      index += 1;
    }
    blocks.push(<p key={key}>{inlineNodes(paragraphLines.join("\n"), key)}</p>);
  }

  return blocks;
}

export function RichTextRenderer({ text, streaming = false, allowHtml = true }: RichTextRendererProps): JSX.Element {
  return (
    <div className="rich-text-renderer">
      {renderBlocks(text, allowHtml)}
      {streaming ? <i className="streaming-cursor" aria-hidden="true" /> : null}
    </div>
  );
}
