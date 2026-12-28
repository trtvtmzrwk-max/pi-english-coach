// A tiny stand-in for a private LLM endpoint. It speaks the three supported streaming formats.
import { createServer, type IncomingMessage, type RequestListener } from "node:http";
import { createServer as createTlsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

export interface Seen {
  path: string;
  headers: IncomingMessage["headers"];
  body: any;
}

const RECORDS = `Here you are:
\`\`\`json
{"mistakes":[
  {"category":"word-form","wrong":"good at cook","right":"good at cooking","note":"at 後面用 -ing"},
  {"category":"tense","wrong":"I go","right":"I went","note":"過去式"},
  {"category":"tense","wrong":"words the learner never wrote","right":"x","note":""}
],"level":"A2"}
\`\`\``;

const isRecordRequest = (body: any) => JSON.stringify(body).includes("You keep the records of an English learner");

function decide(body: any): string {
  const all = JSON.stringify(body);
  if (isRecordRequest(body)) {
    // The saved mistakes come before the example, so the first id is a real one.
    const id = all.includes("are being reviewed") && /\\"id\\":\\"([0-9a-f]{8})/.exec(all)?.[1];
    return id ? JSON.stringify({ reviews: [{ id, correct: true }] }) : RECORDS;
  }
  const last = JSON.stringify((body.messages ?? body.input ?? []).at(-1) ?? "");
  if (last.includes("Reply with exactly: OK")) return "OK";
  const lesson = /Start a (writing|reading|review|short level test)/.exec(last)?.[1];
  if (lesson) return `LESSON ${lesson}${last.includes("good at cook") ? " with saved mistake" : ""}`;
  return "Good job! good at cook → good at cooking";
}

function events(path: string, text: string): string[] {
  const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
  const named = (value: { type: string; [key: string]: unknown }) => `event: ${value.type}\n${data(value)}`;

  if (path.endsWith("/chat/completions")) {
    const chunk = (delta: unknown, finish: string | null = null) =>
      data({ id: "c1", object: "chat.completion.chunk", created: 1, model: "mock", choices: [{ index: 0, delta, finish_reason: finish }] });
    return [chunk({ role: "assistant", content: text }), chunk({}, "stop"), "data: [DONE]\n\n"];
  }

  if (path.endsWith("/messages")) {
    return [
      named({ type: "message_start", message: { id: "m1", type: "message", role: "assistant", model: "mock", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }),
      named({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
      named({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }),
      named({ type: "content_block_stop", index: 0 }),
      named({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }),
      named({ type: "message_stop" }),
    ];
  }

  const item = { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  return [
    named({ type: "response.created", response: { id: "r1", status: "in_progress", output: [] } }),
    named({ type: "response.output_item.added", output_index: 0, item: { ...item, content: [], status: "in_progress" } }),
    named({ type: "response.content_part.added", item_id: "msg_1", output_index: 0, content_index: 0, part: { type: "output_text", text: "", annotations: [] } }),
    named({ type: "response.output_text.delta", item_id: "msg_1", output_index: 0, content_index: 0, delta: text }),
    named({ type: "response.output_item.done", output_index: 0, item }),
    named({ type: "response.completed", response: { id: "r1", status: "completed", output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } }),
  ];
}

/** `records` replaces the first answers to record-keeping requests. */
export async function startMock(key = "test-key", tls?: { key: string; cert: string }, records: string[] = []) {
  const seen: Seen[] = [];
  const handler: RequestListener = async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const path = (req.url ?? "").split("?")[0];
    seen.push({ path, headers: req.headers, body: raw ? JSON.parse(raw) : undefined });
    const given = req.headers.authorization?.replace(/^Bearer /, "") ?? req.headers["x-api-key"];
    if (given !== key) {
      res.writeHead(401, { "content-type": "application/json" }).end('{"error":{"message":"bad key","type":"invalid_request_error"}}');
      return;
    }
    const { body } = seen.at(-1)!;
    let text = decide(body);
    if (isRecordRequest(body)) {
      text = records.shift() ?? text;
      await delay(300); // Slow enough to show whether anything waits for the records.
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of events(path, text)) res.write(event);
    res.end();
  };
  const server = tls ? createTlsServer(tls, handler) : createServer(handler);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return { origin: `${tls ? "https" : "http"}://127.0.0.1:${port}`, seen, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) };
}
