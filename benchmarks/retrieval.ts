import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";
import { WikiEngine } from "../src/core/engine.js";
import { writeDocFile } from "../src/core/store.js";
import { concurrency, mapConcurrent } from "./concurrency.js";

export type Turn = { id: string; speaker: string; date: string; text: string };
export type Job = {
  sample_id: string;
  turns: Turn[];
  questions: { index: number; category: string | number; question: string; evidence: string[] }[];
};

export function indexTurns(root: string, turns: Turn[]) {
  const engine = new WikiEngine(root);
  for (const [index, turn] of turns.entries()) {
    writeDocFile(root, {
      path: "wiki/" + String(index).padStart(6, "0") + ".md",
      title: turn.speaker,
      summary: turn.date,
      content: turn.text,
      meta: { id: turn.id },
    });
  }
  engine.init(); // Build once from Markdown, then use the normal search path.
  return engine;
}

function words(text: string) {
  return new Set(text.toLowerCase().match(/[a-z0-9]+/g));
}

function jaccardRanking(corpus: { id: string; tokens: Set<string> }[], question: string) {
  const query = words(question);
  return corpus
    .map(({ id, tokens }) => {
      let common = 0;
      for (const word of query) if (tokens.has(word)) common++;
      return { id, similarity: common / (query.size + tokens.size - common || 1) };
    })
    .filter((row) => row.similarity > 0)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 10)
    .map((row) => row.id);
}

export function score(ranked: string[], evidence: string[]) {
  const gold = new Set(evidence);
  if (!gold.size) throw new Error("Cannot score empty evidence");
  const first = ranked.findIndex((id) => gold.has(id));
  const top5 = new Set(ranked.slice(0, 5));
  const found = [...gold].filter((id) => top5.has(id)).length;
  return {
    hit1: Number(first === 0),
    hit5: Number(found > 0),
    hit10: Number(first >= 0 && first < 10),
    recall5: found / gold.size,
    all5: Number(found === gold.size),
  };
}

function average(rows: ReturnType<typeof score>[]) {
  const mean = (key: keyof ReturnType<typeof score>) =>
    rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
  return {
    count: rows.length, hit1: mean("hit1"), hit5: mean("hit5"), hit10: mean("hit10"),
    recall5: mean("recall5"), all5: mean("all5"),
  };
}

export function retrieve({ sample_id, turns, questions }: Job) {
  const recent = turns.slice(-10).reverse().map((t) => t.id);
  const corpus = turns.map(({ id, speaker, date, text }) => ({
    id, tokens: words([speaker, date, text].join(" ")),
  }));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "locus-retrieval-"));
  try {
    const engine = indexTurns(root, turns);
    return questions.map(({ index, question, category, evidence }) => {
      const ranked = engine.search(question, "all", 10).map((doc) => doc.id);
      return {
        row: { sample_id, index, category, evidence, ranked, metrics: score(ranked, evidence) },
        jaccard: score(jaccardRanking(corpus, question), evidence),
        recent: score(recent, evidence),
      };
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export async function runJobs(jobs: Job[], limit: number, categories: string[]) {
  if (!jobs.length) throw new Error("No questions with valid evidence");
  const workers: Worker[] = [];
  try {
    const batches = await mapConcurrent(jobs, limit, async (job, slot) => {
      if (limit === 1) return retrieve(job);
      const worker = workers[slot] ??= new Worker(new URL("./retrieval-worker.ts", import.meta.url));
      const result = once(worker, "message");
      worker.postMessage(job);
      const [rows] = await result;
      return rows as ReturnType<typeof retrieve>;
    });
    const rows = batches.flat();
    const cases = rows.map((r) => r.row);
    const results: Record<string, ReturnType<typeof average>> = {
      Locus: average(cases.map((c) => c.metrics)),
    };
    for (const name of categories) {
      const group = cases.filter(({ category }) =>
        (typeof category === "number" ? categories[category] : category) === name);
      if (group.length) results[name] = average(group.map((c) => c.metrics));
    }
    results.Jaccard = average(rows.map((r) => r.jaccard));
    results.Recent = average(rows.map((r) => r.recent));
    return { results, cases };
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}

export function retrievalArgs(command: string, filename: string) {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2), allowPositionals: true,
    options: { json: { type: "boolean" }, concurrency: { type: "string" }, help: { type: "boolean" } },
  });
  const file = positionals[0] ?? ".cache/" + filename;
  const usage = `Usage: bun run bench:${command} [path/to/${filename}] [--json] [--concurrency N]\nSee docs/BENCHMARKS.md`;
  if (values.help || positionals.length > 1 || !fs.existsSync(file)) {
    console.error(usage);
    process.exit(values.help ? 0 : 1);
  }
  const limit = concurrency(values.concurrency ?? Math.min(4, os.availableParallelism()));
  return { samples: JSON.parse(fs.readFileSync(file, "utf8")), limit, json: values.json };
}

export function printReport(name: string, report: {
  samples: number; turns: number; sha256: string; skipped: object;
  results: Record<string, ReturnType<typeof average>>;
}, json = false) {
  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log("%s retrieval | %d samples | %d turns", name, report.samples, report.turns);
  console.log("SHA-256", report.sha256);
  console.log("Skipped", report.skipped);
  const width = Math.max(16, ...Object.keys(report.results).map((key) => key.length + 1));
  console.log("Method/type".padEnd(width) + " Count   Hit@1   Hit@5  Hit@10 Recall@5   All@5");
  for (const [key, row] of Object.entries(report.results)) {
    const values = [row.hit1, row.hit5, row.hit10, row.recall5, row.all5];
    const percentages = values.map((x) => ((100 * x).toFixed(2) + "%").padStart(8));
    console.log(key.padEnd(width) + String(row.count).padStart(6) + percentages.join(""));
  }
}
