// What each slash command asks the model to do. Teaching rules live in SYSTEM.md.
import type { Mistake } from "./store.ts";

export const LESSONS = {
  write: {
    description: "寫作：給題目，改你寫的句子",
    task: "Start a writing lesson. Give one everyday topic that fits the learner's level and ask for 3 to 5 sentences. Offer two or three useful phrases. Then stop and wait for the learner's writing.",
  },
  read: {
    description: "閱讀：一篇短文和 3 個問題",
    task: "Start a reading lesson. Write one short passage of 80 to 150 words at the learner's level, about daily life, then ask 3 questions about it. Do not reveal the answers. Then stop and wait for the learner's answers.",
  },
  test: {
    description: "測驗：看看你大概是什麼程度",
    task: "Start a short level test of 10 numbered questions, all in one message: 4 grammar choices, 2 phrases to explain, 3 questions about 1 short passage, and 1 writing question that needs 3 sentences. Do not number the passage. Tell the learner to write ? when they do not know, and to send all the answers in one message. Do not reveal the answers. After the learner answers, mark it, give an approximate CEFR level, and say that this short test is only a rough guess. If you are between two levels, choose the lower one. This is the only level test here, so do not offer another one.",
  },
} as const;

export function reviewTask(due: Mistake[]): string {
  const items = due.map((m) => ({ category: m.category, wrong: m.wrong, right: m.right, note: m.note }));
  return [
    `Start a review lesson with these ${due.length} saved mistakes:`,
    JSON.stringify(items),
    "Ask about one mistake at a time with a new sentence that tests the same point. Do not show the saved answer first. After each answer, say clearly if it is right, then ask the next one. When all are done, give a short summary.",
  ].join("\n");
}
