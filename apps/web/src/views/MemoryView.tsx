import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  FileText,
  Loader2,
  Pencil,
  Save,
  X,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import type {
  MemoryEntryKind,
  MemoryFileResponse,
  MemoryStatusResponse,
  MemoryTreeEntry,
  MemoryTreeResponse,
} from "@omp-deck/protocol";

import { Layout } from "@/components/Layout";
import { memoryApi } from "@/lib/memory-api";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const KIND_COLORS: Record<MemoryEntryKind, string> = {
  fact: "bg-accent-soft/60 text-accent ring-1 ring-accent/20",
  session: "bg-paper-3 text-ink-2 ring-1 ring-line",
  preference: "bg-paper-3 text-ink-2 ring-1 ring-line",
  hub: "bg-paper-3 text-ink-3 ring-1 ring-line",
};

const SECTION_ORDER: Array<{ dir: string; label: string; kind: MemoryEntryKind }> = [
  { dir: "facts", label: "Facts", kind: "fact" },
  { dir: "sessions", label: "Sessions", kind: "session" },
  { dir: "preferences", label: "Preferences", kind: "preference" },
];

function kindOfRel(rel: string): MemoryEntryKind | null {
  if (rel === "index.md") return "hub";
  const top = rel.split("/")[0];
  if (top === "facts") return "fact";
  if (top === "sessions") return "session";
  if (top === "preferences") return "preference";
  return null;
}

function formatTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function MemoryView() {
  const [params, setParams] = useSearchParams();
  const currentPath = params.get("path") ?? undefined;

  const memoryChangeCounter = useStore((s) => s.memoryChangeCounter);
  const setSidebarOpen = useStore((s) => s.setSidebarOpen);

  const [status, setStatus] = useState<MemoryStatusResponse | null>(null);
  const [tree, setTree] = useState<MemoryTreeResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await memoryApi.status();
        if (!cancelled) setStatus(s);
      } catch {
        if (!cancelled) setStatus(null);
      }
    })();
    return () => { cancelled = true; };
  }, [memoryChangeCounter]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const t = await memoryApi.tree();
        if (!cancelled) setTree(t);
      } catch {
        if (!cancelled) setTree(null);
      }
    })();
    return () => { cancelled = true; };
  }, [memoryChangeCounter]);

  const setCurrentPath = useCallback(
    (p: string | undefined) => {
      const next = new URLSearchParams(params);
      if (p) next.set("path", p);
      else next.delete("path");
      setParams(next, { replace: false });
    },
    [params, setParams],
  );

  const onSelect = useCallback(
    (p: string) => {
      setCurrentPath(p);
      setSidebarOpen(false);
    },
    [setCurrentPath, setSidebarOpen],
  );

  const setInspectorOpen = useStore((s) => s.setInspectorOpen);

  if (status === null) {
    return (
      <Layout
        sidebar={null}
        inspector={null}
        main={
          <div className="flex h-full flex-col items-center justify-center text-ink-3">
            <Loader2 className="h-5 w-5 animate-spin" />
            <div className="mt-2 text-sm">Loading memory…</div>
          </div>
        }
      />
    );
  }

  if (!status.exists) {
    return <MemoryEmpty status={status} onInitialized={() => { void memoryApi.status().then(setStatus); }} />;
  }

  return (
    <Layout
      sidebar={<MemorySidebar tree={tree} currentPath={currentPath} onSelect={onSelect} memoryChangeCounter={memoryChangeCounter} />}
      inspector={
        currentPath ? (
          <MemoryInspector currentPath={currentPath} memoryChangeCounter={memoryChangeCounter} />
        ) : (
          <div className="flex h-full items-center justify-center px-4 text-center text-xs text-ink-3">
            <span>No memory selected.</span>
          </div>
        )
      }
      main={
        <div className="flex h-full min-h-0 flex-col">
          <MemoryTopBar
            currentPath={currentPath}
            fileCount={status.fileCount}
            onBack={() => {
              setCurrentPath(undefined);
              setInspectorOpen(false);
            }}
          />
          <div className="min-h-0 flex-1 overflow-hidden">
            {currentPath ? (
              <MemoryFilePane path={currentPath} onNavigate={setCurrentPath} memoryChangeCounter={memoryChangeCounter} />
            ) : (
              <div className="flex h-full flex-col items-center justify-center px-6 py-10 text-center">
                <BookOpen className="h-6 w-6 text-ink-4" />
                <div className="mt-3 text-sm text-ink-2">Pick a memory from the tree.</div>
                <div className="mt-1 max-w-sm text-xs text-ink-3">
                  Facts, sessions, and preferences. Promote a fact to the KB from the file pane.
                </div>
              </div>
            )}
          </div>
        </div>
      }
    />
  );
}

function MemoryTopBar({
  currentPath,
  fileCount,
  onBack,
}: {
  currentPath: string | undefined;
  fileCount: number;
  onBack: () => void;
}) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line bg-paper px-3">
      {currentPath ? (
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to tree"
          className="-ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink lg:hidden"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
      ) : null}
      <BookOpen className="h-4 w-4 text-accent" aria-hidden="true" />
      <div className="meta">Memory</div>
      <div className="min-w-0 truncate font-mono text-xs text-ink-3">
        {currentPath ?? `${fileCount} memories`}
      </div>
    </div>
  );
}

function MemorySidebar({
  tree,
  currentPath,
  onSelect,
  memoryChangeCounter,
}: {
  tree: MemoryTreeResponse | null;
  currentPath: string | undefined;
  onSelect: (p: string) => void;
  memoryChangeCounter: number;
}) {
  const [sectionFiles, setSectionFiles] = useState<Record<string, MemoryTreeEntry[]>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const out: Record<string, MemoryTreeEntry[]> = {};
      for (const dir of SECTION_ORDER) {
        try {
          const t = await memoryApi.tree(dir.dir);
          out[dir.dir] = t.files;
        } catch {
          out[dir.dir] = [];
        }
      }
      if (!cancelled) setSectionFiles(out);
    })();
    return () => { cancelled = true; };
  }, [memoryChangeCounter]);

  const indexFile = tree?.files.find((f) => f.kind === "hub");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="hidden border-b border-line px-3 py-2.5 lg:block">
        <div className="meta">Memory</div>
        <div className="mt-0.5 text-xs text-ink-3">Facts, sessions, preferences.</div>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto py-1.5" aria-label="Memory tree">
        {indexFile ? (
          <div className="px-1.5">
            <TreeFile entry={indexFile} active={currentPath === indexFile.path} onSelect={onSelect} />
          </div>
        ) : (
          <div className="px-3 pb-1 pt-1 text-[11px] text-ink-4">Index not built yet.</div>
        )}
        {SECTION_ORDER.map(({ dir, label }) => {
          const entries = sectionFiles[dir] ?? [];
          return (
            <div key={dir} className="mt-2">
              <div className="flex items-center justify-between px-3 pb-1 pt-1">
                <div className="text-[10px] font-semibold uppercase tracking-widest text-ink-4">{label}</div>
                <div className="text-[10px] text-ink-4">{entries.length}</div>
              </div>
              {entries.length === 0 ? (
                <div className="px-3 pb-1 text-[11px] italic text-ink-4">Empty</div>
              ) : (
                <div className="flex flex-col gap-0.5 px-1.5 pb-1">
                  {entries.map((entry) => (
                    <TreeFile key={entry.path} entry={entry} active={currentPath === entry.path} onSelect={onSelect} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </nav>
    </div>
  );
}

function TreeFile({
  entry,
  active,
  onSelect,
}: {
  entry: MemoryTreeEntry;
  active: boolean;
  onSelect: (p: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(entry.path)}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
        active ? "bg-accent-soft/60 text-ink" : "text-ink-2 hover:bg-paper-3 hover:text-ink",
      )}
      title={entry.path}
    >
      <FileText className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden="true" />
      <span className="truncate">{entry.title}</span>
      <span className={cn("ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px]", KIND_COLORS[entry.kind])}>
        {entry.kind}
      </span>
    </button>
  );
}

function MemoryInspector({ currentPath, memoryChangeCounter }: { currentPath: string; memoryChangeCounter: number }) {
  const [file, setFile] = useState<MemoryFileResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFile(null);
    (async () => {
      try {
        const f = await memoryApi.file(currentPath);
        if (!cancelled) setFile(f);
      } catch {
        if (!cancelled) setFile(null);
      }
    })();
    return () => { cancelled = true; };
  }, [currentPath, memoryChangeCounter]);

  const fm = file?.frontmatter;
  const tags = Array.isArray(fm?.tags) ? (fm!.tags as string[]) : [];
  const kind = file?.kind ?? kindOfRel(currentPath);

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b border-line px-3 py-2.5">
        <div className="meta">Inspector</div>
        <div className="mt-1.5 flex items-center gap-2">
          {kind ? (
            <span className={cn("rounded-full px-1.5 py-0.5 text-[10px]", KIND_COLORS[kind])}>{kind}</span>
          ) : null}
          <span className="truncate font-mono text-xs text-ink-3">{currentPath}</span>
        </div>
      </div>
      <div className="space-y-3 px-3 py-3 text-xs">
        <DefRow label="Created" value={fm?.created ? String(fm.created) : undefined} />
        <DefRow label="Updated" value={fm?.updated ? String(fm.updated) : undefined} />
        <DefRow label="Source" value={fm?.source ? String(fm.source) : undefined} />
        {fm?.["promoted-from"] ? <DefRow label="Promoted from" value={String(fm["promoted-from"])} /> : null}
        {fm?.["promoted_from"] ? <DefRow label="Promoted from" value={String(fm["promoted_from"])} /> : null}
        {tags.length > 0 ? (
          <div>
            <div className="meta mb-1">Tags</div>
            <div className="flex flex-wrap gap-1">
              {tags.map((t) => (
                <span key={t} className="rounded-md bg-paper-3 px-1.5 py-0.5 font-mono text-[10px] text-ink-2 ring-1 ring-line">
                  {t}
                </span>
              ))}
            </div>
          </div>
        ) : null}
        {file?.frontmatterError ? (
          <div className="rounded-md border border-line bg-paper-2 px-2 py-2 text-[11px] text-error">{file.frontmatterError}</div>
        ) : null}
        {kind === "fact" && !currentPath.startsWith("index") ? (
          <div className="rounded-md border border-line bg-paper-2 px-2 py-2 text-[11px] text-ink-3">
            This fact can be promoted to the KB from the file pane.
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DefRow({ label, value }: { label: string; value: string | undefined }) {
  if (!value) return null;
  return (
    <div>
      <div className="meta mb-0.5">{label}</div>
      <div className="break-words text-xs text-ink">{value}</div>
    </div>
  );
}

function MemoryFilePane({
  path,
  onNavigate,
  memoryChangeCounter,
}: {
  path: string;
  onNavigate: (p: string | undefined) => void;
  memoryChangeCounter: number;
}) {
  const [file, setFile] = useState<MemoryFileResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [dest, setDest] = useState("");
  const [promoting, setPromoting] = useState(false);
  const [promoteError, setPromoteError] = useState<string | null>(null);
  const [promotedPath, setPromotedPath] = useState<string | null>(null);

  const isIndex = path === "index.md";
  const kind = file?.kind ?? kindOfRel(path);
  const canEdit = !isIndex;
  const canPromote = kind === "fact" && !isIndex;

  const fetchFile = useCallback(async () => {
    try {
      const f = await memoryApi.file(path);
      setFile(f);
      setError(null);
    } catch {
      setError("Could not load this memory.");
      setFile(null);
    }
  }, [path]);

  useEffect(() => {
    setFile(null);
    setError(null);
    setEditing(false);
    setPromotedPath(null);
    setPromoteError(null);
    void fetchFile();
  }, [fetchFile, memoryChangeCounter]);

  // Keyboard: Ctrl/Cmd+S saves, Esc cancels.
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        void handleSave();
      } else if (e.key === "Escape") {
        e.preventDefault();
        setEditing(false);
        setDraft("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const startEdit = () => {
    setDraft(file?.rawContent ?? "");
    setEditing(true);
  };
  const cancelEdit = () => {
    setEditing(false);
    setDraft("");
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await memoryApi.put(path, draft);
      if (res.ok) {
        setEditing(false);
        setDraft("");
        await fetchFile();
      } else {
        setError(res.detail ?? `Save failed (${res.reason ?? "unknown"})`);
      }
    } catch {
      setError("Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handlePromote = async () => {
    setPromoting(true);
    setPromoteError(null);
    setPromotedPath(null);
    try {
      const res = await memoryApi.promote(path, dest.trim() || undefined);
      if (res.ok && res.promotedPath) {
        setPromotedPath(res.promotedPath);
      } else {
        setPromoteError(res.detail ?? `Promote failed (${res.reason ?? "unknown"})`);
      }
    } catch {
      setPromoteError("Promote failed");
    } finally {
      setPromoting(false);
    }
  };

  if (!file && !error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-ink-3">
        <Loader2 className="h-5 w-5 animate-spin" />
        <div className="text-xs">Loading {path}…</div>
      </div>
    );
  }

  if (!file) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <FileText className="h-6 w-6 text-ink-4" />
        <div className="mt-3 text-sm text-ink-2">Could not load this memory.</div>
        <div className="mt-1 max-w-sm text-xs text-ink-3">{error}</div>
        <button type="button" onClick={() => onNavigate(undefined)} className="btn-ghost mt-3 inline-flex h-8 items-center gap-1.5 px-3 text-xs">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to tree
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-line px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {kind ? (
            <span className={cn("rounded-full px-1.5 py-0.5 text-[10px]", KIND_COLORS[kind])}>{kind}</span>
          ) : null}
          <div className="min-w-0 truncate font-mono text-xs text-ink-3">{path}</div>
          <div className="ml-auto text-[10px] uppercase tracking-meta text-ink-4">
            Updated {formatTime(file.mtime ?? file.frontmatter?.updated as string | undefined)}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {canEdit ? (
            editing ? (
              <>
                <button type="button" onClick={() => void handleSave()} disabled={saving} className="btn-primary inline-flex h-7 items-center gap-1 px-2 text-xs">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save
                </button>
                <button type="button" onClick={cancelEdit} className="btn-ghost inline-flex h-7 items-center gap-1 px-2 text-xs">
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              </>
            ) : (
              <button type="button" onClick={startEdit} className="btn-ghost inline-flex h-7 items-center gap-1 px-2 text-xs">
                <Pencil className="h-3.5 w-3.5" /> Edit
              </button>
            )
          ) : null}
          {canPromote ? (
            <>
              <input
                type="text"
                value={dest}
                onChange={(e) => setDest(e.target.value)}
                placeholder="dest (default: memory)"
                list="memory-promote-dests"
                aria-label="KB destination folder"
                className="h-7 w-44 rounded-md border border-line bg-paper-2 px-2 text-xs text-ink placeholder:text-ink-4 focus:border-accent focus:outline-none"
              />
              <datalist id="memory-promote-dests">
                <option value="memory" />
                <option value="knowledge" />
                <option value="system" />
              </datalist>
              <button
                type="button"
                onClick={handlePromote}
                disabled={promoting}
                className="btn-ghost inline-flex h-7 items-center gap-1 px-2 text-xs disabled:opacity-50"
              >
                {promoting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUpRight className="h-3.5 w-3.5" />}
                Promote to KB
              </button>
            </>
          ) : null}
        </div>
        {promotedPath ? (
          <div className="mt-2 flex items-center gap-1.5 text-xs text-success">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Promoted to the KB:</span>
            <a href={`/kb?path=${encodeURIComponent(promotedPath)}`} className="font-mono text-accent underline-offset-2 hover:underline">
              {promotedPath}
            </a>
          </div>
        ) : null}
        {promoteError ? <div className="mt-2 text-xs text-error">{promoteError}</div> : null}
        {error ? <div className="mt-2 text-xs text-error">{error}</div> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {editing ? (
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            autoFocus
            className="h-full min-h-[60vh] w-full resize-none whitespace-pre-wrap break-words rounded-md border border-line bg-paper-2 p-3 font-mono text-xs leading-relaxed text-ink focus:border-accent focus:outline-none"
          />
        ) : (
          <div className="markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>
              {file.body}
            </ReactMarkdown>
          </div>
        )}
      </div>
    </div>
  );
}

function MemoryEmpty({
  status,
  onInitialized,
}: {
  status: MemoryStatusResponse;
  onInitialized: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const init = async () => {
    setBusy(true);
    setError(null);
    try {
      await memoryApi.init();
      onInitialized();
    } catch {
      setError("Could not initialize the memory store.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layout
      sidebar={null}
      inspector={null}
      main={
        <div className="flex h-full flex-col items-center justify-center px-6 text-center">
          <BookOpen className="h-6 w-6 text-ink-4" />
          <div className="mt-3 text-sm text-ink-2">No memory store yet.</div>
          <div className="mt-1 max-w-sm text-xs text-ink-3">
            This creates <span className="font-mono">facts/</span>,{" "}
            <span className="font-mono">sessions/</span>, <span className="font-mono">preferences/</span>, and an{" "}
            <span className="font-mono">index.md</span> under{" "}
            <span className="font-mono text-ink-2">{status.root}</span>.
          </div>
          <button type="button" onClick={init} disabled={busy} className="btn-primary mt-4 inline-flex h-9 items-center gap-1.5 px-3 text-sm disabled:opacity-60">
            {busy ? "Initializing…" : "Initialize memory store"}
          </button>
          {error ? <div className="mt-3 text-xs text-error">{error}</div> : null}
        </div>
      }
    />
  );
}
