const DAY_MS = 86_400_000;
const shanghaiDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });

function calendarDate(value: string | number): string {
  const parts = shanghaiDate.formatToParts(new Date(value));
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

type DatedSession = { id: string; lastQuestionAt?: string | null; updatedAt?: string };

/** Mutually exclusive Shanghai calendar-day buckets, ordered by actual question submission. */
export function groupQaSessions<T extends DatedSession>(sessions: readonly T[], now = Date.now()): Array<{ label: string; sessions: T[] }> {
  const today = Date.parse(calendarDate(now));
  const groups = new Map<string, T[]>();
  const questionTime = (session: DatedSession) => session.lastQuestionAt === undefined ? session.updatedAt ?? null : session.lastQuestionAt;
  const ordered = sessions.filter((session) => questionTime(session) && Number.isFinite(Date.parse(questionTime(session)!)))
    .slice().sort((a, b) => Date.parse(questionTime(b)!) - Date.parse(questionTime(a)!) || a.id.localeCompare(b.id));
  for (const session of ordered) {
    const date = calendarDate(questionTime(session)!);
    const days = Math.max(0, (today - Date.parse(date)) / DAY_MS);
    const label = days === 0 ? "今天" : days < 7 ? "7天内" : days < 30 ? "30天内" : date.slice(0, 7);
    const group = groups.get(label) ?? [];
    group.push(session);
    groups.set(label, group);
  }
  return [...groups].map(([label, sessions]) => ({ label, sessions }));
}

export function millisecondsUntilShanghaiMidnight(now = Date.now()): number {
  return Date.parse(`${calendarDate(now)}T00:00:00+08:00`) + DAY_MS - now;
}
