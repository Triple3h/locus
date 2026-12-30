import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { qianwen, evaluate, prepare } from "../benchmarks/qa.js";

const usage = { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 };

const sample = {
  sample_id: "a",
  conversation: {
    session_1_date_time: "May 4",
    session_1: [{ dia_id: "D1:1", speaker: "Amy", text: "I went running." }],
  },
  qa: [
    { category: 5, question: "Adversarial" },
    { category: 2, question: "When was Amy running?", answer: "gold-value" },
    { category: 1, question: "How many runs?", answer: 1 },
  ],
};

test("QA includes questions without evidence and samples conversations round robin", () => {
  const samples = [sample, { ...sample, sample_id: "b" }];
  expect(prepare(samples, 2).map((t) => t.sample)).toEqual(["a", "b"]);
  expect(prepare(samples, Infinity).map((t) => t.reference)).toEqual(["gold-value", "1", "gold-value", "1"]);
  expect(() => prepare([{ ...sample, qa: [{ category: 1, question: "missing" }] }], 1)).toThrow("missing answer");
  expect(() => qianwen("   ")).toThrow("--api-key");
});

test("answer stays blind to gold, failed judge resumes, changing judge reuses only the answer", async () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "qa-test-"));
  try {
    const tasks = prepare([sample], 1);
    const options = { cache, answer: "reader", judge: "grader" };
    const calls: string[] = [];
    await expect(evaluate(tasks, { ...options, complete: async (req) => {
      calls.push(req.model);
      const prompt = JSON.stringify(req.messages);
      if (req.model === "reader") {
        expect(prompt).not.toContain("gold-value");
        expect(prompt).toContain("I went running");
        return { usage, text: "prediction" };
      }
      expect(prompt).toContain("gold-value");
      expect(prompt).toContain("prediction");
      return { usage, text: "unclear" };
    } })).rejects.toThrow("无效答案");
    expect(calls).toEqual(["reader", "grader"]);
    const resumed = { ...options, complete: async () => ({ usage, text: "INCORRECT" }) };
    const result = await evaluate(tasks, resumed);
    expect(result.calls).toBe(1);
    expect(result.tokens.current).toEqual({ grader: 10 });
    expect(result.tokens.cumulative).toEqual({ reader: 10, grader: 20 });
    expect(result.results.Overall?.accuracy).toBe(0);
    const repeated = await evaluate(tasks, resumed);
    expect(repeated.calls).toBe(0);
    expect(repeated.cached).toBe(2);
    expect(repeated.tokens.current).toEqual({});
    expect(repeated.tokens.cumulative).toEqual(result.tokens.cumulative);
    const changed = await evaluate(tasks, {
      ...options, judge: "other", complete: async () => ({ usage, text: "CORRECT" }),
    });
    expect(changed.calls).toBe(1);
    expect(changed.results.Temporal?.accuracy).toBe(1);
  } finally {
    fs.rmSync(cache, { recursive: true, force: true });
  }
});

test("Qianwen stops at quota errors, warns once and resumes from the saved answer", async () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "qa-quota-"));
  try {
    const tasks = prepare([sample], 1);
    const logs: string[] = [];
    const options = { cache, answer: "reader", judge: "grader", progress: (s: string) => logs.push(s) };
    const key = "fake-secret-for-test";
    const complete = qianwen(key, async (url, init) => {
      expect(url).toBe("https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions");
      expect(init.redirect).toBe("error");
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer " + key);
      const body = JSON.parse(String(init.body));
      expect(body.enable_thinking).toBe(false);
      if (body.model === "grader") {
        expect(body.max_tokens).toBe(16);
        return Response.json({ error: { code: "AllocationQuota.FreeTierOnly" } }, { status: 403 });
      }
      expect(body.max_tokens).toBe(256);
      return Response.json({
        choices: [{ message: { content: "prediction" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 799995, completion_tokens: 5, total_tokens: 800000 },
      });
    });
    await expect(evaluate(tasks, { ...options, complete })).rejects.toThrow("免费额度");
    expect(logs.filter((s) => s.includes("80%"))).toHaveLength(1);
    const report = await evaluate(tasks, {
      ...options, complete: async (body) => {
        expect(body.model).toBe("grader");
        return { text: "CORRECT", usage };
      },
    });
    expect(report.tokens.cumulative).toEqual({ reader: 800000, grader: 10 });
    expect(report.cached).toBe(1);
    expect(JSON.stringify([report, logs])).not.toContain(key);
    for (const file of fs.readdirSync(cache)) {
      expect(fs.readFileSync(path.join(cache, file), "utf8")).not.toContain(key);
    }
  } finally {
    fs.rmSync(cache, { recursive: true, force: true });
  }
});

test("QA CLI uses only the explicit key, separates progress from JSON, and reuses the pilot", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qa-cli-"));
  try {
    fs.writeFileSync(path.join(dir, "sample.json"), JSON.stringify([sample]));
    fs.writeFileSync(path.join(dir, "mock.ts"), `
      globalThis.fetch = async (url, init) => {
        if (url !== "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions" ||
            init.headers.Authorization !== "Bearer dummy-key") throw Error("unexpected credentials");
        const body = JSON.parse(init.body);
        const content = body.model === "qwen4-max" ? "CORRECT" : "brief answer";
        return Response.json({
          choices: [{ message: { content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 },
        });
      };`);
    const script = path.resolve(import.meta.dir, "../benchmarks/qa.ts");
    function run(args: string[]) {
      const result = Bun.spawnSync([process.execPath, "--preload", "./mock.ts", script, "sample.json", ...args], {
        cwd: dir, stdin: Buffer.from("dummy-key\n"),
        env: { ...process.env, UNUSED_API_KEY: "unused", LOCUS_QA_BASE_URL: "https://example.org/v1" },
      });
      const out = result.stdout.toString();
      const err = result.stderr.toString();
      expect(out + err).not.toContain("dummy-key");
      return { out, err, code: result.exitCode };
    }
    expect(run(["--run"]).code).toBe(1);
    const preview = JSON.parse(run(["--all"]).out);
    expect(preview.dryRun).toBe(true);
    expect(preview.answer).toBe("deepseek-v4.1-flash-1214");
    expect(preview.judge).toBe("qwen4-max");
    const pilot = run(["--run", "--api-key", "dummy-key", "--limit", "1"]);
    expect(pilot.code).toBe(0);
    expect(pilot.err).toContain("[1/1]");
    expect(JSON.parse(pilot.out).calls).toBe(2);
    expect(run(["--concurrency", "0"]).code).toBe(1);
    const full = run(["--run", "--all", "--api-key", "-", "--concurrency", "2"]);
    expect(full.code).toBe(0);
    expect(JSON.parse(full.out)).toMatchObject({ calls: 2, cached: 2 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("concurrent QA bounds requests, shares identical work and preserves input order", async () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "qa-parallel-"));
  try {
    const [first, second] = prepare([sample], 2);
    const tasks = [first!, second!, { ...first!, index: 3 }];
    let active = 0;
    let peak = 0;
    const report = await evaluate(tasks, {
      cache, answer: "reader", judge: "grader", concurrency: 2,
      complete: async (req) => {
        peak = Math.max(peak, ++active);
        await Bun.sleep(req.messages[1]!.content.includes("When") ? 20 : 1);
        active--;
        return { usage, text: req.model === "grader" ? "CORRECT" : "prediction" };
      },
    });
    expect(peak).toBe(2);
    expect(report.cases.map((c) => c.index)).toEqual([1, 2, 3]);
    expect(report.calls).toBe(4);
    expect(report.cached).toBe(2);
    expect(report.tokens.current).toEqual({ reader: 20, grader: 20 });
  } finally {
    fs.rmSync(cache, { recursive: true, force: true });
  }
});

test("a failed concurrent request stops scheduling but saves other in-flight replies", async () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "qa-stop-"));
  try {
    const tasks = prepare([sample], 2);
    const models: string[] = [];
    const options = { cache, answer: "reader", judge: "grader", concurrency: 2 };
    await expect(evaluate([...tasks, tasks[0]!], {
      ...options, complete: async (req) => {
        models.push(req.model);
        if (models.length === 1) throw new Error("quota");
        await Bun.sleep(10);
        return { usage, text: "prediction" };
      },
    })).rejects.toThrow("quota");
    expect(models).toEqual(["reader", "reader"]);
    const resumed = await evaluate(tasks, {
      ...options, complete: async () => ({ usage, text: "CORRECT" }),
    });
    expect(resumed.cached).toBe(1);
    expect(resumed.tokens.cumulative).toEqual({ reader: 20, grader: 20 });
  } finally {
    fs.rmSync(cache, { recursive: true, force: true });
  }
});
