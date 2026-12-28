// pi extension: turns pi into an English reading and writing coach that talks only to one private LLM endpoint.
import { join } from "node:path";
import { CustomEditor, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { literalKey, readConfig } from "./config.ts";
import { LESSONS, reviewTask } from "./lessons.ts";
import { type Exchange, LESSON, type LessonDetails, lastExchange, parseRecords, type RecordKind, recordRequest, type Records } from "./records.ts";
import { localDate, type Mistake, REVIEW_INTERVALS_DAYS, Store } from "./store.ts";

const PROVIDER = "private";

// Built-in pi commands that upload data, add other providers, or load outside sessions.
const BLOCKED = new Set(["share", "bug", "login", "logout", "import", "trust", "changelog"]);
const BLOCKED_TEXT = "這個功能已關閉：英語教練只連接你設定的 LLM 接口。";

const commandName = (text: string) => /^\/([a-z-]+)/.exec(text.trim())?.[1];

class CoachEditor extends CustomEditor {
  constructor(notify: (message: string) => void, ...args: ConstructorParameters<typeof CustomEditor>) {
    super(...args);
    // pi assigns onSubmit after construction and handles its own commands there, so guard the assignment.
    let submit: ((text: string) => void) | undefined;
    Object.defineProperty(this, "onSubmit", {
      configurable: true,
      get: () => submit && ((text: string) => {
        const name = commandName(text);
        if (name && BLOCKED.has(name)) {
          this.setText("");
          notify(BLOCKED_TEXT);
          return;
        }
        return submit?.(text);
      }),
      set: (handler) => {
        submit = handler;
      },
    });
  }
}

export default function (pi: ExtensionAPI) {
  const home = process.env.COACH_HOME;
  if (!home) throw new Error("COACH_HOME is not set. Start the coach with bin/english-coach.");

  const config = readConfig(join(home, "config.env"));
  pi.registerProvider(PROVIDER, {
    name: "Private LLM",
    baseUrl: config.baseUrl,
    api: config.api,
    apiKey: literalKey(config.apiKey),
    models: [
      {
        id: config.model,
        name: config.model,
        reasoning: false,
        input: config.images ? ["text", "image"] : ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: config.contextWindow,
        maxTokens: Math.min(config.maxTokens, config.contextWindow),
      },
    ],
  });

  const store = new Store(join(home, "progress.json"));
  // Set by "english-coach check", which must not count as practice.
  const checking = process.env.COACH_CHECK === "1";

  // Rebuilt only at session start and after profile changes, so the prompt prefix stays cacheable.
  let learner = "";
  const refreshLearner = () => {
    const s = store.stats();
    learner = [
      `Level: ${s.profile.level || "unknown. Use easy English."}`,
      `Goal: ${s.profile.goal || "not set"}`,
      `Explain hard points in: ${s.profile.explainIn}`,
      `Frequent mistake types: ${s.top.map(([name, n]) => `${name} (${n})`).join(", ") || "none yet"}`,
      `Mistakes due for review: ${s.due}`,
    ].join("\n");
  };

  const summary = () => {
    const s = store.stats();
    return [
      `程度：${s.profile.level || "還沒測，可以輸入 /test"}`,
      `目標：${s.profile.goal || "還沒設定，可以輸入 /profile"}`,
      `練習：共 ${s.practiceDays} 天，連續 ${s.streak} 天`,
      `錯誤：記錄 ${s.total} 個，今天要複習 ${s.due} 個，已學會 ${s.learned} 個`,
      `最常錯：${s.top.map(([name, n]) => `${name} ${n} 次`).join("、") || "還沒有紀錄"}`,
    ];
  };

  const startLesson = (task: string, details: LessonDetails) =>
    pi.sendMessage({ customType: LESSON, content: task, display: false, details }, { triggerTurn: true, deliverAs: "followUp" });

  pi.on("session_start", (_event, ctx: ExtensionContext) => {
    refreshLearner();
    if (ctx.mode !== "tui") return;
    ctx.ui.setTitle("English Coach");
    ctx.ui.setWorkingMessage("教練正在回覆");
    ctx.ui.setHiddenThinkingLabel("");
    ctx.ui.setHeader((_tui, theme) =>
      new Text(
        [
          theme.bold(theme.fg("accent", "English Coach 英語讀寫教練")),
          `${theme.fg("accent", "/write")} 寫作   ${theme.fg("accent", "/read")} 閱讀   ${theme.fg("accent", "/review")} 複習   ${theme.fg("accent", "/test")} 測程度   ${theme.fg("accent", "/progress")} 看進度`,
          theme.fg("dim", "也可以直接貼上英文請我改。輸入 /quit 離開。"),
        ].join("\n"),
        1,
        1,
      ),
    );
    ctx.ui.setFooter((_tui, theme) => new Text(theme.fg("dim", `模型：${config.model}   紀錄存在你的電腦上`), 1, 0));
    const due = store.stats().due;
    if (due > 0) ctx.ui.notify(`今天有 ${due} 個錯誤要複習，輸入 /review 開始。`, "info");
    ctx.ui.setEditorComponent((tui, theme, keybindings) =>
      new CoachEditor((message) => ctx.ui.notify(message, "warning"), tui, theme, keybindings),
    );
    ctx.ui.addAutocompleteProvider((current) => ({
      ...current,
      async getSuggestions(lines, line, col, options) {
        const found = await current.getSuggestions(lines, line, col, options);
        if (!found?.prefix.startsWith("/")) return found;
        return { ...found, items: found.items.filter((item) => !BLOCKED.has(item.value.replace(/^\//, "").trim())) };
      },
      applyCompletion: (...args) => current.applyCompletion(...args),
      shouldTriggerFileCompletion: (...args) => current.shouldTriggerFileCompletion?.(...args) ?? true,
    }));
  });

  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections.learner = learner;
  });

  const tell = (ctx: ExtensionContext, text: string, type: "info" | "warning" = "info") =>
    ctx.hasUI ? ctx.ui.notify(text, type) : console.error(text);

  const stop = new AbortController();

  /** Asks the same private endpoint to list what the coach just corrected. */
  async function extract(kind: RecordKind, exchange: Exchange, reviewing: Mistake[], ctx: ExtensionContext): Promise<Records> {
    const { system, user } = recordRequest(kind, exchange, reviewing, store.load().profile.explainIn);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const answer = await ctx.modelRegistry.complete(
        ctx.model!,
        { systemPrompt: system, messages: [{ role: "user", content: [{ type: "text", text: user }], timestamp: Date.now() }] },
        { maxTokens: ctx.model!.maxTokens, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(120_000)]) },
      );
      if (answer.stopReason === "error" || answer.stopReason === "aborted") throw new Error(answer.errorMessage ?? answer.stopReason);
      const text = answer.content.map((part) => (part.type === "text" ? part.text : "")).join("");
      const records = parseRecords(kind, text, exchange, reviewing);
      if (records) return records;
    }
    throw new Error("模型沒有回傳可用的格式");
  }

  async function keepRecords(exchange: Exchange, ctx: ExtensionContext): Promise<void> {
    store.logPractice();
    // What the review lesson has not asked yet. When nothing is left, the talk goes on as usual.
    const { ids = [], date = "" } = exchange;
    const reviewing = store.load().mistakes.filter((m) => ids.includes(m.id) && m.lastSeen < date);
    const kind = reviewing.length > 0 ? "review" : exchange.lesson === "test" ? "test" : "mistakes";
    // Without any English there is nothing to correct.
    if (kind === "mistakes" && !exchange.hasPhoto && !/[a-z]{2}/i.test(exchange.learner)) return;

    const { mistakes, reviews, level } = await extract(kind, exchange, reviewing, ctx);
    const news: string[] = [];
    for (const mistake of mistakes) store.recordMistake(mistake);
    if (mistakes.length > 0) {
      news.push(`✎ 記下 ${mistakes.length} 個錯誤，明天起複習：${mistakes.map((m) => `${m.wrong} → ${m.right}`).join("、")}`);
    }
    for (const review of reviews) {
      const m = store.reviewResult(review.id, review.correct);
      const next = m.step >= REVIEW_INTERVALS_DAYS.length ? "已經學會了" : `下次複習 ${m.due}`;
      news.push(`✎ 複習結果：${review.correct ? "答對" : "再練一次"}，${next}`);
    }
    if (level) {
      store.setProfile({ level });
      refreshLearner();
      news.push(`✎ 程度記成 ${level}，可以用 /profile 修改`);
    }
    // One message, because a second one would replace the first on the screen.
    if (news.length > 0) tell(ctx, news.join("\n"));
  }

  // Records are kept in the background, one exchange at a time, so the learner never waits for them.
  let pending = Promise.resolve();
  pi.on("turn_end", ({ message }, ctx) => {
    if (checking || message.role !== "assistant" || (message.stopReason !== "stop" && message.stopReason !== "length")) return;
    const exchange = lastExchange(ctx.sessionManager.getBranch());
    if (!exchange) return;
    pending = pending
      .then(() => keepRecords(exchange, ctx))
      .catch((error: Error) => tell(ctx, `這次的紀錄沒有存成功：${error.message}`, "warning"));
  });
  pi.on("session_shutdown", async ({ reason }) => {
    const hint = reason === "quit" && setTimeout(() => console.error("正在存紀錄，請稍等。"), 1_500);
    const limit = setTimeout(() => stop.abort(), 30_000);
    await pending;
    if (hint) clearTimeout(hint);
    clearTimeout(limit);
  });

  pi.on("message_end", async ({ message }, ctx) => {
    if (!checking || message.role !== "assistant" || message.stopReason !== "stop") return;
    const sample = { question: "", learner: "Yesterday I go to school by bus.", hasPhoto: false, reply: "One mistake: go → went. Yesterday is in the past." };
    const works = await extract("mistakes", sample, [], ctx).then((r) => r.mistakes.length > 0, () => false);
    const text = `自動記錄錯誤：${works ? "可以用" : "這次沒有成功。仍然可以上課，但錯誤可能不會自動存下來"}`;
    return { message: { ...message, content: [...message.content, { type: "text", text }] } };
  });

  // "!text" would normally run a shell command.
  pi.on("user_bash", () => ({
    result: { output: "英語教練不執行系統指令。", exitCode: 1, cancelled: false, truncated: false },
  }));

  for (const [name, lesson] of Object.entries(LESSONS)) {
    pi.registerCommand(name, { description: lesson.description, handler: async () => startLesson(lesson.task, { lesson: name }) });
  }

  pi.registerCommand("review", {
    description: "複習：重練到期的錯誤",
    handler: async (_args, ctx) => {
      const due = store.dueMistakes();
      if (due.length === 0) {
        ctx.ui.notify("今天沒有要複習的錯誤。可以輸入 /write 或 /read。", "info");
        return;
      }
      startLesson(reviewTask(due), { lesson: "review", ids: due.map((m) => m.id), date: localDate() });
    },
  });

  pi.registerCommand("progress", {
    description: "進度：看學習紀錄",
    handler: async (_args, ctx) => ctx.ui.notify(summary().join("\n"), "info"),
  });

  pi.registerCommand("profile", {
    description: "設定：你的程度、目標和解釋用的語言",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) return;
      const { profile } = store.load();
      const level = await ctx.ui.input("你的程度（A1 到 C2，不知道可留空）", profile.level || "A2");
      const goal = await ctx.ui.input("你的目標", profile.goal || "能和朋友聊天");
      const explainIn = await ctx.ui.input("用什麼語言解釋難的地方", profile.explainIn);
      store.setProfile({ level, goal, explainIn });
      refreshLearner();
      ctx.ui.notify("已儲存。", "info");
    },
  });
}
