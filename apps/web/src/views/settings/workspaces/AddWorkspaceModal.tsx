import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { api } from "@/lib/api";
import { normalizePath, parseWorkspaces } from "@/lib/workspace-list";
import { joinPosixPath, shortPath } from "@/lib/utils";
import { DirBrowser, type BrowseEntry } from "./DirBrowser";

export interface AddWorkspaceModalProps {
	open: boolean;
	onClose: () => void;
	pinnedRaw: string | undefined;
	onAdd: (path: string) => Promise<void>;
}

/**
 * Extract the server's `{ error: "..." }` body out of the throw from `api.ts`,
 * which wraps failures as `HTTP <status> <path>: <body>`. Falls back to the
 * raw message when the body is unparseable.
 */
function serverErrorMessage(e: unknown): string {
	const raw = e instanceof Error ? e.message : String(e);
	const m = raw.match(/\{.*\}/);
	if (m) {
		try {
			const parsed = JSON.parse(m[0]) as { error?: unknown };
			if (typeof parsed.error === "string" && parsed.error) return parsed.error;
		} catch {
			// fall through to the raw message
		}
	}
	return raw;
}

/** Parent directory of a normalized absolute path. Handles drive roots ("C:/"). */
function parentPath(p: string): string {
	const normalized = normalizePath(p);
	const idx = normalized.lastIndexOf("/");
	if (idx <= 0) return "/";
	const parent = normalized.slice(0, idx);
	if (parent.length === 2 && parent.endsWith(":")) return `${parent}/`;
	return parent;
}

export function AddWorkspaceModal({ open, onClose, pinnedRaw, onAdd }: AddWorkspaceModalProps) {
	const [activeTab, setActiveTab] = useState<"browse" | "path">("browse");
	const [browsePath, setBrowsePath] = useState<string | null>(null);
	const [browseEntries, setBrowseEntries] = useState<BrowseEntry[]>([]);
	const [loadingBrowse, setLoadingBrowse] = useState(false);
	const [browseValidated, setBrowseValidated] = useState(false);
	const [newFolderName, setNewFolderName] = useState("");
	const [defaultCwd, setDefaultCwd] = useState<string | null>(null);
	const [creating, setCreating] = useState(false);

	const [manualPath, setManualPath] = useState("");
	const [validating, setValidating] = useState(false);
	const [validated, setValidated] = useState(false);

	const [error, setError] = useState<string | undefined>();
	const [adding, setAdding] = useState(false);
	/** Captures the path being validated so stale async results don't overwrite
	 * a newer validation's result (e.g. path changed mid-request). */
	const validationPathRef = useRef<string | null>(null);

	const pinnedSet = useMemo(() => new Set(parseWorkspaces(pinnedRaw)), [pinnedRaw]);

	const loadBrowse = useCallback(async (path: string): Promise<void> => {
		setLoadingBrowse(true);
		try {
			const { entries } = await api.browseDir(path);
			setBrowseEntries(entries);
			setBrowsePath(path);
			setBrowseValidated(true);
			setError(undefined);
		} catch (e) {
			setBrowseValidated(false);
			setError(serverErrorMessage(e));
		} finally {
			setLoadingBrowse(false);
		}
	}, []);

	// Fresh start whenever the modal opens.
	useEffect(() => {
		if (!open) return;
		setActiveTab("browse");
		setBrowsePath(null);
		setBrowseEntries([]);
		setBrowseValidated(false);
		setDefaultCwd(null);
		setNewFolderName("");
		setManualPath("");
		setValidated(false);
		setValidating(false);
		setError(undefined);
		setAdding(false);
		validationPathRef.current = null;

		let cancelled = false;
		(async () => {
			try {
				const { defaultCwd } = await api.listWorkspaces();
				if (cancelled) return;
				setDefaultCwd(defaultCwd || null);
				if (defaultCwd) await loadBrowse(defaultCwd);
				else setError("Unable to initialize directory browser");
			} catch {
				if (!cancelled) setError("Unable to initialize directory browser");
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [open, loadBrowse]);

	function handleUp(): void {
		if (!browsePath) return;
		const parent = parentPath(browsePath);
		if (parent !== browsePath) void loadBrowse(parent);
	}

	async function handleCreateFolder(): Promise<void> {
		const name = newFolderName.trim();
		if (!name || !browsePath) return;
		if (name.includes("/") || name.includes("\\") || name === "." || name === "..") {
			setError("Folder name cannot contain slashes or be '.' or '..'");
			return;
		}
		const fullPath = joinPosixPath(browsePath, name);
		setCreating(true);
		try {
			await api.createDir(fullPath);
			setNewFolderName("");
			await loadBrowse(browsePath);
		} catch (e) {
			setError(serverErrorMessage(e));
		} finally {
			setCreating(false);
		}
	}

	async function handleValidate(): Promise<void> {
		const path = manualPath.trim();
		if (!path) return;
		const snap = path;
		setError(undefined);
		validationPathRef.current = path;
		setValidating(true);
		try {
			const res = await api.validatePath(path);
			if (validationPathRef.current === snap) {
				if (res.ok) {
					setValidated(true);
					setError(undefined);
				} else {
					setValidated(false);
					setError(serverErrorMessage(res.error));
				}
			}
		} catch (e) {
			if (validationPathRef.current === snap) {
				setValidated(false);
				setError(serverErrorMessage(e));
			}
		} finally {
			setValidating(false);
		}
	}

	const candidatePath = activeTab === "browse" ? browsePath : manualPath.trim() || null;
	const normalized = candidatePath ? normalizePath(candidatePath) : null;
	const isPinned = normalized ? pinnedSet.has(normalized) : false;
	const isDefault = normalized && defaultCwd ? normalized === normalizePath(defaultCwd) : false;
	const hasComma = normalized ? normalized.includes(",") : false;
	const candidateValid = activeTab === "browse" ? browseValidated : validated;
	const canAdd =
		!!normalized && !isPinned && !isDefault && !hasComma && candidateValid && !creating && !adding && !validating;

	async function handleAdd(): Promise<void> {
		if (!normalized || !canAdd) return;
		setAdding(true);
		try {
			await onAdd(normalized);
			onClose();
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		} finally {
			setAdding(false);
		}
	}

	return (
		<Modal open={open} onClose={onClose} widthClass="max-w-2xl">
			<div className="flex h-11 items-center gap-2 border-b border-line px-3">
				<div className="min-w-0 flex-1">
					<div className="font-mono text-xs font-semibold text-ink">Add workspace</div>
					<div className="text-xs text-ink-3">Browse the filesystem or type a path</div>
				</div>
				<Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
					<X className="h-4 w-4" />
				</Button>
			</div>

			{/* Tabs */}
			<div className="flex border-b border-line">
				<button
					type="button"
					onClick={() => setActiveTab("browse")}
					className={`px-4 py-2 text-sm font-medium ${
						activeTab === "browse"
							? "border-b-2 border-accent text-accent"
							: "text-ink-3 hover:text-ink"
					}`}
				>
					Browse
				</button>
				<button
					type="button"
					onClick={() => setActiveTab("path")}
					className={`px-4 py-2 text-sm font-medium ${
						activeTab === "path"
							? "border-b-2 border-accent text-accent"
							: "text-ink-3 hover:text-ink"
					}`}
				>
					Type path
				</button>
			</div>

			<div className="space-y-3 overflow-auto p-4">
				{activeTab === "browse" ? (
					<DirBrowser
						currentPath={browsePath}
						entries={browseEntries}
						loading={loadingBrowse}
						creating={creating}
						newFolderName={newFolderName}
						onNewFolderNameChange={setNewFolderName}
						onEnter={(path) => void loadBrowse(path)}
						onUp={handleUp}
						onCreate={() => void handleCreateFolder()}
					/>
				) : (
					<>
						<label className="block">
							<div className="meta mb-1">Workspace path</div>
							<input
								className={`field h-9 w-full px-2 font-mono text-sm ${
									validated ? "border-success/50" : ""
								}`}
								type="text"
								value={manualPath}
								onChange={(e) => {
									setManualPath(e.target.value);
									setValidated(false);
									setError(undefined);
									validationPathRef.current = null;
								}}
								placeholder="/home/user/projects/myapp"
							/>
						</label>
						<div className="flex gap-2">
							<Button
								variant="outline"
								size="sm"
								onClick={() => void handleValidate()}
								disabled={validating || !manualPath.trim()}
							>
								{validating ? "Validating..." : "Validate"}
							</Button>
							{validated && <Badge tone="success">Path exists</Badge>}
						</div>
					</>
				)}

				{isPinned ? (
					<div className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn">
						Already in the pinned list — remove it or pick another folder.
					</div>
				) : null}
				{isDefault ? (
					<div className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn">
						This is the current default workspace — it is already set and cannot be added as pinned.
					</div>
				) : null}
				{hasComma ? (
					<div className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn">
						Paths containing commas cannot be pinned.
					</div>
				) : null}

				{error ? (
					<div className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 font-mono text-xs text-danger">
						{error}
					</div>
				) : null}
			</div>

			<div className="flex items-center justify-between gap-2 border-t border-line px-3 py-3">
				<div className="text-xs text-ink-3">
					{activeTab === "browse"
						? browsePath
							? `Selected: ${shortPath(browsePath, 50)}`
							: "Select a folder to add"
						: validated
							? `${manualPath.trim()} — ready to add`
							: "Validate the path before adding"}
				</div>
				<div className="flex gap-2">
					<Button variant="ghost" size="sm" onClick={onClose}>
						Cancel
					</Button>
					<Button
						variant="primary"
						size="sm"
						onClick={() => void handleAdd()}
						disabled={!canAdd}
					>
						{adding ? "Adding..." : "Add workspace"}
					</Button>
				</div>
			</div>
		</Modal>
	);
}
