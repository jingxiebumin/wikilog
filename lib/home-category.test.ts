// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import HomePage from "@/app/page";

vi.mock("@/lib/db", () => ({ hasDatabase: false, pool: null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(cleanup);

it("按首页 category 参数选中分类并显示该分类的文章和篇数", async () => {
  render(await HomePage({ searchParams: Promise.resolve({ category: "engineering" }) }));

  expect(screen.getByRole("heading", { level: 2, name: "工程实践" })).toBeTruthy();
  expect(screen.getByText("2 篇")).toBeTruthy();
  expect(screen.getByRole("button", { name: "工程实践", pressed: true })).toBeTruthy();
  expect(screen.getAllByRole("article")).toHaveLength(2);
  expect(screen.getByRole("link", { name: "把 MDX 当作数据，而不是可执行代码" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "中文搜索先从连续子串开始" })).toBeNull();
});

it.each([undefined, "missing"])("首页 category 参数为 %s 时显示全部文章", async (category) => {
  render(await HomePage({ searchParams: Promise.resolve({ category }) }));

  expect(screen.getByRole("heading", { level: 2, name: "全部文章" })).toBeTruthy();
  expect(screen.getByText("5 篇")).toBeTruthy();
  expect(screen.getByRole("button", { name: "全部", pressed: true })).toBeTruthy();
});
