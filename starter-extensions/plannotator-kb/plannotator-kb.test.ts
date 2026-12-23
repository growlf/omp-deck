import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { homedir } from "node:os";

import {
  kbRoot,
  captureDir,
  captureFilePath,
  relToKb,
  isKbFile,
  isWithinRoot,
  parseAnnotateResponse,
  writeCapture,
} from "./index.ts";

const ENV_KEYS = ["OMP_DECK_KB_ROOT", "OMP_KB_CAPTURE_DIR", "HOME", "USERPROFILE"];

let saved: Record<string, string | undefined>;
let kbRootDir: string;
let homeDir: string;

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  kbRootDir = mkdtempSync(path.join(os.tmpdir(), "plannotator-kb-test-"));
  homeDir = mkdtempSync(path.join(os.tmpdir(), "plannotator-kb-home-"));
  process.env.OMP_DECK_KB_ROOT = kbRootDir;
  delete process.env.OMP_KB_CAPTURE_DIR;
  process.env.HOME = homeDir;
  process.env.USERPROFILE = homeDir;

  mkdirSync(path.join(kbRootDir, "articles"), { recursive: true });
  writeFileSync(
    path.join(kbRootDir, "articles", "hello.md"),
    "---\ntype: knowledge\ncreated: 2026-12-22\n---\n\n# Hello\n\nbody\n",
    "utf8",
  );
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  if (kbRootDir) rmSync(kbRootDir, { recursive: true, force: true });
  if (homeDir) rmSync(homeDir, { recursive: true, force: true });
});

describe("kbRoot", () => {
  test("trims and resolves OMP_DECK_KB_ROOT", () => {
    process.env.OMP_DECK_KB_ROOT = "  " + path.join(kbRootDir, "sub", "..", "sub") + "  ";
    expect(kbRoot()).toBe(path.resolve(path.join(kbRootDir, "sub", "..", "sub")));
  });

  test("defaults to homedir()/kb when unset", () => {
    delete process.env.OMP_DECK_KB_ROOT;
    expect(kbRoot()).toBe(path.join(homedir(), "kb"));
  });
});

describe("isWithinRoot", () => {
  test("accepts the root itself and paths inside it, rejects siblings", () => {
    const root = kbRoot();
    const inside = path.join(root, "articles", "hello.md");
    expect(isWithinRoot(root, root)).toBe(true);
    expect(isWithinRoot(inside, root)).toBe(true);
    expect(isWithinRoot(path.join(homeDir, "elsewhere", "x.md"), root)).toBe(false);
    expect(isWithinRoot(path.join(root, "..", "escape.md"), root)).toBe(false);
  });
});

describe("isKbFile", () => {
  test("accepts a .md file, rejects a directory", () => {
    expect(isKbFile(path.join(kbRootDir, "articles", "hello.md"))).toBe(true);
    expect(isKbFile(path.join(kbRootDir, "articles"))).toBe(false);
    expect(isKbFile(path.join(kbRootDir, "articles", "missing.md"))).toBe(false);
  });

  test("rejects non-.md files", () => {
    const txt = path.join(kbRootDir, "articles", "note.txt");
    writeFileSync(txt, "hi", "utf8");
    expect(isKbFile(txt)).toBe(false);
  });
});

describe("relToKb", () => {
  test("returns a forward-slash relative path inside the KB root", () => {
    const src = path.join(kbRootDir, "articles", "hello.md");
    expect(relToKb(src)).toBe("articles/hello.md");
    // even if the source path was passed with platform separators
    expect(relToKb(src.split(path.sep).join("/"))).toBe("articles/hello.md");
  });
});

describe("captureDir", () => {
  test("defaults to <kb>/captures/ (non-ephemeral, inside the root)", () => {
    expect(captureDir()).toBe(path.join(kbRootDir, "captures"));
    expect(captureDir()).not.toContain("thoughts");
  });

  test("rejects OMP_KB_CAPTURE_DIR outside the KB root", () => {
    process.env.OMP_KB_CAPTURE_DIR = path.join(homeDir, "outside");
    expect(() => captureDir()).toThrow(/outside the KB root/);
  });

  test("accepts OMP_KB_CAPTURE_DIR inside the KB root", () => {
    const inside = path.join(kbRootDir, "captures");
    process.env.OMP_KB_CAPTURE_DIR = inside;
    expect(captureDir()).toBe(inside);
  });
});

describe("captureFilePath", () => {
  test("names the file <timestamp>-<stem>-capture.md inside the capture dir", () => {
    const src = path.join(kbRootDir, "articles", "hello.md");
    const out = captureFilePath(src);
    expect(out).toBe(path.join(kbRootDir, "captures", path.basename(out)));
    expect(path.basename(out)).toMatch(/^.*-hello-capture\.md$/);
    // a second call with the same stem and same timestamp gets a -N suffix
  });

  test("suffixes the candidate when it already exists", () => {
    const src = path.join(kbRootDir, "articles", "hello.md");
    // captureFilePath only computes a path; pre-create the candidate so a suffix is forced.
    const dir = captureDir();
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const first = path.join(dir, `${stamp}-hello-capture.md`);
    writeFileSync(first, "placeholder", "utf8");
    const second = captureFilePath(src);
    // Stamp may roll between calls; assert shape and distinctness rather than identity.
    expect(path.basename(second)).toMatch(/^.*-hello-capture(-\d+)?\.md$/);
    expect(second).not.toBe(first);
  });
});

describe("parseAnnotateResponse", () => {
  test("accepts a well-formed handled response", () => {
    const parsed = parseAnnotateResponse({ status: "handled", result: { feedback: "ok", approved: true } });
    expect(parsed).toEqual({ feedback: "ok", approved: true });
  });

  test("treats an explicit approved:false as rejection (no throw)", () => {
    const parsed = parseAnnotateResponse({ status: "handled", result: { feedback: "no", approved: false } });
    expect(parsed.approved).toBe(false);
  });

  test("rejects missing approved (fail closed, never silently approved)", () => {
    expect(() =>
      parseAnnotateResponse({ status: "handled", result: { feedback: "x" } }),
    ).toThrow(/approved/);
  });

  test("rejects non-handled status", () => {
    expect(() =>
      parseAnnotateResponse({ status: "unavailable", error: "nope" }),
    ).toThrow(/nope/);
  });

  test("rejects a non-object result", () => {
    expect(() =>
      parseAnnotateResponse({ status: "handled", result: "nope" }),
    ).toThrow(/result/);
  });

  test("rejects non-string feedback", () => {
    expect(() =>
      parseAnnotateResponse({ status: "handled", result: { feedback: 42, approved: true } }),
    ).toThrow(/feedback/);
  });

  test("rejects non-boolean approved", () => {
    expect(() =>
      parseAnnotateResponse({ status: "handled", result: { feedback: "x", approved: "yes" } }),
    ).toThrow(/approved/);
  });
});

describe("writeCapture", () => {
  test("writes a capture file with type: knowledge, [[source link]], captured-from, and verbatim feedback", () => {
    const src = path.join(kbRootDir, "articles", "hello.md");
    const out = writeCapture(src, "  please fix this  ", true);
    expect(existsSync(out)).toBe(true);
    const body = readFileSync(out, "utf8");
    expect(body).toContain("type: knowledge");
    expect(body).not.toContain("type: capture");
    expect(body).toContain("[[articles/hello.md]]");
    expect(body).toContain("captured-from: [[articles/hello.md]]");
    expect(body).toContain("tags: [capture, src-hello]");
    expect(body).toContain("Review outcome: approved");
    expect(body).toContain("please fix this");
    // feedback trimmed
    expect(body).not.toContain("  please fix this  ");
  });

  test("rejects capture with an empty-feedback body using a placeholder", () => {
    const src = path.join(kbRootDir, "articles", "hello.md");
    const out = writeCapture(src, "", false);
    const body = readFileSync(out, "utf8");
    expect(body).toContain("_(no feedback provided)_");
    expect(body).toContain("Review outcome: rejected");
  });

  test("stays inside the capture dir (containment via captureDir)", () => {
    process.env.OMP_KB_CAPTURE_DIR = path.join(homeDir, "outside");
    expect(() =>
      writeCapture(path.join(kbRootDir, "articles", "hello.md"), "x", true),
    ).toThrow(/outside the KB root/);
  });
});
