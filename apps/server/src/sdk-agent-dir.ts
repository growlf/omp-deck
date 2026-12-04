import os from "node:os";
import path from "node:path";

/**
 * The SDK's own agent tree — skills, agents, sessions, auth live under it.
 * In the container this is ~/.omp/agent (the skills bind mount target).
 *
 * PI_CODING_AGENT_DIR, if set, wins (same convention the SDK documents).
 */
export function resolveSdkAgentDir(): string {
	const override = process.env.PI_CODING_AGENT_DIR?.trim();
	return override || path.join(os.homedir(), ".omp", "agent");
}
