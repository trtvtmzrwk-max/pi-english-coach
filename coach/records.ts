// Turns each exchange into learning records with a second small request, instead of tool calls.
// Many private servers have no tool calling, and models often forget to call tools while they teach.
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Mistake } from "./store.ts";

/** customType of the hidden message that starts a lesson. */
export const LESSON = "coach-lesson";

export interface LessonDetails {
  lesson: string;
  /** The mistakes that a review lesson asks about, and the day it started. */
  ids?: string[];
  date?: string;
}

export interface Exchange extends Partial<LessonDetails> {
  /** What the coach said before the learner's message. */
  question: string;
  learner: string;
  hasPhoto: boolean;
  reply: string;
}

export interface Records {
  mistakes: Pick<Mistake, "category" | "wrong" | "right" | "note">[];
  reviews: { id: string; correct: boolean }[];
  level: string;
}

export type RecordKind = "mistakes" | "test" | "review";

const CATEGORIES = [
  "tense", "agreement", "article", "preposition", "plural", "word-choice",
  "word-form", "spelling", "punctuation", "word-order", "other",
];

type Content = string | { type: string; text?: string }[];

const textOf = (content: Content) =>
  typeof content === "string" ? content : content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

/** The coach's newest reply and the learner's message it answers. Undefined if the reply only started a lesson. */
export function lastExchange(branch: SessionEntry[]): Exchange | undefined {
  const found = { question: "", learner: "", hasPhoto: false, reply: "" };
  for (const entry of branch.toReversed()) {
    if (entry.type === "custom_message" && entry.customType === LESSON) {
      return found.learner ? { ...found, ...(entry.details as LessonDetails) } : undefined;
    }
    if (entry.type !== "message") continue;
    const { message } = entry;
    if (message.role === "assistant" && (message.stopReason === "stop" || message.stopReason === "length")) {
      if (!found.reply) found.reply = textOf(message.content);
      else if (found.learner && !found.question) found.question = textOf(message.content);
    } else if (message.role === "user" && found.reply && !found.question) {
      found.learner = `${textOf(message.content)}\n${found.learner}`;
      found.hasPhoto ||= typeof message.content !== "string" && message.content.some((part) => part.type === "image");
    }
  }
  return found.learner ? found : undefined;
}

const block = (tag: string, text: string) => `<${tag}>\n${text.trim()}\n</${tag}>`;

export function recordRequest(kind: RecordKind, exchange: Exchange, reviewing: Mistake[], explainIn: string) {
  if (kind === "review") {
    return {
      system: `You keep the records of an English learner. These saved mistakes are being reviewed:
${JSON.stringify(reviewing.map(({ id, wrong, right }) => ({ id, wrong, right })))}

You get the coach's question, the learner's answer, and the coach's reply. Answer with one JSON object and nothing else, like this:
{"reviews":[{"id":"1a2b3c4d","correct":true}]}

- List the saved mistake that the question tested, if the reply says whether the answer was right or wrong. "correct" is true only if the answer was right.
- If the reply does not judge an answer, answer {"reviews":[]}.`,
      user: [block("question", exchange.question), block("answer", exchange.learner), block("reply", exchange.reply)].join("\n\n"),
    };
  }
  const test = kind === "test";
  return {
    system: `You keep the records of an English learner. You get the learner's message and the coach's reply. Answer with one JSON object and nothing else, like this:
{"mistakes":[{"category":"tense","wrong":"Yesterday I go","right":"Yesterday I went","note":"one short reason in ${explainIn}"}]${test ? ',"level":"A2"' : ""}}

- List the mistakes in the learner's own English that the coach corrected, the most important first, at most 3.
- "wrong" is the learner's exact words: the part that is wrong with a word or two around it, such as "three book". "right" is the same part corrected.
- "category" is one of: ${CATEGORIES.join(", ")}.
- Leave out style tips, capital letters, the coach's own examples, text that somebody else wrote, sentences the learner only asks about, and wrong answers to choice or reading questions.
- If nothing is left, use an empty list.${test ? '\n- "level" is the CEFR level (A1 to C2) that the coach gave as the result of the level test, or "" if this reply gives no result.' : ""}`,
    user: [block("learner", exchange.learner), block("coach", exchange.reply)].join("\n\n"),
  };
}

const plain = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();

/** Keeps only entries that fit the exchange. Undefined means that the answer was not usable JSON. */
export function parseRecords(kind: RecordKind, answer: string, exchange: Exchange, reviewing: Mistake[]): Records | undefined {
  // Some servers leave the model's thinking in the text.
  const text = answer.split("</think>").at(-1)!;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    return undefined;
  }
  const list = kind === "review" ? data.reviews : data.mistakes;
  if (!Array.isArray(list)) return undefined;
  const items = list.filter((item) => typeof item === "object" && item !== null);

  if (kind === "review") {
    const reviews = items.filter((r) => typeof r.correct === "boolean" && reviewing.some((m) => m.id === r.id));
    return { mistakes: [], reviews, level: "" };
  }
  const learner = plain(exchange.learner);
  const mistakes = items
    .map((m) => ({
      category: CATEGORIES.includes(m.category) ? m.category : "other",
      wrong: String(m.wrong ?? ""),
      right: String(m.right ?? ""),
      note: String(m.note ?? ""),
    }))
    // A mistake must be a real quote. Words in a photo cannot be checked.
    .filter((m) => plain(m.wrong) && plain(m.right) && plain(m.wrong) !== plain(m.right) && (exchange.hasPhoto || learner.includes(plain(m.wrong))))
    .slice(0, 3);
  const level = kind === "test" ? (/\b[ABC][12]\b/.exec(String(data.level ?? ""))?.[0] ?? "") : "";
  return { mistakes, reviews: [], level };
}
