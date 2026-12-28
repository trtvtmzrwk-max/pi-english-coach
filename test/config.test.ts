import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { literalKey, readConfig } from "../coach/config.ts";

function file(text: string) {
  const path = join(mkdtempSync(join(tmpdir(), "coach-")), "config.env");
  writeFileSync(path, text);
  return path;
}

test("reads the saved endpoint with defaults", () => {
  const c = readConfig(file("# note\nCOACH_BASE_URL=http://10.0.0.5:8000/v1/\nCOACH_MODEL=my/model\n"), {});
  assert.equal(c.baseUrl, "http://10.0.0.5:8000/v1");
  assert.equal(c.api, "openai-completions");
  assert.equal(c.apiKey, "none");
  assert.equal(c.images, false);
});

test("environment wins, and a key may contain = $ and quotes", () => {
  const path = file("COACH_BASE_URL=http://a/v1\nCOACH_MODEL=m\nCOACH_API_KEY=a=b$c\"d\n");
  assert.equal(readConfig(path, {}).apiKey, 'a=b$c"d');
  assert.equal(readConfig(path, { COACH_MODEL: "other" }).model, "other");
});

test("rejects missing or invalid settings", () => {
  assert.throws(() => readConfig("/nonexistent", {}), /setup/);
  assert.throws(() => readConfig(file("COACH_BASE_URL=ftp://x\nCOACH_MODEL=m"), {}), /http/);
  assert.throws(() => readConfig(file("COACH_BASE_URL=http://x\nCOACH_MODEL=m\nCOACH_API=soap"), {}), /COACH_API/);
  assert.throws(() => readConfig(file("COACH_BASE_URL=http://x\nCOACH_MODEL=m\nCOACH_MAX_TOKENS=-1"), {}), /positive/);
});

test("keys are never expanded or executed by pi", () => {
  assert.equal(literalKey("!rm $HOME"), "$!rm $$HOME");
  assert.equal(literalKey("sk-plain"), "sk-plain");
});
