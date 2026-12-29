import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WikiEngine } from "../src/core/engine.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix = "wiki-mem-lint-"): string {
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

describe("guardrails & lint", () => {
  test("emits capacity, line-length, missing invalidate_when, and duplicate warnings on upsert", () => {
    const root = makeTempDir();
    const engine = new WikiEngine(root);
    engine.init();

    // Lower soft limits via config.json to test cleanly
    fs.writeFileSync(
      path.join(root, "config.json"),
      JSON.stringify({
        maxFacts: 2,
        maxWiki: 2,
        maxLinesPerDoc: 15,
        staleDays: 90,
        trashRetentionDays: 30,
      }),
      "utf8",
    );

    engine.upsert({
      path: "facts/f1.md",
      title: "Maven Mirror Config",
      summary: "Corp maven mirror",
      content: "line 1",
    });
    engine.upsert({
      path: "facts/f2.md",
      title: "Docker Mirror Config",
      summary: "Corp docker mirror",
      content: "line 1",
    });

    // 3rd fact exceeds maxFacts=2 AND overlaps title with f1
    const f3 = engine.upsert({
      path: "facts/f3.md",
      title: "Maven Mirror Corp",
      summary: "Another maven mirror",
      content: Array.from({ length: 20 }, (_, i) => `Line ${i}`).join("\n"),
    });
    const f3Codes = f3.warnings.map((w) => w.code);
    expect(f3Codes).toContain("MAX_FACTS_EXCEEDED");
    expect(f3Codes).toContain("DOC_TOO_LONG");
    expect(f3Codes).toContain("POSSIBLE_DUPLICATE");

    // Wiki without invalidate_when
    const w1 = engine.upsert({
      path: "wiki/no-invalidate.md",
      title: "Missing Invalidate Condition",
      summary: "Some pitfall",
      content: "Details",
    });
    expect(w1.warnings.map((w) => w.code)).toContain("MISSING_INVALIDATE_WHEN");
  });

  test("lint detects stale wiki, broken wikilinks, invalid regex, duplicate IDs, and index drift", () => {
    const root = makeTempDir();
    const engine = new WikiEngine(root);
    engine.init();

    engine.upsert({
      path: "facts/maven.md",
      title: "Maven Setup",
      summary: "Maven internal mirror",
      content: "See [[valid-wiki]] and `[[ignored-inline-code]]`.",
      meta: {
        id: "fact-maven",
        triggers: {
          files: ["pom.xml"],
          errorPatterns: ["[unclosed-regex"],
        },
      },
    });

    engine.upsert({
      path: "wiki/valid-wiki.md",
      title: "Valid Wiki Entry",
      summary: "Has stale date and broken link",
      content: "References [[fact-maven|Maven]] and [[nonexistent-target]].",
      meta: {
        id: "valid-wiki",
        invalidate_when: "After upgrade",
        verified_at: "2026-01-01",
      },
    });

    // Manually tamper with index.md to create drift
    fs.writeFileSync(path.join(root, "index.md"), "# stale index\n", "utf8");

    const report = engine.lint({ now: new Date("2026-12-29T00:00:00Z") });
    const codes = report.issues.map((i) => i.code);
    expect(report.ok).toBe(false); // INVALID_ERROR_REGEX is severity "error"
    expect(codes).toContain("INVALID_ERROR_REGEX");
    expect(codes).toContain("STALE_WIKI");
    expect(codes).toContain("BROKEN_WIKILINK");
    expect(codes).toContain("INDEX_DRIFT");

    // Verify only the truly broken link was flagged (not valid-wiki, fact-maven|Maven, or code span)
    const brokenLinks = report.issues.filter((i) => i.code === "BROKEN_WIKILINK");
    expect(brokenLinks.length).toBe(1);
    expect(brokenLinks[0]?.message).toContain("nonexistent-target");

    // --fix-index repairs index.md
    const fixed = engine.lint({ now: new Date("2026-12-29T00:00:00Z"), fixIndex: true });
    expect(fixed.issues.map((i) => i.code)).toContain("INDEX_REBUILT");
    expect(fixed.issues.map((i) => i.code)).not.toContain("INDEX_DRIFT");
  });

  test("lint flags missing verified_at even when updated_at exists, and reports orphan wiki pages at >= 5 docs", () => {
    const root = makeTempDir();
    const engine = new WikiEngine(root);
    engine.init();

    // 1. Page with triggers (not orphan)
    engine.upsert({
      path: "wiki/triggered.md",
      title: "Triggered Lesson",
      summary: "Has dep trigger",
      content: "Trigger-backed lesson.",
      meta: {
        invalidate_when: "Upgrade >= 2.0",
        verified_at: "2026-12-20",
        triggers: { deps: ["demo-lib"] },
      },
    });

    // 2 & 3. Two mutually linked pages (neither is orphan)
    engine.upsert({
      path: "wiki/linked-a.md",
      title: "Linked A",
      summary: "Links to B",
      content: "See [[linked-b]] for follow-up.",
      meta: { invalidate_when: "Upgrade >= 2.0", verified_at: "2026-12-20" },
    });
    engine.upsert({
      path: "wiki/linked-b.md",
      title: "Linked B",
      summary: "Inbound link from A",
      content: "Referenced by A.",
      meta: { invalidate_when: "Upgrade >= 2.0", verified_at: "2026-12-20" },
    });

    // 4. Orphan page (no triggers, no links)
    engine.upsert({
      path: "wiki/orphan-note.md",
      title: "Orphan Note",
      summary: "Isolated lesson",
      content: "No triggers and no links.",
      meta: { invalidate_when: "Upgrade >= 2.0", verified_at: "2026-12-20" },
    });

    // 5. Wiki missing verified_at (only has fresh updated_at) + also orphan
    fs.writeFileSync(
      path.join(root, "wiki", "no-verified.md"),
      `---\nid: no-verified\nkind: wiki\ntitle: No Verified Date\nsummary: Missing verified_at\ninvalidate_when: Upgrade >= 2.0\nupdated_at: 2026-12-28\n---\n\nBody without verified_at.\n`,
      "utf8",
    );
    engine.rebuildIndex();

    const report = engine.lint({ now: new Date("2026-12-29T00:00:00Z") });
    expect(report.ok).toBe(true); // warnings & info do not fail ok

    const missingVerified = report.issues.filter((i) => i.code === "MISSING_VERIFIED_DATE");
    expect(missingVerified.map((i) => i.path)).toEqual(["wiki/no-verified.md"]);

    const orphans = report.issues.filter((i) => i.code === "ORPHAN_WIKI");
    expect(orphans.every((i) => i.severity === "info")).toBe(true);
    expect(orphans.map((i) => i.path).sort()).toEqual([
      "wiki/no-verified.md",
      "wiki/orphan-note.md",
    ]);
  });
});
