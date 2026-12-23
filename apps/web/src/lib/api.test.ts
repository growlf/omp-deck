/**
 * Unit tests for the shared api request wrapper — the substrate every
 * lib/*-api.ts module delegates to. fetch is stubbed at globalThis.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { api, ApiError } from "./api.ts";

const originalFetch = globalThis.fetch;

type FetchCall = { url: string; init?: RequestInit };

let calls: FetchCall[];
let nextResponse: { status: number; body: unknown; asJson?: boolean };

function installFetchStub() {
  calls = [];
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const { status, body } = nextResponse;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
      json: async () => body as unknown,
    } as Response;
  }) as typeof fetch;
}

function respond(status: number, body: unknown) {
  nextResponse = { status, body };
}

beforeEach(installFetchStub);
afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("ApiError", () => {
  test("extracts the server error code from a JSON payload", async () => {
    respond(409, { code: "session-live", error: "Session is live" });
    const err = await api.abortSession("s-1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).code).toBe("session-live");
  });

  test("code is undefined for a non-JSON payload", async () => {
    nextResponse = { status: 500, body: "<html>proxy error</html>" };
    const err = await api.abortSession("s-1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBeUndefined();
    expect((err as ApiError).payload).toContain("proxy error");
  });
});

describe("request URL building", () => {
  test("listSessions with cwd encodes the query", async () => {
    respond(200, { sessions: [] });
    await api.listSessions("/home/me/Projects/omp-deck");
    expect(calls[0].url).toBe("/api/sessions?cwd=%2Fhome%2Fme%2FProjects%2Fomp-deck");
  });

  test("listSessions without cwd omits the query", async () => {
    respond(200, { sessions: [] });
    await api.listSessions();
    expect(calls[0].url).toBe("/api/sessions");
  });

  test("sessionLease encodes the session id", async () => {
    respond(200, { live: true });
    await api.sessionLease("id/with spaces");
    expect(calls[0].url).toBe("/api/sessions/id%2Fwith%20spaces/lease");
  });
});

describe("request bodies", () => {
  test("createSession POSTs JSON with content-type", async () => {
    respond(200, { sessionId: "s-1" });
    await api.createSession({ cwd: "/tmp/x" });
    const init = calls[0].init as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ cwd: "/tmp/x" }));
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
  });

  test("error path throws before parsing the body", async () => {
    nextResponse = { status: 500, body: "boom" };
    await expect(api.listWorkspaces()).rejects.toBeInstanceOf(ApiError);
    expect(calls[0].url).toBe("/api/workspaces");
  });
});
