/**
 * Watcher rooted at the memory store. Fires a debounced `memory_changed`
 * broadcast on any mutation under the root and invalidates the
 * MemoryService so the next read sees fresh data.
 *
 * Gated by `OMP_DECK_WATCH_MEMORY`. Per-root errors degrade to no-op
 * (the cockpit still works; the UI just needs manual refresh on changes).
 */

import { existsSync, watch, type FSWatcher } from "node:fs";

import { broadcastBus } from "./broadcast-bus.ts";
import type { MemoryService } from "./memory-service.ts";
import { logger } from "./log.ts";

const log = logger("memory:watcher");

const DEBOUNCE_MS = 250;

export function startMemoryWatcher(service: MemoryService): () => void {
	if (process.env.OMP_DECK_WATCH_MEMORY === "0") {
		log.info("memory watcher disabled via OMP_DECK_WATCH_MEMORY=0");
		return () => {};
	}

	const root = service.root;
	if (!existsSync(root)) {
		log.warn(`memory root does not exist; watcher inactive: ${root}`);
		return () => {};
	}

	let watcher: FSWatcher | undefined;
	let pending: ReturnType<typeof setTimeout> | undefined;
	let disposed = false;

	const fire = (): void => {
		if (disposed) return;
		service.invalidate();
		broadcastBus.broadcast({ type: "memory_changed" });
	};

	const schedule = (): void => {
		clearTimeout(pending);
		pending = setTimeout(fire, DEBOUNCE_MS);
	};

	try {
		watcher = watch(root, { recursive: true, persistent: false }, () => {
			schedule();
		});
		watcher.on("error", (err) => {
			log.warn(`watcher error at ${root}, stopping`, err);
			try {
				watcher?.close();
			} catch {
				// best-effort
			}
			watcher = undefined;
		});
		log.info(`watching ${root} for memory_changed broadcasts`);
	} catch (err) {
		log.warn(`failed to start watcher at ${root} (cockpit will rely on manual refresh)`, err);
		watcher = undefined;
	}

	return function disposeWatcher(): void {
		disposed = true;
		if (pending) {
			clearTimeout(pending);
			pending = undefined;
		}
		if (watcher) {
			try {
				watcher.close();
			} catch {
				// best-effort
			}
			watcher = undefined;
		}
	};
}
