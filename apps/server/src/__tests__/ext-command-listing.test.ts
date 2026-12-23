import { describe, expect, it } from "bun:test";
import { listExtensionCommands } from "../ext-commands.ts";
import type { AgentSessionLike } from "../ext-commands.ts";

function mockSession(commands: { name: string; description?: string; extensionPath: string }[]): AgentSessionLike {
  return {
    extensionRunner: {
      getRegisteredCommands: (_reserved?: ReadonlySet<string>) =>
        commands.map(c => ({ ...c, handler: async () => {} })),
    },
  };
}

describe("listExtensionCommands", () => {
  it("returns empty for missing runner", () => {
    expect(listExtensionCommands(undefined)).toEqual([]);
    expect(listExtensionCommands({})).toEqual([]);
  });

  it("projects runner commands to picker rows", () => {
    const entries = listExtensionCommands(mockSession([
      { name: "kb-review", description: "Review a KB article", extensionPath: "/x/index.ts" },
      { name: "maintenance-gate", description: "Gate", extensionPath: "/y/index.ts" },
    ]));
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ name: "kb-review", scope: "extension", description: "Review a KB article" });
  });

  it("drops commands whose handler path is missing (defensive)", () => {
    const entries = listExtensionCommands(mockSession([
      { name: "ok", description: "Ok", extensionPath: "/x" },
    ]));
    expect(entries.map(e => e.name)).toEqual(["ok"]);
  });
});
