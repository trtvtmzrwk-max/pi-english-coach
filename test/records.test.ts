import assert from "node:assert/strict";
import test from "node:test";
import { LESSON, lastExchange, parseRecords } from "../coach/records.ts";
import type { Mistake } from "../coach/store.ts";

const exchange = { question: "", learner: "Yesterday I  go home.\nShe don’t like it.", hasPhoto: false, reply: "" };
const entry = (role: string, text: string, more = {}) => ({ type: "message", message: { role, content: [{ type: "text", text }], stopReason: "stop", ...more } });
const lesson = (details: object) => ({ type: "custom_message", customType: LESSON, content: "Start", details });
const last = (...entries: object[]) => lastExchange(entries as any);

test("only real quotes with a different correction are kept, at most three", () => {
  const mistake = (wrong: unknown, right: unknown, category = "tense") => ({ category, wrong, right, note: "n" });
  const answer = JSON.stringify({
    mistakes: [
      mistake("yesterday i go", "Yesterday I went"), mistake("She don't", "She doesn't", "made-up"), mistake("invented", "x"),
      mistake("home", "Home"), mistake(null, 3), "text", mistake("like", "likes"), mistake("it", "them"),
    ],
  });
  const records = parseRecords("mistakes", answer, exchange, []);
  assert.deepEqual(records?.mistakes.map((m) => [m.wrong, m.category]), [["yesterday i go", "tense"], ["She don't", "other"], ["like", "tense"]]);
  // Words in a photo cannot be compared with the message.
  assert.equal(parseRecords("mistakes", '{"mistakes":[{"wrong":"in the photo","right":"x"}]}', { ...exchange, hasPhoto: true }, [])?.mistakes.length, 1);
});

test("JSON is found after thinking text and inside a code fence", () => {
  const answer = '<think>maybe {"mistakes": []}?</think>Sure:\n```json\n{"mistakes":[{"wrong":"I go","right":"I went"}],"level":"about A2 or B1"}\n```';
  assert.equal(parseRecords("test", answer, { ...exchange, learner: "I go" }, [])?.level, "A2");
  assert.equal(parseRecords("mistakes", answer, { ...exchange, learner: "I go" }, [])?.level, "");
  for (const bad of ["", "no", "[]", '{"mistakes":"none"}', '{"mistakes":[']) assert.equal(parseRecords("mistakes", bad, exchange, []), undefined);
});

test("reviews are kept only for mistakes in the lesson", () => {
  const answer = '{"reviews":[{"id":"aaaa1111","correct":true},{"id":"ffff0000","correct":true},{"id":"aaaa1111","correct":"yes"}]}';
  assert.deepEqual(parseRecords("review", answer, exchange, [{ id: "aaaa1111" } as Mistake])?.reviews, [{ id: "aaaa1111", correct: true }]);
});

test("the last exchange belongs to the lesson that is running", () => {
  const talk = [entry("user", "old"), entry("assistant", "old reply"), lesson({ lesson: "review", ids: ["a"] }), entry("assistant", "Q1")];
  assert.equal(last(...talk), undefined, "a lesson that just started has no answer to look at");
  assert.deepEqual(last(...talk, entry("user", "one"), entry("user", "two"), entry("assistant", "", { stopReason: "error" }), entry("assistant", "Right! Q2")), {
    question: "Q1", learner: "one\ntwo\n", hasPhoto: false, reply: "Right! Q2", lesson: "review", ids: ["a"],
  });
  assert.equal(last(entry("user", "hi"), entry("assistant", "Hello"))?.lesson, undefined);
});
