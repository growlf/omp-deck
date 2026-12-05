/**
 * Pill showing the running build's identity, next to the "omp·deck" title:
 *   - the omp-deck version (package.json)
 *   - the build ref — a git tag when one exists, otherwise the short commit
 *   - the `@oh-my-pi/pi-coding-agent` ("omp") SDK version in use
 *
 * Values come from the heartbeat frame; nothing renders until the first
 * heartbeat lands. The tooltip carries the full build SHA so the pill can stay
 * compact.
 */
import { useStore } from "@/lib/store";

export function VersionPill(): JSX.Element | null {
	const heartbeat = useStore((s) => s.heartbeat);
	if (!heartbeat) return null;

	const tooltip = [
		`omp-deck: v${heartbeat.version}`,
		`build: ${heartbeat.buildRef ?? "unknown"}`,
		heartbeat.buildSha ? `sha: ${heartbeat.buildSha}` : null,
		`omp: ${heartbeat.ompVersion}`,
	]
		.filter((line) => line !== null)
		.join("\n");

	return (
		<div
			className="hidden items-center gap-1.5 rounded-full border border-line bg-paper-2 px-2 py-[3px] font-mono text-[11px] leading-none text-ink-3 sm:inline-flex"
			title={tooltip}
			aria-label={`omp-deck version ${heartbeat.version}`}
		>
			<span className="font-medium text-ink-2">v{heartbeat.version}</span>
			{heartbeat.buildRef ? <span className="text-ink-4">{heartbeat.buildRef}</span> : null}
			<span className="text-ink-4">omp {heartbeat.ompVersion}</span>
		</div>
	);
}
