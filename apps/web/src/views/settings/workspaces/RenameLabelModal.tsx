import { useEffect, useState } from "react";
import { Save, X } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { setLabel } from "@/lib/workspace-labels";

interface Props {
	open: boolean;
	cwd: string;
	currentLabel: string;
	onClose: () => void;
	onSaved: () => void;
}

/** Modal for renaming a workspace's custom display label. */
export function RenameLabelModal({ open, cwd, currentLabel, onClose, onSaved }: Props) {
	const [label, setLabelValue] = useState(currentLabel);

	useEffect(() => {
		if (open) setLabelValue(currentLabel);
	}, [open, currentLabel]);

	return (
		<Modal open={open} onClose={onClose} widthClass="max-w-md">
			<div className="flex h-11 items-center gap-2 border-b border-line px-3">
				<div className="min-w-0 flex-1">
					<div className="font-mono text-xs font-semibold text-ink">Rename workspace</div>
					<div className="text-xs text-ink-3">Custom display name for this workspace</div>
				</div>
				<Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
					<X className="h-4 w-4" />
				</Button>
			</div>
			<div className="space-y-3 overflow-auto p-4">
				<label className="block">
					<div className="meta mb-1">Display name</div>
					<input
						className="field h-9 w-full px-2 font-mono text-sm"
						type="text"
						value={label}
						onChange={(e) => setLabelValue(e.target.value)}
						placeholder={currentLabel || "Enter custom name"}
						autoFocus
					/>
				</label>
				<p className="text-xs text-ink-3">
					Only affects this browser. Leave empty to restore the derived name.
				</p>
			</div>
			<div className="flex items-center justify-between gap-2 border-t border-line px-3 py-3">
				<Button variant="ghost" size="sm" onClick={onClose}>
					Cancel
				</Button>
				<Button
					variant="primary"
					size="sm"
					onClick={() => {
						setLabel(cwd, label);
						onSaved();
					}}
				>
					<Save className="h-3.5 w-3.5" />
					Save
				</Button>
			</div>
		</Modal>
	);
}
