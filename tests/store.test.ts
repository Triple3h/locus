import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseMarkdown, renderMarkdown } from "../src/core/frontmatter.js";
import {
  getDoc,
  initStore,
  listDocs,
  PathSecurityError,
  pruneTrash,
  readAllowedFile,
  softDeleteDocFile,
  writeDocFile,
} from "../src/core/store.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix = "wiki-mem-store-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("frontmatter", () => {
  test("parses inline arrays, block arrays, nested triggers, and quoted scalars", () => {
    const raw = `---
id: fact-maven
kind: fact
title: "Internal Maven: Nexus [Corp]"
summary: 'Settings & mirrors: internal only'
tags:
  - java
  - maven
triggers:
  files: ["pom.xml", "build.gradle.kts"]
  errorPatterns:
    - "Could not transfer artifact"
    - "PKIX path building failed"
updated_at: 2026-12-29
---

# Body

Use \`mvn -s ~/.m2/settings-corp.xml\`.
`;
    const parsed = parseMarkdown(raw);
    expect(parsed.hasFrontmatter).toBe(true);
    expect(parsed.frontmatter.id).toBe("fact-maven");
    expect(parsed.frontmatter.title).toBe("Internal Maven: Nexus [Corp]");
    expect(parsed.frontmatter.summary).toBe("Settings & mirrors: internal only");
    expect(parsed.frontmatter.tags).toEqual(["java", "maven"]);
    expect(parsed.frontmatter.triggers).toEqual({
      files: ["pom.xml", "build.gradle.kts"],
      errorPatterns: ["Could not transfer artifact", "PKIX path building failed"],
    });
    expect(parsed.body).toContain("Use `mvn -s ~/.m2/settings-corp.xml`.");
  });

  test("round-trips serialized frontmatter losslessly", () => {
    const rendered = renderMarkdown(
      {
        id: "pitfall-grpc",
        kind: "wiki",
        title: "macOS arm64: gRPC native build #123",
        summary: "Set TARGET_ARCH & avoid 1.4.x",
        tags: ["macos", "arm64"],
        invalidate_when: "SDK >= 1.5.0",
        verified_at: "2026-12-29",
        updated_at: "2026-12-29",
      },
      "# Root Cause\n\nDetails here.",
    );
    const parsed = parseMarkdown(rendered);
    expect(parsed.frontmatter.title).toBe("macOS arm64: gRPC native build #123");
    expect(parsed.frontmatter.invalidate_when).toBe("SDK >= 1.5.0");
    expect(parsed.frontmatter.tags).toEqual(["macos", "arm64"]);
  });
});

describe("store & path security", () => {
  test("initStore creates structure idempotently and supports examples", () => {
    const root = makeTempDir();
    const first = initStore(root, { withExamples: true });
    expect(first.created).toContain("facts/");
    expect(first.created).toContain("wiki/");
    expect(first.created).toContain("raw/");
    expect(first.created).toContain("facts/maven.md");

    const second = initStore(root, { withExamples: true });
    expect(second.created).toEqual([]);
  });

  test("blocks path traversal, absolute paths, raw/ writes, and symlink escapes", () => {
    const root = makeTempDir();
    const outside = makeTempDir("wiki-mem-outside-");
    const secretFile = path.join(outside, "secret.md");
    fs.writeFileSync(secretFile, "TOP SECRET", "utf8");
    initStore(root);

    const writeAttempts = [
      "../escape.md",
      "facts/../../escape.md",
      "/etc/passwd",
      "raw/source.md",
      "index.md",
      "log.md",
      ".cache/evil.md",
      "facts/.hidden.md",
      "facts/no-extension.txt",
    ];
    for (const badPath of writeAttempts) {
      expect(() =>
        writeDocFile(root, {
          path: badPath,
          title: "Bad",
          summary: "Bad",
          content: "Body",
        }),
      ).toThrow(PathSecurityError);
    }

    // Symlink escape inside facts/
    const symlinkPath = path.join(root, "facts", "link.md");
    fs.symlinkSync(secretFile, symlinkPath);
    expect(() => getDoc(root, "facts/link.md")).toThrow(PathSecurityError);
    expect(() => readAllowedFile(root, "facts/link.md")).toThrow(PathSecurityError);
    // listDocs silently skips escaping symlinks
    expect(listDocs(root, "fact")).toEqual([]);

    // raw/ is read-only: reading works, writing fails
    fs.writeFileSync(path.join(root, "raw", "notes.txt"), "raw reference", "utf8");
    expect(readAllowedFile(root, "raw/notes.txt")?.content).toBe("raw reference");
    expect(() => readAllowedFile(root, ".cache/index.sqlite")).toThrow(PathSecurityError);
    expect(() => readAllowedFile(root, "../secret.md")).toThrow(PathSecurityError);
  });

  test("soft deletes documents into .trash/ and prunes expired items", () => {
    const root = makeTempDir();
    initStore(root);
    writeDocFile(root, {
      path: "wiki/old-note.md",
      title: "Old Note",
      summary: "To be deleted",
      content: "Body text",
      meta: { invalidate_when: "always" },
    });

    const del = softDeleteDocFile(root, "wiki/old-note.md", "obsolete");
    expect(getDoc(root, "wiki/old-note.md")).toBeNull();
    const trashAbs = path.join(root, del.trashPath);
    expect(fs.existsSync(trashAbs)).toBe(true);
    expect(fs.readFileSync(trashAbs, "utf8")).toContain("Body text");

    // Backdate trash file 40 days and prune with 30-day retention
    const oldTime = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    fs.utimesSync(trashAbs, oldTime, oldTime);
    expect(pruneTrash(root, 30)).toBe(1);
    expect(fs.existsSync(trashAbs)).toBe(false);
  });
});
