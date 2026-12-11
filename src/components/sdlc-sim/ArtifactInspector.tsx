"use client";

import { Code2, Download, FileCheck2, FileCode2, FileDiff, FileText, FolderTree, GitBranch, ShieldAlert, TestTube2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { SimulationSnapshot, VfsFile } from "@/lib/sdlc-sim/types";
import { CodeBlock, EmptyState, Markdown, SectionTitle } from "./primitives";

const KIND_ICON: Record<VfsFile["kind"], React.ElementType> = {
  adr: FileCheck2,
  "gap-report": ShieldAlert,
  diff: FileDiff,
  "change-request": FileText,
  evidence: FileText,
  sdd: FileText,
  test: TestTube2,
  sast: Code2,
  schema: GitBranch,
};

const KIND_TONE: Record<VfsFile["kind"], string> = {
  adr: "#7ee2b8",
  "gap-report": "#ff9b9b",
  diff: "#8bd5ff",
  "change-request": "#c8a2ff",
  evidence: "#c8a2ff",
  sdd: "#ffce93",
  test: "#7ee2b8",
  sast: "#ff9b9b",
  schema: "#ffce93",
};

function FileTree({ files, selected, onSelect }: { files: VfsFile[]; selected: string | null; onSelect: (path: string) => void }) {
  const groups = useMemo(() => {
    const map = new Map<string, VfsFile[]>();
    for (const file of files) {
      const dir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "/";
      const list = map.get(dir) ?? [];
      list.push(file);
      map.set(dir, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [files]);

  return (
    <div className="sdlc-scroll max-h-[168px] shrink-0 overflow-y-auto border-b border-[#1d2230] py-1">
      {groups.map(([dir, list]) => (
        <div key={dir} className="mb-0.5">
          <p className="flex items-center gap-1 px-2 py-[2px] text-[9px] font-semibold tracking-[0.04em] text-[#4a5470] uppercase">
            <FolderTree size={8} /> {dir}
          </p>
          {list.map((file) => {
            const Icon = KIND_ICON[file.kind];
            const active = selected === file.path;
            return (
              <button
                key={file.path}
                onClick={() => onSelect(file.path)}
                className={`flex w-full items-center gap-1.5 px-2 py-[3px] text-left transition-colors ${active ? "bg-[#161a24]" : "hover:bg-[rgba(255,255,255,0.025)]"}`}
              >
                <Icon size={10} style={{ color: KIND_TONE[file.kind] }} aria-hidden="true" />
                <span className={`sdlc-mono truncate text-[10.5px] ${active ? "text-[#e8ecf5]" : "text-[#8b96ac]"}`}>
                  {file.path.slice(file.path.lastIndexOf("/") + 1)}
                </span>
                <span className="sdlc-mono ml-auto shrink-0 text-[8.5px] text-[#3b465e]">
                  r{file.revision}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function ArtifactInspector({ snapshot, onDownload }: { snapshot: SimulationSnapshot; onDownload: (file: VfsFile) => void }) {
  const files = snapshot.vfsFiles;
  const [selected, setSelected] = useState<string | null>(null);
  const active = files.find((f) => f.path === selected) ?? files[files.length - 1] ?? null;

  if (!files.length) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <SectionTitle><span className="flex items-center gap-1"><FolderTree size={10} /> Virtual filesystem</span></SectionTitle>
        <EmptyState
          icon={<FileCode2 size={20} />}
          title="No artifacts written yet"
          body="The gap report, ADR-0042, the scoped PR diff, generated tests, the SAST report and the ServiceNow change request land here as the graph produces them."
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SectionTitle
        right={<span className="sdlc-mono text-[9px] text-[#5a6478]">{files.length} files</span>}
      >
        <span className="flex items-center gap-1"><FolderTree size={10} /> Virtual filesystem</span>
      </SectionTitle>
      <FileTree files={files} selected={active?.path ?? null} onSelect={setSelected} />

      {active && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-[#1d2230] px-2.5 py-1.5">
            <div className="min-w-0">
              <p className="truncate text-[11px] font-semibold text-[#dfe5f0]">{active.title}</p>
              <p className="sdlc-mono truncate text-[9px] text-[#4a5470]">
                /{active.path} · sha {active.sha.slice(0, 10)} · rev {active.revision}
              </p>
            </div>
            <button onClick={() => onDownload(active)} className="sdlc-btn sdlc-btn-ghost !h-6 !px-1.5 !text-[10px]" title="Download artifact">
              <Download size={11} />
            </button>
          </div>
          <div className="sdlc-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2">
            {active.path.startsWith("artifacts/pr.diff") ? (
              <CodeBlock content={active.content.replace(/^```diff\n|```\n$/g, "").split("\n").slice(4).join("\n")} language="diff" maxHeight={9999} lineNumbers={false} />
            ) : active.language === "diff" ? (
              <CodeBlock content={active.content} language="diff" maxHeight={9999} lineNumbers={false} />
            ) : active.language === "typescript" || active.language === "sql" ? (
              <CodeBlock content={active.content} language={active.language} maxHeight={9999} />
            ) : (
              <Markdown source={active.content} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
