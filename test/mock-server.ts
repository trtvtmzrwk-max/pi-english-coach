// Runs the mock endpoint on its own: prints its address, then "seen <n>" lines as requests arrive.
import { startMock } from "./mock-llm.ts";

const mock = await startMock();
console.log(mock.origin);
process.stdin.resume().on("end", () => process.exit(0));
