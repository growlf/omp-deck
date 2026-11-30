import { ChevronUp, Folder, FolderPlus } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { shortPath } from "@/lib/utils";

export interface BrowseEntry {
	path: string;
	name: string;
	isDir: boolean;
}

interface DirBrowserProps {
	/** Absolute path currently being listed. */
	currentPath: string | null;
	entries: BrowseEntry[];
	loading: boolean;
	creating: boolean;
	newFolderName: string;
	onNewFolderNameChange: (name: string) => void;
	onEnter: (path: string) => void;
	onUp: () => void;
	onCreate: () => void;
}

/**
 * Folder-picker UI for the Add-workspace modal: lists immediate children of the
 * current directory, enters a folder on click, has an Up button and a
 * "New folder" input. State is owned by the parent (AddWorkspaceModal); this
 * component is purely presentational.
 */
export function DirBrowser({
	currentPath,
	entries,
	loading,
	creating,
	newFolderName,
	onNewFolderNameChange,
	onEnter,
	onUp,
	onCreate,
}: DirBrowserProps) {
	return (
		<>
			{/* Create new folder */}
			<div className="flex gap-2">
				<input
					className="field flex-1 h-8 px-2 font-mono text-xs"
					type="text"
					placeholder="New folder name..."
					value={newFolderName}
					disabled={!currentPath}
					onChange={(e) => onNewFolderNameChange(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") onCreate();
					}}
				/>
				<Button
					variant="outline"
					size="sm"
					onClick={onCreate}
					disabled={!currentPath || creating || !newFolderName.trim()}
				>
					<FolderPlus className="h-3.5 w-3.5" />
					{creating ? "Creating..." : "Create"}
				</Button>
			</div>

			{/* Up button */}
			{currentPath ? (
				<div className="flex items-center gap-2">
					<Button variant="ghost" size="sm" onClick={onUp} disabled={loading}>
						<ChevronUp className="h-3.5 w-3.5" />
						Up
					</Button>
					<span className="max-w-[300px] truncate font-mono text-2xs text-ink-4" title={currentPath}>
						{shortPath(currentPath, 40)}
					</span>
				</div>
			) : null}

			{/* Directory listing */}
			{loading ? (
				<div className="text-sm text-ink-3">Loading...</div>
			) : (
				<div className="max-h-64 overflow-auto rounded border border-line">
					{entries.length === 0 ? (
						<div className="p-3 text-center text-xs text-ink-3">Empty directory</div>
					) : (
						entries.map((entry) => (
							<button
								key={entry.path}
								type="button"
								onClick={() => {
									if (entry.isDir) onEnter(entry.path);
								}}
								disabled={!entry.isDir}
								className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors ${
									entry.isDir ? "hover:bg-paper-3" : "cursor-default text-ink-3"
								}`}
							>
								<Folder
									className={`h-4 w-4 shrink-0 ${entry.isDir ? "text-ink" : "opacity-40"}`}
								/>
								<span className="truncate">{entry.name}</span>
								{entry.isDir ? <span className="ml-auto text-2xs text-ink-3">Folder</span> : null}
							</button>
						))
					)}
				</div>
			)}
		</>
	);
}
