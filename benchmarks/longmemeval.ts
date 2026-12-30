import { createHash } from "node:crypto";
import { printReport, retrievalArgs, runJobs, type Job, type Turn } from "./retrieval.js";

const categories = [
  "single-session-user", "single-session-assistant", "single-session-preference",
  "multi-session", "temporal-reasoning", "knowledge-update",
];

interface Sample {
  question_id: string;
  question_type: string;
  question: string;
  haystack_session_ids: string[];
  haystack_dates: string[];
  haystack_sessions: { role: string; content: string; has_answer?: boolean }[][];
}

export async function benchmark(samples: Sample[], limit = 1) {
  if (!Array.isArray(samples) || !samples.length) throw new Error("Expected a LongMemEval-S array");
  const hash = createHash("sha256");
  const seen = new Set<string>();
  const jobs: Job[] = [];
  const skipped = { abstention: 0, missingEvidence: 0 };
  let turnCount = 0;
  for (const [index, sample] of samples.entries()) {
    const { question_id: id, question_type: category, question,
      haystack_sessions: sessions, haystack_dates: dates, haystack_session_ids: ids } = sample;
    if (!id?.trim() || seen.has(id) || !categories.includes(category) || !question?.trim()) {
      throw new Error("Invalid question or duplicate question_id at " + index);
    }
    seen.add(id);
    if (!Array.isArray(sessions) || !sessions.length || !Array.isArray(ids) || !Array.isArray(dates)
      || sessions.length !== ids.length || sessions.length !== dates.length) {
      throw new Error("Misaligned history for " + id);
    }

    const turns: Turn[] = [];
    const evidence: string[] = [];
    for (const [s, session] of sessions.entries()) {
      const date = dates[s];
      if (!date?.trim() || !ids[s]?.trim() || !Array.isArray(session) || !session.length) {
        throw new Error(`Invalid session at ${id}[${s}]`);
      }
      for (const [t, { role, content, has_answer }] of session.entries()) {
        if (!role?.trim() || typeof content !== "string" ||
            (has_answer != null && typeof has_answer !== "boolean")) {
          throw new Error(`Invalid turn at ${id}[${s}][${t}]`);
        }
        // Session IDs can repeat and some names disclose the answer location.
        const turnId = `s${s}:t${t}`;
        turns.push({ id: turnId, speaker: role, date, text: content });
        if (has_answer === true) evidence.push(turnId);
      }
    }
    hash.update(JSON.stringify([id, category, question, turns, evidence]));
    if (id.endsWith("_abs")) {
      skipped.abstention++;
    } else if (!evidence.length) {
      skipped.missingEvidence++;
    } else {
      turnCount += turns.length;
      jobs.push({ sample_id: id, turns, questions: [{ index, category, question, evidence }] });
    }
  }
  const report = await runJobs(jobs, limit, categories);
  return { samples: samples.length, turns: turnCount, sha256: hash.digest("hex"), skipped, ...report };
}

if (import.meta.main) {
  const { samples, limit, json } = retrievalArgs("longmemeval", "longmemeval_s_cleaned.json");
  printReport("LongMemEval-S", await benchmark(samples, limit), json);
}
