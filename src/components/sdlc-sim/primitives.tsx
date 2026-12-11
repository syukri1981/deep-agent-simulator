"use client";

import type { ReactNode } from "react";
import { highlightLine, parseInline, parseMarkdown } from "@/lib/sdlc-sim/markdown";
import { STACK_LAYERS, type StackLayer } from "@/lib/sdlc-sim/types";

const LAYER_STYLE: Record<StackLayer, { text: string; bg: string; border: string; dot: string }> = {
  langchain: { text: "#7ee2b8", bg: "rgba(53,211,154,0.10)", border: "rgba(53,211,154,0.32)", dot: "#35d39a" },
  langgraph: { text: "#8bd5ff", bg: "rgba(92,178,255,0.10)", border: "rgba(92,178,255,0.32)", dot: "#5cb2ff" },
  deepagents: { text: "#c8a2ff", bg: "rgba(181,140,255,0.10)", border: "rgba(181,140,255,0.32)", dot: "#b58cff" },
  langsmith: { text: "#ffce93", bg: "rgba(255,165,61,0.10)", border: "rgba(255,165,61,0.32)", dot: "#ffa53d" },
};

export function LayerBadge({ layer, compact = false }: { layer: StackLayer; compact?: boolean }) {
  const meta = STACK_LAYERS[layer];
  const style = LAYER_STYLE[layer];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2 py-[3px] text-[10px] font-semibold whitespace-nowrap"
      style={{ color: style.text, background: style.bg, borderColor: style.border }}
      title={meta.packageName}
    >
      <span className="size-[5px] rounded-full" style={{ background: style.dot }} aria-hidden="true" />
      {compact ? meta.short : meta.badge}
    </span>
  );
}

export function layerColor(layer: StackLayer): string {
  return LAYER_STYLE[layer].dot;
}

export function layerText(layer: StackLayer): string {
  return LAYER_STYLE[layer].text;
}

export function layerSoft(layer: StackLayer): string {
  return LAYER_STYLE[layer].bg;
}

export function layerBorder(layer: StackLayer): string {
  return LAYER_STYLE[layer].border;
}

type Tone = "neutral" | "success" | "warn" | "danger" | "accent" | "plum";

const TONE_STYLE: Record<Tone, string> = {
  neutral: "border-[#2a3242] bg-[#161a24] text-[#9aa4bb]",
  success: "border-[#1f5c45] bg-[#0f3a2c] text-[#7ee2b8]",
  warn: "border-[#6b4a12] bg-[#3d2a0b] text-[#ffce93]",
  danger: "border-[#7a2b2b] bg-[#3a1216] text-[#ff9b9b]",
  accent: "border-[#254a6e] bg-[#12293f] text-[#8bd5ff]",
  plum: "border-[#3d2d63] bg-[#241a3d] text-[#c8a2ff]",
};

export function Chip({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-[2px] text-[10px] font-semibold whitespace-nowrap ${TONE_STYLE[tone]}`} title={title}>
      {children}
    </span>
  );
}

const SEVERITY_TONE: Record<string, Tone> = {
  BLOCKER: "danger",
  HIGH: "warn",
  MEDIUM: "accent",
  LOW: "neutral",
};

export function SeverityChip({ severity }: { severity: string }) {
  return <Chip tone={SEVERITY_TONE[severity] ?? "neutral"}>{severity}</Chip>;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-[#1d2230] px-3 py-2">
      <p className="text-[10px] font-semibold tracking-[0.14em] text-[#67718a] uppercase">{children}</p>
      {right}
    </div>
  );
}

export function EmptyState({ icon, title, body }: { icon?: ReactNode; title: string; body: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon && <div className="text-[#3b465e]">{icon}</div>}
      <p className="text-[12.5px] font-semibold text-[#9aa4bb]">{title}</p>
      <p className="max-w-[34ch] text-[11.5px] leading-relaxed text-[#67718a]">{body}</p>
    </div>
  );
}

function Inline({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((token, i) => {
        if (token.code) return <code key={i}>{token.text}</code>;
        if (token.bold) return <strong key={i}>{token.text}</strong>;
        if (token.italic) return <em key={i}>{token.text}</em>;
        return <span key={i}>{token.text}</span>;
      })}
    </>
  );
}

export function Markdown({ source, className = "" }: { source: string; className?: string }) {
  const blocks = parseMarkdown(source);
  return (
    <div className={`sdlc-md ${className}`}>
      {blocks.map((block, i) => {
        switch (block.type) {
          case "heading": {
            const Tag = block.level === 1 ? "h1" : block.level === 2 ? "h2" : "h3";
            return <Tag key={i}><Inline text={block.text} /></Tag>;
          }
          case "paragraph":
            return <p key={i}><Inline text={block.text} /></p>;
          case "list":
            return block.ordered ? (
              <ol key={i} className="mb-3 list-decimal space-y-1 pl-5">
                {block.items.map((item, j) => <li key={j}><Inline text={item} /></li>)}
              </ol>
            ) : (
              <ul key={i}>
                {block.items.map((item, j) => <li key={j}><Inline text={item} /></li>)}
              </ul>
            );
          case "table":
            return (
              <div key={i} className="mb-3 overflow-x-auto">
                <table>
                  <thead>
                    <tr>{block.header.map((h, j) => <th key={j}>{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, j) => (
                      <tr key={j}>{row.map((cell, k) => <td key={k}><Inline text={cell} /></td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "code":
            return (
              <div key={i} className="mb-3 overflow-hidden rounded-lg border border-[#1d2230] bg-[#0a0c11]">
                {block.lang && (
                  <div className="border-b border-[#1d2230] px-2.5 py-1 text-[9.5px] font-semibold tracking-[0.12em] text-[#67718a] uppercase">
                    {block.lang}
                  </div>
                )}
                <pre className="sdlc-code overflow-x-auto px-3 py-2 text-[#c9d1e3]">{block.content}</pre>
              </div>
            );
          case "quote":
            return <blockquote key={i}><Inline text={block.text} /></blockquote>;
          case "rule":
            return <hr key={i} />;
          default:
            return null;
        }
      })}
    </div>
  );
}

export function CodeBlock({
  content,
  language = "typescript",
  filename,
  maxHeight = 340,
  lineNumbers = true,
}: {
  content: string;
  language?: string;
  filename?: string;
  maxHeight?: number;
  lineNumbers?: boolean;
}) {
  const lines = content.split("\n");
  return (
    <div className="overflow-hidden rounded-lg border border-[#1d2230] bg-[#0a0c11]">
      {filename && (
        <div className="flex items-center justify-between gap-2 border-b border-[#1d2230] px-2.5 py-1.5">
          <span className="sdlc-mono truncate text-[10.5px] text-[#8bd5ff]">{filename}</span>
          <span className="text-[9px] font-semibold tracking-[0.1em] text-[#4a5470] uppercase">{language}</span>
        </div>
      )}
      <div className="sdlc-scroll overflow-auto" style={{ maxHeight }}>
        <pre className="sdlc-code px-0 py-1.5">
          {lines.map((line, i) => (
            <div key={i} className="flex">
              {lineNumbers && (
                <span className="w-9 shrink-0 pr-2 text-right text-[10px] leading-[1.6] text-[#333d52] select-none">{i + 1}</span>
              )}
              <code className="pr-3 whitespace-pre">
                {highlightLine(line, language).map((token, j) => (
                  <span key={j} className={token.cls}>{token.text || " "}</span>
                ))}
                {line.length === 0 ? " " : null}
              </code>
            </div>
          ))}
        </pre>
      </div>
    </div>
  );
}

export function JsonBlock({ value, maxHeight = 300 }: { value: unknown; maxHeight?: number }) {
  return <CodeBlock content={JSON.stringify(value, null, 2)} language="json" maxHeight={maxHeight} />;
}

export function Stat({ label, value, tone = "neutral" }: { label: string; value: string | number; tone?: Tone }) {
  const color =
    tone === "success" ? "text-[#7ee2b8]" :
    tone === "warn" ? "text-[#ffce93]" :
    tone === "danger" ? "text-[#ff9b9b]" :
    tone === "accent" ? "text-[#8bd5ff]" :
    tone === "plum" ? "text-[#c8a2ff]" : "text-[#e8ecf5]";
  return (
    <div className="sdlc-inset px-2.5 py-1.5">
      <p className="text-[9px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">{label}</p>
      <p className={`sdlc-mono text-[13px] font-semibold ${color}`}>{value}</p>
    </div>
  );
}

export function ProgressBar({ value, tone = "#35d39a" }: { value: number; tone?: string }) {
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-[#1d2230]">
      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: tone }} />
    </div>
  );
}
