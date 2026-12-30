import { createHash } from "node:crypto";
import { printReport, retrievalArgs, runJobs, type Job } from "./retrieval.js";
export { indexTurns, score } from "./retrieval.js";

interface Question {
  answer?: string | number;
  question: string;
  category: number;
  evidence?: string[];
}

export interface Sample {
  sample_id: string;
  conversation: Record<string, unknown>;
  qa: Question[];
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function readTurns(conversation: Sample["conversation"]) {
  const sessions = Object.keys(conversation)
    .filter((key) => /^session_\d+$/.test(key))
    .sort((a, b) => Number(a.slice(8)) - Number(b.slice(8)));
  const turns = sessions.flatMap((key) => {
    const session = conversation[key];
    const date = conversation[key + "_date_time"];
    if (!Array.isArray(session) || !nonempty(date)) throw new Error("Invalid " + key);
    return session.map(({ dia_id, speaker, text }) => {
      if (!nonempty(dia_id) || !nonempty(speaker) || !nonempty(text)) {
        throw new Error("Invalid turn in " + key);
      }
      return { id: dia_id, speaker, date, text };
    });
  });
  if (!turns.length || new Set(turns.map((t) => t.id)).size !== turns.length) {
    throw new Error("Missing turns or duplicate dia_id");
  }
  return turns;
}

export const categories = ["", "Multi-hop", "Temporal", "Open-domain", "Single-hop", "Adversarial"];

export async function benchmark(samples: Sample[], limit = 1) {
  if (!Array.isArray(samples) || !samples.length) throw new Error("Expected a LoCoMo array");
  const hash = createHash("sha256");
  const skipped = { adversarial: 0, missingEvidence: 0, invalidEvidence: 0 };
  const jobs: Job[] = [];
  const seen = new Set<string>();
  let turnCount = 0;
  for (const { sample_id, conversation, qa } of samples) {
    if (!nonempty(sample_id) || seen.has(sample_id) || !Array.isArray(qa) || !qa.length) {
      throw new Error("Invalid sample or duplicate sample_id");
    }
    seen.add(sample_id);
    const turns = readTurns(conversation);
    const ids = new Set(turns.map((t) => t.id));
    turnCount += turns.length;
    // Fingerprint only the fields used here, independent of JSON formatting and answers.
    hash.update(JSON.stringify([sample_id, turns, qa.map((q) => [q.question, q.category, q.evidence])]));

    const questions: Job["questions"] = [];
    for (const [index, { question, category, evidence }] of qa.entries()) {
      if (!nonempty(question) || !Number.isInteger(category) || !categories[category]) {
        throw new Error("Invalid question in " + sample_id + " at " + index);
      }
      if (category === 5) {
        skipped.adversarial++;
        continue;
      }
      if (evidence == null || (Array.isArray(evidence) && !evidence.length)) {
        skipped.missingEvidence++;
        continue;
      }
      if (!Array.isArray(evidence) || !evidence.every((id) => ids.has(id))) {
        skipped.invalidEvidence++;
        continue;
      }
      questions.push({ index, category, question, evidence });
    }
    if (questions.length) jobs.push({ sample_id, turns, questions });
  }
  const report = await runJobs(jobs, limit, categories);
  return { samples: samples.length, turns: turnCount, sha256: hash.digest("hex"), skipped, ...report };
}

if (import.meta.main) {
  const { samples, limit, json } = retrievalArgs("locomo", "locomo10.json");
  printReport("LoCoMo", await benchmark(samples, limit), json);
}
