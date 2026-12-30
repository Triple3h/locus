import { expect, test } from "bun:test";
import { benchmark } from "../benchmarks/longmemeval.js";
import { concurrency } from "../benchmarks/concurrency.js";

const sample = {
  question_id: "one",
  question_type: "knowledge-update",
  question: "orchids",
  answer: "orchids",
  answer_session_ids: ["orchids"],
  haystack_dates: ["May 4", "May 5"],
  haystack_session_ids: ["orchids", "orchids"],
  haystack_sessions: [
    [{ role: "user", content: "roses", has_answer: true }],
    [{ role: "assistant", content: "orchids", has_answer: true }],
  ],
};

test("LongMemEval ranks turns in isolated histories without indexing answers or session IDs", async () => {
  const other = {
    ...sample, question_id: "two", question_type: "single-session-user",
    haystack_sessions: [
      [{ role: "user", content: "", has_answer: false }],
      [{ role: "user", content: "roses", has_answer: true }],
    ],
  };
  const data = [
    sample, { ...sample, question_id: "one_abs" }, other,
    { ...sample, question_id: "empty", haystack_sessions: [[{ role: "user", content: "orchids" }],
      [{ role: "assistant", content: "flowers", has_answer: false }]] },
  ];
  const report = await benchmark(data, 2);
  expect(report).toEqual(await benchmark(data, 1));
  expect(report.skipped).toEqual({ abstention: 1, missingEvidence: 1 });
  expect(report.turns).toBe(4);
  expect(report.cases.map((c) => c.index)).toEqual([0, 2]);
  expect(report.cases[0]?.evidence).toEqual(["s0:t0", "s1:t0"]);
  expect(report.cases.map((c) => c.ranked)).toEqual([["s1:t0"], []]);
  expect(report.results.Locus).toMatchObject({ count: 2, hit5: 0.5, recall5: 0.25, all5: 0 });
  expect(report.results["knowledge-update"]?.recall5).toBe(0.5);
  expect(report.results.Jaccard?.hit5).toBe(0.5);
  expect(report.results.Recent?.hit1).toBe(1);
});

test("LongMemEval rejects ambiguous inputs instead of silently shifting evidence", async () => {
  await expect(benchmark([sample, sample])).rejects.toThrow("duplicate question_id");
  await expect(benchmark([{ ...sample, haystack_dates: [] }])).rejects.toThrow("Misaligned");
  await expect(benchmark([{ ...sample, question_id: "q_abs" }])).rejects.toThrow("No questions");
});

test("concurrency requires a bounded positive integer", () => {
  for (const value of ["-1", "0", "1.1", "NaN", "33"]) {
    expect(() => concurrency(value)).toThrow("--concurrency");
  }
});
