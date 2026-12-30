import { expect, test } from "bun:test";
import { coding, metrics } from "../benchmarks/coding.js";

test("precision counts emitted cards, false positives count negative events", () => {
  expect(metrics([
    { expected: ["a", "b"], actual: ["a", "c"] },
    { expected: [], actual: ["a", "b"] },
    { expected: [], actual: [] },
  ])).toMatchObject({ tp: 1, fp: 3, fn: 1, precision: 0.25, recall: 0.5, falsePositiveRate: 0.5 });
});

test("Codex benchmark measures real hints, session deduplication and stale flags", () => {
  const results = coding(1);
  expect(results.map((r) => r.mode)).toEqual(["strict", "balanced"]);
  for (const result of results) {
    expect(result.latencyMs.count).toBe(result.cases.length);
    expect(result.cases.find((c) => c.name === "nested file")?.actual).toEqual(["maven"]);
    expect(result.cases.find((c) => c.name === "repeated")?.actual).toEqual([]);
    expect(result.cases.find((c) => c.name === "new session")?.actual).toEqual(["npm"]);
    expect(result.cases.find((c) => c.name === "empty")?.silent).toBe(result.mode === "strict");
    expect(result.stale.search).toEqual(result.stale.expected);
    expect(result.stale.lint).toEqual(result.stale.expected);
  }
});
