// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TagsPage from "@/app/tags/page";

vi.mock("@/lib/db", () => ({ hasDatabase: false, pool: null }));

afterEach(cleanup);

it("opens the tag requested by the tag query parameter", async () => {
  render(await TagsPage({ searchParams: Promise.resolve({ tag: "search" }) }));

  expect(screen.getByRole("heading", { level: 2, name: "#搜索" })).toBeTruthy();
  expect(screen.getByRole("link", { current: "page", name: "搜索 1 篇" })).toBeTruthy();
});

it.each([
  { tag: undefined, reason: "missing" },
  { tag: "不存在", reason: "unknown" },
  { tag: ["search", "backend"], reason: "repeated" },
])("selects a most-used tag when the query parameter is $reason", async ({ tag }) => {
  render(await TagsPage({ searchParams: Promise.resolve({ tag }) }));

  expect(screen.getByRole("heading", { level: 2, name: "#PostgreSQL" })).toBeTruthy();
  expect(screen.getByRole("link", { current: "page", name: "PostgreSQL 2 篇" })).toBeTruthy();
});
