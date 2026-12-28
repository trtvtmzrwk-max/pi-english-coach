import assert from "node:assert/strict";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { addDays, REVIEW_INTERVALS_DAYS, Store } from "../coach/store.ts";

const fresh = () => new Store(join(mkdtempSync(join(tmpdir(), "coach-")), "data", "progress.json"));
const sample = { category: "Tense", wrong: "I go yesterday", right: "I went yesterday", note: "past" };

test("dates cross month and year ends", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
});

test("a repeated mistake is counted once and comes back tomorrow", () => {
  const s = fresh();
  s.recordMistake(sample, "2026-01-01");
  const again = s.recordMistake({ ...sample, wrong: " i  GO yesterday" }, "2026-01-05");
  assert.equal(again.count, 2);
  assert.equal(again.due, "2026-01-06");
  assert.equal(s.load().mistakes.length, 1);
});

test("correct answers space out until learned; a wrong one restarts", () => {
  const s = fresh();
  let m = s.recordMistake(sample, "2026-01-01");
  assert.equal(s.dueMistakes(5, "2026-01-01").length, 0);
  assert.equal(s.dueMistakes(5, "2026-01-02").length, 1);
  m = s.reviewResult(m.id, true, "2026-01-02");
  assert.equal(m.due, "2026-01-04");
  m = s.reviewResult(m.id, false, "2026-01-04");
  assert.equal(m.due, "2026-01-05");
  for (const _ of REVIEW_INTERVALS_DAYS) m = s.reviewResult(m.id, true, "2026-02-01");
  assert.equal(s.stats("2030-01-01").learned, 1);
  assert.equal(s.dueMistakes(5, "2030-01-01").length, 0);
});

test("streak survives until a day is missed", () => {
  const s = fresh();
  for (const day of ["2026-01-01", "2026-01-02", "2026-01-02"]) s.logPractice(day);
  assert.equal(s.stats("2026-01-02").practiceDays, 2);
  assert.equal(s.stats("2026-01-03").streak, 2);
  assert.equal(s.stats("2026-01-04").streak, 0);
});

test("records are private and a damaged file is never overwritten", () => {
  const s = fresh();
  s.setProfile({ level: "B1", goal: "  " });
  assert.equal(statSync(s.file).mode & 0o777, 0o600);
  assert.equal(s.load().profile.goal, "");
  writeFileSync(s.file, "{broken");
  assert.throws(() => s.recordMistake(sample), /Cannot read learning records/);
});
