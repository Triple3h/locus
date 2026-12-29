import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseMarkdown, renderMarkdown } from "../src/core/frontmatter.js";
import {
  emptyTrashDir,
  getDoc,
  getTrashItem,
  initStore,
  listDocs,
  listTrashItems,
  PathSecurityError,
  pruneTrash,
  purgeTrashFile,
  readAllowedFile,
  restoreTrashFile,
  RevisionConflictError,
  softDeleteDocFile,
  TrashConflictError,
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

  test("lists, inspects, restores (with conflict modes), purges, and empties .trash/ safely", () => {
    const root = makeTempDir();
    initStore(root);

    writeDocFile(root, {
      path: "facts/maven.md",
      title: "Maven Mirror",
      summary: "Corp Nexus settings",
      content: "Use nexus.corp.local",
      meta: { tags: ["maven"] },
    });
    const del1 = softDeleteDocFile(root, "facts/maven.md", "temporary retire");

    const listed = listTrashItems(root, 30);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.originalPath).toBe("facts/maven.md");
    expect(listed[0]?.kind).toBe("fact");
    expect(listed[0]?.title).toBe("Maven Mirror");
    expect(listed[0]?.expired).toBe(false);
    expect(listed[0]?.daysRemaining).toBe(30);
    expect(listed[0]?.conflictExists).toBe(false);

    const detail = getTrashItem(root, del1.trashPath, 30);
    expect(detail?.body).toContain("nexus.corp.local");

    // Path traversal or non-.trash paths are rejected
    expect(() => getTrashItem(root, "facts/maven.md", 30)).toThrow(PathSecurityError);
    expect(() => purgeTrashFile(root, ".trash/../index.md")).toThrow(PathSecurityError);
    expect(() => restoreTrashFile(root, ".trash/.hidden.md")).toThrow(PathSecurityError);

    // Recreate a conflicting active file at facts/maven.md
    writeDocFile(root, {
      path: "facts/maven.md",
      title: "New Maven Mirror",
      summary: "Replacement",
      content: "New body",
    });
    expect(listTrashItems(root, 30)[0]?.conflictExists).toBe(true);

    // Default restore throws TrashConflictError
    expect(() => restoreTrashFile(root, del1.trashPath)).toThrow(TrashConflictError);

    // Restore with renameOnConflict creates a non-colliding copy with fresh id
    const restoredCopy = restoreTrashFile(root, del1.trashPath, { renameOnConflict: true });
    expect(restoredCopy.restoredPath).toBe("facts/maven-restored.md");
    expect(restoredCopy.overwritten).toBe(false);
    expect(restoredCopy.doc.id).toBe("fact-maven-restored");
    expect(getDoc(root, "facts/maven-restored.md")?.body).toContain("nexus.corp.local");
    expect(listTrashItems(root, 30)).toHaveLength(0);

    // Soft-delete two items: test single purge and emptyTrashDir(expiredOnly)
    const delA = softDeleteDocFile(root, "facts/maven.md", "cleanup A");
    const delB = softDeleteDocFile(root, "facts/maven-restored.md", "cleanup B");
    expect(listTrashItems(root, 30)).toHaveLength(2);

    // Backdate delA past retention, keep delB fresh
    const expiredTime = new Date(Date.now() - 35 * 24 * 60 * 60 * 1000);
    fs.utimesSync(path.join(root, delA.trashPath), expiredTime, expiredTime);

    const expiredOnly = emptyTrashDir(root, { expiredOnly: true, retentionDays: 30 });
    expect(expiredOnly.removed).toBe(1);
    expect(expiredOnly.paths).toEqual([delA.trashPath]);

    // Purge remaining item directly
    const purged = purgeTrashFile(root, delB.trashPath);
    expect(purged.originalPath).toBe("facts/maven-restored.md");
    expect(listTrashItems(root, 30)).toHaveLength(0);
  });

  test("preserves verified_at on wiki edits unless explicitly re-verified, and enforces expectedRevision", () => {
    const root = makeTempDir();
    initStore(root);

    // 1. Creating a brand-new wiki page with expectedRevision='absent' succeeds and sets verified_at
    const created = writeDocFile(root, {
      path: "wiki/spring-checkpoint.md",
      title: "Spring AI Checkpoint",
      summary: "Pass checkpointId on resume",
      content: "Initial verified notes.",
      expectedRevision: "absent",
      meta: {
        invalidate_when: "Framework changes resume API",
        verified_at: "2026-06-01",
      },
    });
    expect(created.action).toBe("created");
    expect(created.doc.verifiedAt).toBe("2026-06-01");
    expect(created.doc.revision).toMatch(/^[0-9a-f]{12}$/);

    const read = readAllowedFile(root, "wiki/spring-checkpoint.md");
    expect(read?.revision).toBe(created.doc.revision);

    // 2. Recreating with expectedRevision='absent' fails without modifying disk
    expect(() =>
      writeDocFile(root, {
        path: "wiki/spring-checkpoint.md",
        title: "Overwrite Attempt",
        summary: "Should fail",
        content: "Corrupted",
        expectedRevision: "absent",
      }),
    ).toThrow(RevisionConflictError);
    expect(getDoc(root, "wiki/spring-checkpoint.md")?.body).toContain("Initial verified notes.");

    // 3. Updating with matching revision and NO verified_at preserves 2026-06-01
    const wordingEdit = writeDocFile(root, {
      path: "wiki/spring-checkpoint.md",
      title: "Spring AI Checkpoint (Clarified)",
      summary: "Pass checkpointId on resume",
      content: "Initial verified notes.\n\nClarified wording.",
      expectedRevision: created.doc.revision,
    });
    expect(wordingEdit.action).toBe("updated");
    expect(wordingEdit.doc.verifiedAt).toBe("2026-06-01");
    expect(wordingEdit.doc.revision).not.toBe(created.doc.revision);

    // 4. Stale revision is rejected
    expect(() =>
      writeDocFile(root, {
        path: "wiki/spring-checkpoint.md",
        title: "Stale Edit",
        summary: "Should fail",
        content: "Stale content",
        expectedRevision: created.doc.revision,
      }),
    ).toThrow(RevisionConflictError);

    // 5. Explicit verified_at updates the verification date
    const reverified = writeDocFile(root, {
      path: "wiki/spring-checkpoint.md",
      title: "Spring AI Checkpoint (Clarified)",
      summary: "Pass checkpointId on resume",
      content: "Re-verified on newer version.",
      expectedRevision: wordingEdit.doc.revision,
      meta: { verified_at: "2026-12-20" },
    });
    expect(reverified.doc.verifiedAt).toBe("2026-12-20");

    // 6. Legacy wiki page missing verified_at stays missing on plain edits
    fs.writeFileSync(
      path.join(root, "wiki", "legacy.md"),
      `---\nid: legacy\nkind: wiki\ntitle: Legacy\nsummary: Missing verified_at\ninvalidate_when: Never\nupdated_at: 2026-05-01\n---\n\nOld text.\n`,
      "utf8",
    );
    const editedLegacy = writeDocFile(root, {
      path: "wiki/legacy.md",
      title: "Legacy Updated",
      summary: "Still missing verified_at",
      content: "Old text with typo fixed.",
    });
    expect(editedLegacy.doc.verifiedAt).toBeUndefined();
  });
});
