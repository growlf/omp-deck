import { test, expect } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

import { AUTH_PASSWORD, SESSIONS_DIR, STORAGE_STATE, TMP_DIR } from "./config.mjs";

// The deck's sessions root is the hermetic SESSIONS_DIR (see config.mjs).
// The SDK scans per-bucket subdirectories — a flat file at the root is
// invisible to the unscoped list path the browser's bootstrap uses, so the
// fixture lives under a bucket subdirectory.
const FILE = path.join(SESSIONS_DIR, "e2e-plan-1", "e2e-plan-session.jsonl");

/**
 * F6: /plan-flows — authed, a plan flow driven through its full lifecycle
 * becomes visible in the PlanFlowsPanel inside the session view, and the
 * approve gate gates the Approve button on valid consensus.
 *
 * Fixture mirrors watch-mode.e2e.ts (external tailer-backed session) so the
 * chat view renders; the flow itself is created via the real API so the
 * server-side state is what the panel reads.
 */
test.describe("F6", () => {
  test.use({ storageState: STORAGE_STATE });

  test("a created plan flow appears in the chat-view pane and expands to its detail", async ({ page, request }) => {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(
      FILE,
      JSON.stringify({
        type: "session",
        id: "e2e-plan-1",
        title: "e2e plan session",
        cwd: TMP_DIR,
        timestamp: new Date().toISOString(),
      }) + "\n",
      "utf8",
    );

    const login = await request.post("/login", {
      form: { password: AUTH_PASSWORD },
      maxRedirects: 0,
    });
    expect(login.status()).toBe(303);
    const setCookie = login.headers()["set-cookie"];
    expect(setCookie).toBeTruthy();
    const cookie = setCookie!.split(";")[0];

    const created = await request.post("/api/sessions", {
      headers: { cookie },
      data: { cwd: TMP_DIR, resumeFromPath: FILE, external: true },
    });
    expect(created.status()).toBe(200);

    const flowTitle = `e2e plan flow ${Date.now()}`;
    const flowRes = await request.post("/api/plan-flows", {
      headers: { cookie },
      data: { title: flowTitle, basePrompt: "smoke test" },
    });
    expect(flowRes.status()).toBe(201);
    const flowId = (await flowRes.json()).flow.id;

    // Drive the flow through its full lifecycle server-side: 3 reviews →
    // consensus wave → 3 consensus votes → 3-review wave (3 lenses, 1 option)
    // → awaiting-approval. All three lenses see "Option A" so consensus is
    // valid and the Approve button appears.
    for (const [i, lens] of (["correctness", "prior-art", "risks"] as const).entries()) {
      const r = await request.post(`/api/plan-flows/${flowId}/review`, {
        headers: { cookie },
        data: { lens, option: "Option A", summary: `review ${i}` },
      });
      expect(r.status(), `review ${lens}`).toBe(201);
    }
    for (const lens of ["consensus-correctness", "consensus-prior-art", "consensus-risks"]) {
      const r = await request.post(`/api/plan-flows/${flowId}/consensus`, {
        headers: { cookie },
        data: { lens, selectedOption: "Option A", summary: "vote" },
      });
      expect(r.status(), `consensus ${lens}`).toBe(201);
    }

    await page.goto("/", { waitUntil: "domcontentloaded" });

    // Select the external session from the sidebar (its title).
    await page.getByText("e2e plan session").first().click();
    await expect(page.getByRole("heading", { name: "Start a session" })).toBeHidden({ timeout: 15_000 });

    // The PlanFlowsPanel slim header is mounted in the chat view; expand it.
    await page.getByRole("button", { name: "Plan flows" }).first().click();

    // The new flow's title is listed.
    await expect(page.getByText(flowTitle).first()).toBeVisible({ timeout: 15_000 });

    // Expand the flow to see its detail + the approve gate (consensusValid).
    await page.getByText(flowTitle).first().click();
    await expect(page.getByText(/Options|Consensus/i).first()).toBeVisible({ timeout: 10_000 });

    const approve = page.getByRole("button", { name: /^Approve$/ }).first();
    await expect(approve).toBeVisible({ timeout: 15_000 });
    await approve.click();

    // The flow flips to approved: the pair-execution affordance appears.
    await expect(page.getByRole("button", { name: /Start pair/i }).first()).toBeVisible({ timeout: 10_000 });
  });
});
