import { describe, expect, test } from "bun:test";
import { benchmark, score } from "../benchmarks/locomo.js";

describe("LoCoMo evidence retrieval", () => {
  test("counts each evidence ID once and respects ranking cutoffs", () => {
    const ranked = ["a", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    expect(score(ranked, ["a", "e", "e"])).toEqual({
      hit1: 1, hit5: 1, hit10: 1, recall5: 0.5, all5: 0,
    });
    expect(score(ranked, ["d"]).hit5).toBe(1);
    expect(score(ranked, ["e"]).hit5).toBe(0);
    expect(score(ranked, ["i"]).hit10).toBe(1);
    expect(score(ranked, ["j"]).hit10).toBe(0);
    expect(() => score([], [])).toThrow("empty evidence");
  });

  const sample = {
    sample_id: "one",
    conversation: {
      session_1_date_time: "1 May",
      session_1: [
        { dia_id: "D1:1", speaker: "Alex", text: "Orchids bloom" },
        { dia_id: "D1:2", speaker: "Robin", text: "Hello" },
      ],
    },
    qa: [
      { question: "Orchids", category: 4, evidence: ["D1:1"] },
      { question: "Orchids", category: 1, evidence: ["D1:1", "D1:2"] },
      { question: "Orchids", category: 1, evidence: ["D1:1", "D9:9"] },
      { question: "Orchids", category: 3, evidence: [] },
      { question: "Orchids", category: 5, evidence: ["D1:1"] },
    ],
  };

  test("isolates conversations and excludes annotations from the search corpus", async () => {
    const other = {
      sample_id: "two",
      conversation: {
        session_1_date_time: "2 May",
        session_1: [{ dia_id: "D1:1", speaker: "Robin", text: "Hello" }],
      },
      qa: [{ question: "Orchids", answer: "Orchids", category: 2, evidence: ["D1:1"] }],
      session_summary: { session_1_summary: "Orchids" },
    };
    const report = await benchmark([sample, other]);
    expect(await benchmark([sample, other], 2)).toEqual(report);
    expect(report.skipped).toEqual({ adversarial: 1, missingEvidence: 1, invalidEvidence: 1 });
    expect(report.cases.map((row) => row.ranked)).toEqual([["D1:1"], ["D1:1"], []]);
    expect(report.results.Locus).toMatchObject({
      count: 3, hit5: 2 / 3, recall5: 0.5, all5: 1 / 3,
    });
    expect(report.results["Multi-hop"]?.recall5).toBe(0.5);
    expect(report.results.Jaccard?.hit5).toBe(2 / 3);
    expect(report.results.Recent?.hit1).toBe(2 / 3);
  });

  test("orders sessions numerically and rejects ambiguous turn IDs", async () => {
    const later = { dia_id: "D10:1", speaker: "Robin", text: "Hello" };
    const conversation = {
      session_10: [later], session_10_date_time: "10 May",
      session_2: [{ ...later, dia_id: "D2:1" }], session_2_date_time: "2 May",
    };
    const qa = [{ question: "Hello", category: 4, evidence: ["D10:1"] }];
    expect((await benchmark([{ ...sample, conversation, qa }])).results.Recent?.hit1).toBe(1);
    conversation.session_2 = [later];
    await expect(benchmark([{ ...sample, conversation, qa }])).rejects.toThrow("duplicate dia_id");
  });
});
