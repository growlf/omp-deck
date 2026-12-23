import { useState } from "react";
import { Trash2, X } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";

/**
 * Extract the server's `{ error: "..." }` body out of the throw from `api.ts`,
 * which wraps failures as `HTTP <status> <path>: <body>`. Falls back to the
 * raw message when the body is unparseable.
 */
export function serverErrorMessage(e: unknown): string {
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

interface Props {
	open: boolean;
	cwd: string;
	onClose: () => void;
	onConfirm: () => Promise<void>;
}

/** Confirmation modal for removing a workspace (unpinning it). */
export function ConfirmRemoveModal({ open, cwd, onClose, onConfirm }: Props) {
	const [removing, setRemoving] = useState(false);
	const [error, setError] = useState<string | undefined>();

	async function handleRemove(): Promise<void> {
		setRemoving(true);
		setError(undefined);
		try {
			await onConfirm();
		} catch (e) {
			// Surface the failure inline and stay open so the user can retry
			// or cancel — an invisible banner behind this overlay is how the
			// remove flow silently no-ops.
			setError(serverErrorMessage(e));
		} finally {
			setRemoving(false);
		}
	}

	return (
		<Modal open={open} onClose={onClose} widthClass="max-w-md">
			<div className="flex h-11 items-center gap-2 border-b border-line px-3">
				<div className="min-w-0 flex-1">
					<div className="font-mono text-xs font-semibold text-ink">Remove workspace</div>
					<div className="text-xs text-ink-3">Unpins this workspace from the config</div>
				</div>
				<Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
					<X className="h-4 w-4" />
				</Button>
			</div>
			<div className="space-y-3 overflow-auto p-4">
				<p className="text-sm text-ink-2">
					Removing this workspace only unpins it from the configuration. Nothing on disk is
					deleted — the directory stays on disk and can be pinned again later.
				</p>
				<div className="rounded-md border border-line bg-paper-2 px-3 py-2 font-mono text-xs text-ink-3 break-all">
					{cwd}
				</div>
				{error ? (
					<div
						role="alert"
						className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 font-mono text-xs text-danger"
					>
						{error}
					</div>
				) : null}
			</div>
			<div className="flex items-center justify-between gap-2 border-t border-line px-3 py-3">
				<Button variant="ghost" size="sm" onClick={onClose}>
					Cancel
				</Button>
				<Button
					variant="danger"
					size="sm"
					onClick={() => void handleRemove()}
					disabled={removing}
				>
					<Trash2 className="h-3.5 w-3.5" />
					{removing ? "Removing..." : "Remove"}
				</Button>
			</div>
		</Modal>
	);
}
