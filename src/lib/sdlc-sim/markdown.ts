/**
 * A deliberately small Markdown renderer for generated artifacts.
 *
 * Artifacts are authored by us, but they are still rendered with a whitelist-only
 * tokeniser (no raw HTML passthrough, no dangerouslySetInnerHTML) so a stray ticket value
 * can never inject markup into the viewer.
 */

export type MdBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; header: string[]; rows: string[][] }
  | { type: "code"; lang: string; content: string }
  | { type: "quote"; text: string }
  | { type: "rule" };

function isTableSeparator(line: string): boolean {
  return /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes("-");
}

function splitRow(line: string): string[] {
  return line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((cell) => cell.trim());
}

export function parseMarkdown(markdown: string): MdBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]);
      i++;
      blocks.push({ type: "code", lang, content: body.join("\n") });
      continue;
    }

    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3, text: heading[2] });
      i++;
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      blocks.push({ type: "rule" });
      i++;
      continue;
    }

    if (line.startsWith(">")) {
      const body: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) body.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push({ type: "quote", text: body.join(" ") });
      continue;
    }

    if (line.trim().startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(splitRow(lines[i++]));
      blocks.push({ type: "table", header, rows });
      continue;
    }

    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        let item = lines[i].replace(/^\s*([-*]|\d+\.)\s+/, "");
        i++;
        // Continuation lines are indented and do not start a new bullet.
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
          item += ` ${lines[i].trim()}`;
          i++;
        }
        items.push(item);
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const body: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|```|>|\s*([-*]|\d+\.)\s+)/.test(lines[i]) && !/^---+$/.test(lines[i].trim()) && !lines[i].trim().startsWith("|")) {
      body.push(lines[i++]);
    }
    if (body.length) blocks.push({ type: "paragraph", text: body.join(" ") });
    else i++;
  }

  return blocks;
}

/** Splits inline markdown into emphasis spans without ever emitting raw HTML. */
export type InlineToken = { text: string; bold?: boolean; italic?: boolean; code?: boolean };

export function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|__[^_]+__|\*[^*]+\*)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > cursor) tokens.push({ text: text.slice(cursor, match.index) });
    const raw = match[0];
    if (raw.startsWith("**")) tokens.push({ text: raw.slice(2, -2), bold: true });
    else if (raw.startsWith("__")) tokens.push({ text: raw.slice(2, -2), bold: true });
    else if (raw.startsWith("`")) tokens.push({ text: raw.slice(1, -1), code: true });
    else tokens.push({ text: raw.slice(1, -1), italic: true });
    cursor = match.index + raw.length;
  }
  if (cursor < text.length) tokens.push({ text: text.slice(cursor) });
  return tokens;
}

/** Very small syntax highlighter for the languages this simulator emits. */
export type CodeToken = { text: string; cls?: string };

const KEYWORDS = new Set([
  "import", "from", "export", "const", "let", "var", "function", "return", "await", "async",
  "if", "else", "throw", "new", "class", "type", "interface", "extends", "implements", "default",
  "try", "catch", "finally", "for", "while", "switch", "case", "break", "continue", "as", "in",
  "of", "typeof", "instanceof", "null", "undefined", "true", "false", "void", "yield", "static",
  "readonly", "public", "private", "protected", "satisfies", "model", "enum", "CREATE", "ALTER",
  "TABLE", "INDEX", "ON", "ADD", "COLUMN", "NOT", "NULL", "INTEGER", "DEFAULT", "SELECT", "INSERT",
]);

export function highlightLine(line: string, lang: string): CodeToken[] {
  if (lang === "diff") {
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("commit ") || line.startsWith("Author:") || line.startsWith("Date:")) {
      return [{ text: line, cls: "tok-meta" }];
    }
    if (line.startsWith("@@")) return [{ text: line, cls: "tok-hunk" }];
    if (line.startsWith("+")) return [{ text: line, cls: "tok-add" }];
    if (line.startsWith("-")) return [{ text: line, cls: "tok-del" }];
    return [{ text: line }];
  }
  if (lang === "json") {
    const tokens: CodeToken[] = [];
    const re = /("(?:[^"\\]|\\.)*")(\s*:)?|(\b(?:true|false|null)\b)|(-?\d+(?:\.\d+)?)/g;
    let cursor = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      if (m.index > cursor) tokens.push({ text: line.slice(cursor, m.index) });
      if (m[1]) {
        tokens.push({ text: m[1], cls: m[2] ? "tok-key" : "tok-str" });
        if (m[2]) tokens.push({ text: m[2], cls: "tok-com" });
      } else if (m[3]) tokens.push({ text: m[3], cls: "tok-kw" });
      else if (m[4]) tokens.push({ text: m[4], cls: "tok-num" });
      cursor = m.index + m[0].length;
    }
    if (cursor < line.length) tokens.push({ text: line.slice(cursor) });
    return tokens;
  }
  const tokens: CodeToken[] = [];
  const re = /(\/\/[^\n]*|#[^\n]*|\/\*[^]*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d[\d_.]*\b)|([A-Za-z_$][\w$]*)/g;
  let cursor = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (m.index > cursor) tokens.push({ text: line.slice(cursor, m.index) });
    if (m[1]) tokens.push({ text: m[1], cls: "tok-com" });
    else if (m[2]) tokens.push({ text: m[2], cls: "tok-str" });
    else if (m[3]) tokens.push({ text: m[3], cls: "tok-num" });
    else if (m[4]) {
      const word = m[4];
      if (KEYWORDS.has(word)) tokens.push({ text: word, cls: "tok-kw" });
      else if (line[m.index + word.length] === "(") tokens.push({ text: word, cls: "tok-fn" });
      else tokens.push({ text: word });
    }
    cursor = m.index + m[0].length;
  }
  if (cursor < line.length) tokens.push({ text: line.slice(cursor) });
  return tokens;
}
