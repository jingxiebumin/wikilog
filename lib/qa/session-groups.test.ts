import { describe, expect, it } from "vitest";
import { groupQaSessions, millisecondsUntilShanghaiMidnight } from "./session-groups";

const session = (id: string, lastQuestionAt: string) => ({ id, title: id, lastQuestionAt, updatedAt: lastQuestionAt });
const now = Date.parse("2026-12-07T03:00:00Z"); // December 7, 11:00 in Shanghai.

describe("Shanghai Q&A session time groups", () => {
  it("assigns today, seven-day, thirty-day and older monthly buckets exclusively", () => {
    const groups = groupQaSessions([
      session("today", "2026-12-06T16:01:00Z"),
      session("six-days", "2026-11-30T16:00:00Z"),
      session("seven-days", "2026-11-29T16:00:00Z"),
      session("twenty-nine-days", "2026-11-07T16:00:00Z"),
      session("thirty-days", "2026-11-06T16:00:00Z"),
      session("older-month", "2026-10-30T16:00:00Z"),
    ], now);
    expect(groups.map(({ label, sessions }) => [label, sessions.map(({ id }) => id)])).toEqual([
      ["今天", ["today"]], ["7天内", ["six-days"]], ["30天内", ["seven-days", "twenty-nine-days"]],
      ["2026-11", ["thirty-days"]], ["2026-10", ["older-month"]],
    ]);
  });

  it("omits sessions that have never had a submitted question and sorts sessions by latest question", () => {
    const groups = groupQaSessions([
      { id: "draft", updatedAt: "2026-12-07T02:00:00Z", lastQuestionAt: null },
      session("older", "2026-12-07T01:00:00Z"), session("newer", "2026-12-07T02:00:00Z"),
    ], now);
    expect(groups).toHaveLength(1);
    expect(groups[0].sessions.map(({ id }) => id)).toEqual(["newer", "older"]);
  });

  it("recalculates at Shanghai midnight regardless of host timezone", () => {
    expect(millisecondsUntilShanghaiMidnight(Date.parse("2026-12-06T16:00:00Z"))).toBe(86_400_000);
    expect(millisecondsUntilShanghaiMidnight(Date.parse("2026-12-06T15:59:00Z"))).toBe(60_000);
  });
});
