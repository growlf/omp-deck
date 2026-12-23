/**
 * Extension-command dispatch helper.
 *
 * The deck's normal slash-command path (deck-slash-commands.ts + dispatchSlashCommand)
 * covers deck-native commands (DB ops) and ACP builtins. Extension-registered
 * slash commands live on the SDK's ExtensionRunner but aren't surfaced by the
 * deck. This module projects the runner's registered commands into picker
 * rows and dispatches them through the same `runner.runScoped` path the
 * SDK uses — keeping the deck picker truthful about what it can run.
 *
 * Scope is "extension" so the picker renders it distinctly from deck-native
 * commands; both are "live, session-bound, slash-capable" but the badge
 * lets the user tell which kind they're picking.
 */

import type { SlashCommand } from "@omp-deck/protocol";

export interface AgentSessionLike {
  extensionRunner?: {
    getRegisteredCommands?: (reserved?: ReadonlySet<string>) => Array<{
      name: string;
      extensionPath: string;
      description?: string;
      handler: (args: string, ctx: unknown) => Promise<void> | void;
    }>;
    createCommandContext?: (extensionPath?: string) => unknown;
    runScoped?: (fn: () => Promise<void> | void) => Promise<void>;
  };
}

/**
 * Project the session's registered extension commands into picker rows.
 * Returns [] when the session is absent or exposes no runner (e.g. tailer-backed
 * external sessions, or a session that hasn't wired its runner yet).
 */
export function listExtensionCommands(
  session: AgentSessionLike | undefined,
): SlashCommand[] {
  const runner = session?.extensionRunner;
  if (!runner?.getRegisteredCommands) return [];
  let cmds;
  try {
    cmds = runner.getRegisteredCommands();
  } catch {
    return [];
  }
  if (!Array.isArray(cmds)) return [];
  const out: SlashCommand[] = [];
  for (const c of cmds) {
    if (!c || typeof c.name !== "string" || !c.name) continue;
    const entry: SlashCommand = {
      name: c.name,
      scope: "extension",
    };
    if (c.description) entry.description = c.description;
    out.push(entry);
  }
  return out;
}

/**
 * Dispatch a leading slash command via the session's ExtensionRunner.
 * Parses "/name args" the same way the SDK's agent session does. Returns
 * "fallthrough" when the name isn't an extension command, "consumed" when
 * the handler ran, "failed" when the handler threw.
 *
 * Note: the handler itself is expected to emit a synthetic round-trip —
 * the deck emits the user/assistant bubbles via dispatchExtensionCommand's
 * caller.
 */
export async function dispatchExtensionCommand(
  session: AgentSessionLike,
  text: string,
): Promise<
  | { kind: "fallthrough" }
  | { kind: "consumed"; output: string }
  | { kind: "failed"; output: string }
> {
  if (!text.startsWith("/")) return { kind: "fallthrough" };
  const runner = session.extensionRunner;
  if (!runner?.getRegisteredCommands) return { kind: "fallthrough" };
  // Parse "/name args" the same way the SDK does: first space splits name from args.
  const body = text.slice(1);
  const spaceIdx = body.indexOf(" ");
  const commandName = spaceIdx >= 0 ? body.slice(0, spaceIdx) : body;
  const args = spaceIdx >= 0 ? body.slice(spaceIdx + 1).trim() : "";
  if (!commandName) return { kind: "fallthrough" };
  let commands;
  try {
    commands = runner.getRegisteredCommands();
  } catch {
    return { kind: "fallthrough" };
  }
  if (!Array.isArray(commands)) return { kind: "fallthrough" };
  const command = commands.find((c) => c?.name === commandName);
  if (!command) return { kind: "fallthrough" };
  let ctx: unknown;
  try {
    ctx = runner.createCommandContext?.(command.extensionPath);
    if (ctx === undefined) ctx = {};
  } catch (err) {
    return { kind: "failed", output: `Slash command error: ${String((err as Error).message ?? err)}` };
  }
  try {
    if (runner.runScoped) {
      await runner.runScoped(() => command.handler(args, ctx));
    } else {
      await command.handler(args, ctx);
    }
    return { kind: "consumed", output: `Ran /${commandName}` };
  } catch (err) {
    return { kind: "failed", output: `Slash command error: ${String((err as Error).message ?? err)}` };
  }
}
