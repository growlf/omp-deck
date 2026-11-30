import { useState } from "react";
import { Loader2, Plus } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { WorkspaceRow, type WorkspaceRowType } from "./WorkspaceRow";
import { useWorkspaces } from "./useWorkspaces";
import { AddWorkspaceModal } from "./AddWorkspaceModal";
import { RenameLabelModal } from "./RenameLabelModal";
import { ConfirmRemoveModal } from "./ConfirmRemoveModal";
import { getLabel } from "@/lib/workspace-labels";
import type { WorkspaceEntry } from "@omp-deck/protocol";

const READ_ONLY_BANNER = "Set in the launching shell; changes here won't take effect.";

function SectionCard({
	title,
	description,
	children,
}: {
	title: string;
	description: string;
	children: React.ReactNode;
}) {
	return (
		<div className="overflow-hidden rounded-md border border-line bg-paper">
			<div className="border-b border-line bg-paper-2 px-3 py-2">
				<div className="meta">{title}</div>
				<div className="mt-0.5 text-xs text-ink-3">{description}</div>
			</div>
			<div className="divide-y divide-line">{children}</div>
		</div>
	);
}

export function WorkspaceSection() {
	const { loading, error, groups, readOnly, pin, unpin, setDefault } = useWorkspaces();

	const [addOpen, setAddOpen] = useState(false);
	const [renameCwd, setRenameCwd] = useState<string | null>(null);
	const [removeCwd, setRemoveCwd] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const banner = error ?? actionError;
	const actionDisabled = readOnly || busy;

	function findEntry(cwd: string): WorkspaceEntry | null {
		if (groups.default?.cwd === cwd) return groups.default;
		return groups.pinned.find((e) => e.cwd === cwd) ?? groups.recent.find((e) => e.cwd === cwd) ?? null;
	}

	async function runAction(action: () => Promise<void>): Promise<void> {
		setActionError(null);
		setBusy(true);
		try {
			await action();
		} catch (e) {
			setActionError(e instanceof Error ? e.message : String(e));
		} finally {
			setBusy(false);
		}
	}

	// Propagate the error so the modal can show it inline and stay open.
	async function handleAdd(path: string): Promise<void> {
		setActionError(null);
		setBusy(true);
		try {
			await pin(path);
		} finally {
			setBusy(false);
		}
	}

	async function handleConfirmRemove(cwd: string): Promise<void> {
		setActionError(null);
		setBusy(true);
		try {
			await unpin(cwd);
			setRemoveCwd(null);
		} catch (e) {
			setActionError(e instanceof Error ? e.message : String(e));
		} finally {
			setBusy(false);
		}
	}

	const renameEntry = renameCwd ? findEntry(renameCwd) : null;
	const pinnedRaw = groups.pinned.map((e) => e.cwd).join(",");
	const empty = !loading && !groups.default && groups.pinned.length === 0 && groups.recent.length === 0;

	function renderRow(entry: WorkspaceEntry, type: WorkspaceRowType) {
		return (
			<WorkspaceRow
				key={entry.cwd}
				entry={entry}
				type={type}
				disabled={actionDisabled}
				onPin={type === "recent" ? () => void runAction(() => pin(entry.cwd)) : undefined}
				onUnpin={type === "pinned" ? () => void runAction(() => unpin(entry.cwd)) : undefined}
				onSetDefault={type !== "default" ? () => void runAction(() => setDefault(entry.cwd)) : undefined}
				onRename={() => setRenameCwd(entry.cwd)}
				onRemove={type === "pinned" ? () => setRemoveCwd(entry.cwd) : undefined}
			/>
		);
	}

	return (
		<div className="mx-auto max-w-4xl space-y-4">
			<div className="flex items-center justify-between">
				<div>
					<h1 className="text-xl font-semibold tracking-tight">Workspaces</h1>
					<p className="mt-1 text-sm text-ink-3">
						Manage pinned roots, default directory, and recent sessions.
					</p>
				</div>
				<Button
					variant="primary"
					size="sm"
					disabled={actionDisabled}
					onClick={() => setAddOpen(true)}
				>
					<Plus className="h-3.5 w-3.5" />
					Add workspace
				</Button>
			</div>

			{readOnly ? (
				<div className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn">
					{READ_ONLY_BANNER}
				</div>
			) : null}

			{banner ? (
				<div className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 font-mono text-xs text-danger">
					{banner}
				</div>
			) : null}

			{loading ? (
				<div className="flex items-center justify-center gap-2 py-12 text-sm text-ink-3">
					<Loader2 className="h-4 w-4 animate-spin" />
					Loading workspaces…
				</div>
			) : empty ? (
				<div className="rounded-md border border-dashed border-line bg-paper-2 p-6 text-center">
					<p className="text-sm text-ink-3">No workspaces yet. Add one to pin it for new sessions.</p>
					<Button
						variant="outline"
						size="sm"
						className="mt-3"
						disabled={actionDisabled}
						onClick={() => setAddOpen(true)}
					>
						<Plus className="h-3.5 w-3.5" />
						Add a workspace
					</Button>
				</div>
			) : (
				<>
					{groups.default ? (
						<SectionCard title="Default" description="Used for new sessions — never removable">
							{renderRow(groups.default, "default")}
						</SectionCard>
					) : null}
					{groups.pinned.length > 0 ? (
						<SectionCard title="Pinned" description="Persisted in OMP_DECK_WORKSPACES">
							{groups.pinned.map((entry) => renderRow(entry, "pinned"))}
						</SectionCard>
					) : null}
					{groups.recent.length > 0 ? (
						<SectionCard title="Recent" description="Discovered from sessions">
							{groups.recent.map((entry) => renderRow(entry, "recent"))}
						</SectionCard>
					) : null}
				</>
			)}

			{addOpen ? (
				<AddWorkspaceModal
					open
					onClose={() => setAddOpen(false)}
					pinnedRaw={pinnedRaw}
					onAdd={handleAdd}
				/>
			) : null}

			{renameCwd ? (
				<RenameLabelModal
					open
					cwd={renameCwd}
					currentLabel={renameEntry ? (getLabel(renameEntry.cwd) || renameEntry.label || renameEntry.cwd) : ""}
					onClose={() => setRenameCwd(null)}
					onSaved={() => setRenameCwd(null)}
				/>
			) : null}

			{removeCwd ? (
				<ConfirmRemoveModal
					open
					cwd={removeCwd}
					onClose={() => setRemoveCwd(null)}
					onConfirm={() => handleConfirmRemove(removeCwd)}
				/>
			) : null}
		</div>
	);
}
