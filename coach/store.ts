// Learning records: profile, mistakes with spaced review, and practice days.
// Everything stays in one JSON file on the learner's own machine.
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const REVIEW_INTERVALS_DAYS = [1, 2, 4, 7, 15, 30];

export interface Profile {
  level: string;
  goal: string;
  explainIn: string;
}

export interface Mistake {
  id: string;
  category: string;
  wrong: string;
  right: string;
  note: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  /** Index into REVIEW_INTERVALS_DAYS; past the end means learned. */
  step: number;
  due: string;
}

export interface Progress {
  version: 1;
  profile: Profile;
  mistakes: Mistake[];
  /** Dates on which the learner wrote to the coach. */
  practiceDays: string[];
}

export function localDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return localDate(new Date(y, m - 1, d + days));
}

export function emptyProgress(): Progress {
  return {
    version: 1,
    profile: { level: "", goal: "", explainIn: "繁體中文" },
    mistakes: [],
    practiceDays: [],
  };
}

const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export class Store {
  readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  load(): Progress {
    if (!existsSync(this.file)) return emptyProgress();
    let data: Partial<Progress>;
    try {
      data = JSON.parse(readFileSync(this.file, "utf8"));
    } catch (error) {
      // Never overwrite records we could not read.
      throw new Error(`Cannot read learning records at ${this.file}: ${(error as Error).message}`);
    }
    if (data.version !== 1) throw new Error(`Unsupported learning record version in ${this.file}`);
    const base = emptyProgress();
    return {
      version: 1,
      profile: { ...base.profile, ...data.profile },
      mistakes: data.mistakes ?? [],
      practiceDays: data.practiceDays ?? [],
    };
  }

  save(progress: Progress): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(progress, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }

  setProfile(patch: Partial<Profile>): Profile {
    const progress = this.load();
    for (const key of ["level", "goal", "explainIn"] as const) {
      const value = patch[key]?.trim();
      if (value) progress.profile[key] = value;
    }
    this.save(progress);
    return progress.profile;
  }

  recordMistake(input: Pick<Mistake, "category" | "wrong" | "right" | "note">, today = localDate()): Mistake {
    const progress = this.load();
    const same = progress.mistakes.find(
      (m) => normalize(m.wrong) === normalize(input.wrong) && normalize(m.right) === normalize(input.right),
    );
    if (same) {
      same.count += 1;
      same.lastSeen = today;
      same.note = input.note.trim() || same.note;
      same.step = 0;
      same.due = addDays(today, REVIEW_INTERVALS_DAYS[0]);
      this.save(progress);
      return same;
    }
    const mistake: Mistake = {
      id: randomUUID().slice(0, 8),
      category: input.category.trim().toLowerCase(),
      wrong: input.wrong.trim(),
      right: input.right.trim(),
      note: input.note.trim(),
      count: 1,
      firstSeen: today,
      lastSeen: today,
      step: 0,
      due: addDays(today, REVIEW_INTERVALS_DAYS[0]),
    };
    progress.mistakes.push(mistake);
    this.save(progress);
    return mistake;
  }

  dueMistakes(limit = 5, today = localDate()): Mistake[] {
    return this.load()
      .mistakes.filter((m) => m.step < REVIEW_INTERVALS_DAYS.length && m.due <= today)
      .sort((a, b) => b.count - a.count || a.due.localeCompare(b.due))
      .slice(0, limit);
  }

  reviewResult(id: string, correct: boolean, today = localDate()): Mistake {
    const progress = this.load();
    const mistake = progress.mistakes.find((m) => m.id === id);
    if (!mistake) throw new Error(`No mistake with id ${id}`);
    mistake.step = correct ? mistake.step + 1 : 0;
    mistake.lastSeen = today;
    const days = REVIEW_INTERVALS_DAYS[Math.min(mistake.step, REVIEW_INTERVALS_DAYS.length - 1)];
    mistake.due = addDays(today, days);
    this.save(progress);
    return mistake;
  }

  logPractice(today = localDate()): void {
    const progress = this.load();
    if (progress.practiceDays.includes(today)) return;
    progress.practiceDays.push(today);
    this.save(progress);
  }

  stats(today = localDate()) {
    const { mistakes, practiceDays, profile } = this.load();
    const days = new Set(practiceDays);
    let streak = 0;
    // Today still counts as "not missed yet", so start from yesterday when it is empty.
    for (let day = days.has(today) ? today : addDays(today, -1); days.has(day); day = addDays(day, -1)) streak += 1;
    const byCategory = new Map<string, number>();
    for (const m of mistakes) byCategory.set(m.category, (byCategory.get(m.category) ?? 0) + m.count);
    return {
      profile,
      streak,
      practiceDays: days.size,
      total: mistakes.length,
      learned: mistakes.filter((m) => m.step >= REVIEW_INTERVALS_DAYS.length).length,
      due: mistakes.filter((m) => m.step < REVIEW_INTERVALS_DAYS.length && m.due <= today).length,
      top: [...byCategory].sort((a, b) => b[1] - a[1]).slice(0, 3),
    };
  }
}
