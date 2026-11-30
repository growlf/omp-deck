import type { WorkspaceEntry } from "@omp-deck/protocol";
import { Pin, PinOff, Pencil, RotateCw, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { getLabel } from "@/lib/workspace-labels";

export type WorkspaceRowType = "default" | "pinned" | "recent";

const badgeTone: Record<WorkspaceRowType, "accent" | "success" | "muted"> = {
	default: "accent",
	pinned: "success",
	recent: "muted",
};

/** deriveLabel-style name (last path segment) — mirrors the server's helper. */
function derivedName(cwd: string): string {
	if (!cwd) return "(unknown)";
	const parts = cwd.split(/[\\/]/).filter(Boolean);
	return parts[parts.length - 1] ?? cwd;
}

interface WorkspaceRowProps {
	entry: WorkspaceEntry;
	type: WorkspaceRowType;
	/** Disable every action button (read-only mode or an action in flight). */
	disabled?: boolean;
	onPin?: () => void;
	onUnpin?: () => void;
	onSetDefault?: () => void;
	onRename?: () => void;
	onRemove?: () => void;
}

/**
 * One workspace row. Displays the label (custom localStorage label from
 * `getLabel`, else the entry's derived name), the full path (muted), the
 * session count and a type badge. Raises events only — never opens modals.
 */
export function WorkspaceRow({
	entry,
	type,
	disabled = false,
	onPin,
	onUnpin,
	onSetDefault,
	onRename,
	onRemove,
}: WorkspaceRowProps) {
	const label = getLabel(entry.cwd) || entry.label || derivedName(entry.cwd);

	return (
		<div className="grid grid-cols-[1fr_110px_auto] items-center gap-3 px-3 py-2.5">
			{/* Label + path */}
			<div className="min-w-0">
				<div className="flex items-center gap-1.5">
					<span className="truncate font-medium text-sm text-ink">{label}</span>
					<Badge tone={badgeTone[type]}>{type}</Badge>
				</div>
				<div className="mt-0.5 truncate font-mono text-2xs text-ink-4" title={entry.cwd}>
					{entry.cwd}
				</div>
			</div>

			{/* Session count */}
			<div className="flex items-center justify-end">
				<span className="text-xs text-ink-3">
					{entry.sessionCount} session{entry.sessionCount === 1 ? "" : "s"}
				</span>
			</div>

			{/* Actions */}
			<div className="flex items-center justify-end gap-1">
				{type === "recent" ? (
					<Button
						variant="outline"
						size="sm"
						disabled={disabled}
						onClick={onPin}
						title="Pin (persist in config)"
					>
						<Pin className="h-3.5 w-3.5" />
						Pin
					</Button>
				) : null}
				{type === "pinned" ? (
					<Button
						variant="outline"
						size="sm"
						disabled={disabled}
						onClick={onUnpin}
						title="Unpin (remove from config)"
					>
						<PinOff className="h-3.5 w-3.5" />
						Unpin
					</Button>
				) : null}
				{type !== "default" ? (
					<Button
						variant="outline"
						size="sm"
						disabled={disabled}
						onClick={onSetDefault}
						title="Set as default"
					>
						<RotateCw className="h-3.5 w-3.5" />
						Set default
					</Button>
				) : null}
				{onRename ? (
					<Button variant="ghost" size="sm" title="Rename label" disabled={disabled} onClick={onRename}>
						<Pencil className="h-3.5 w-3.5" />
					</Button>
				) : null}
				{type === "pinned" ? (
					<Button
						variant="ghost"
						size="sm"
						disabled={disabled}
						onClick={onRemove}
						title="Remove"
						className="text-danger hover:bg-danger/10"
					>
						<Trash2 className="h-3.5 w-3.5" />
					</Button>
				) : null}
			</div>
		</div>
	);
}
