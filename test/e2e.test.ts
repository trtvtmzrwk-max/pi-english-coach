// Runs the real launcher and the real pi runtime against the mock endpoint.
// COACH_BIN: launcher to test. COACH_PI: runtime to use instead of the bundled one.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { startMock } from "./mock-llm.ts";

const bin = resolve(process.env.COACH_BIN ?? "bin/english-coach");

function run(args: string[], env: Record<string, string>, cwd = process.cwd()) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn(bin, args, {
      cwd,
      env: { PATH: process.env.PATH!, HOME: env.COACH_HOME, ...(process.env.COACH_PI ? { COACH_PI: process.env.COACH_PI } : {}), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("close", (code) => { clearTimeout(timer); done({ code, out, err }); });
  });
}

const newHome = () => mkdtempSync(join(tmpdir(), "coach-home-"));

const formats = [
  { api: "openai-completions", base: "/v1", path: "/v1/chat/completions" },
  { api: "openai-responses", base: "/v1", path: "/v1/responses" },
  { api: "anthropic-messages", base: "", path: "/v1/messages" },
];

for (const { api, base, path } of formats) {
  test(`${api}: corrects writing and saves the mistake without tool calling`, async () => {
    const mock = await startMock();
    const home = newHome();
    try {
      const r = await run(["ask", "He is good at cook noodles."], {
        COACH_HOME: home, COACH_BASE_URL: mock.origin + base, COACH_MODEL: "org/mock-model", COACH_API: api, COACH_API_KEY: "test-key",
        OPENAI_API_KEY: "must-not-be-used", ANTHROPIC_API_KEY: "must-not-be-used",
      });
      assert.equal(r.code, 0, r.err);
      assert.equal(r.out, "Good job! good at cook → good at cooking\n");
      assert.match(r.err, /記下 1 個錯誤，明天起複習：good at cook → good at cooking/);
      assert.deepEqual(mock.seen.map((s) => s.path), [path, path]);
      for (const { body } of mock.seen) {
        assert.equal(body.model, "org/mock-model");
        assert.ok(!body.tools?.length);
        const sent = JSON.stringify(body);
        assert.ok(!sent.includes("must-not-be-used") && !sent.includes("test-key"));
      }
      const lesson = JSON.stringify(mock.seen[0].body);
      assert.match(lesson, /patient English reading and writing coach/);
      assert.match(lesson, /<learner>/);

      const progress = JSON.parse(readFileSync(join(home, "progress.json"), "utf8"));
      assert.deepEqual(progress.mistakes.map((m: any) => m.right), ["good at cooking"]);
      assert.equal(progress.practiceDays.length, 1);
      assert.equal(statSync(join(home, "progress.json")).mode & 0o777, 0o600);
    } finally {
      await mock.close();
    }
  });
}

test("unusable record answers are asked for again, then reported without losing the reply", async () => {
  for (const [bad, saved] of [[["not JSON"], 1], [["not JSON", "{}"], 0]] as const) {
    const mock = await startMock("test-key", undefined, [...bad]);
    const home = newHome();
    try {
      const r = await run(["ask", "He is good at cook noodles."], {
        COACH_HOME: home, COACH_BASE_URL: `${mock.origin}/v1`, COACH_MODEL: "mock", COACH_API_KEY: "test-key",
      });
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /Good job!/);
      assert.match(r.err, saved ? /記下 1 個錯誤/ : /紀錄沒有存成功/);
      assert.equal(JSON.parse(readFileSync(join(home, "progress.json"), "utf8")).mistakes.length, saved);
      assert.equal(mock.seen.length, 3);
    } finally {
      await mock.close();
    }
  }
});

test("a question without English is not searched for mistakes", async () => {
  const mock = await startMock();
  try {
    const r = await run(["ask", "什麼是過去式？"], {
      COACH_HOME: newHome(), COACH_BASE_URL: `${mock.origin}/v1`, COACH_MODEL: "mock", COACH_API_KEY: "test-key",
    });
    assert.equal(r.code, 0, r.err);
    assert.equal(mock.seen.length, 1);
  } finally {
    await mock.close();
  }
});

test("a question without quotation marks is still one message", async () => {
  const mock = await startMock();
  try {
    const r = await run(["ask", "He", "is", "good", "at", "cook", "noodles."], {
      COACH_HOME: newHome(), COACH_BASE_URL: `${mock.origin}/v1`, COACH_MODEL: "mock", COACH_API_KEY: "test-key",
    });
    assert.equal(r.code, 0, r.err);
    assert.match(JSON.stringify(mock.seen[0].body.messages.at(-1)), /He is good at cook noodles\./);
    assert.equal(mock.seen.length, 2);
  } finally {
    await mock.close();
  }
});

test("check tests the settings and the records, and explains a wrong key", async () => {
  const mock = await startMock("k$HOME=1", undefined, ["not JSON", "not JSON"]);
  const home = newHome();
  try {
    const save = (key: string) =>
      writeFileSync(join(home, "config.env"), `COACH_BASE_URL=${mock.origin}/v1\nCOACH_MODEL=mock\nCOACH_API_KEY=${key}\n`);
    save("k$HOME=1");
    const noRecords = await run(["check"], { COACH_HOME: home });
    assert.equal(noRecords.code, 0, noRecords.err);
    assert.match(noRecords.out, /連線成功。模型回覆：OK\n自動記錄錯誤：這次沒有成功/);
    const good = await run(["check"], { COACH_HOME: home });
    assert.match(good.out, /連線成功。模型回覆：OK\n自動記錄錯誤：可以用/);
    assert.ok(!existsSync(join(home, "progress.json")), "a check is not practice");
    save("wrong");
    const bad = await run(["check"], { COACH_HOME: home });
    assert.notEqual(bad.code, 0);
    assert.match(bad.err, /連線失敗/);
    assert.match(bad.err, /401|bad key/);
  } finally {
    await mock.close();
  }
});

test("text files are sent from the folder where the learner is", async () => {
  const mock = await startMock();
  const work = mkdtempSync(join(tmpdir(), "my essays "));
  writeFileSync(join(work, "essay 1.txt"), "UNIQUE-ESSAY-TEXT");
  try {
    const r = await run(["ask", "@essay 1.txt", "--please correct it"], {
      COACH_HOME: newHome(), COACH_BASE_URL: `${mock.origin}/v1`, COACH_MODEL: "mock", COACH_API_KEY: "test-key",
    }, work);
    assert.equal(r.code, 0, r.err);
    const sent = JSON.stringify(mock.seen.map((s) => s.body));
    assert.match(sent, /UNIQUE-ESSAY-TEXT/);
    assert.match(sent, /--please correct it/);
  } finally {
    await mock.close();
  }
});

test("without settings it says what to do and creates nothing", async () => {
  const home = join(newHome(), "new");
  const r = await run(["ask", "hello"], { COACH_HOME: home });
  assert.equal(r.code, 1);
  assert.match(r.err, /english-coach setup/);
  assert.ok(!existsSync(home));
});

test("photos are sent when the model accepts images", async () => {
  const mock = await startMock();
  const work = mkdtempSync(join(tmpdir(), "photos-"));
  writeFileSync(join(work, "essay.png"), Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  try {
    const r = await run(["ask", "@essay.png", "correct this"], {
      COACH_HOME: newHome(), COACH_BASE_URL: `${mock.origin}/v1`, COACH_MODEL: "mock", COACH_API_KEY: "test-key", COACH_IMAGES: "1",
    }, work);
    assert.equal(r.code, 0, r.err);
    assert.match(JSON.stringify(mock.seen[0].body.messages), /data:image\/png;base64,/);
  } finally {
    await mock.close();
  }
});

test("a private certificate authority works, and an unknown one is refused", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tls-"));
  const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2",
    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  const mock = await startMock("test-key", { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") });
  const env = { COACH_BASE_URL: `${mock.origin}/v1`, COACH_MODEL: "mock", COACH_API_KEY: "test-key" };
  try {
    const trusted = await run(["ask", "hi"], { ...env, COACH_HOME: newHome(), NODE_EXTRA_CA_CERTS: cert });
    assert.equal(trusted.code, 0, trusted.err);
    const before = mock.seen.length;
    const unknown = await run(["ask", "hi"], { ...env, COACH_HOME: newHome() });
    assert.notEqual(unknown.code, 0);
    assert.equal(mock.seen.length, before, "nothing may be sent to a server that is not trusted");
  } finally {
    await mock.close();
  }
});
