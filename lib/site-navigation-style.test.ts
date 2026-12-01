import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const stylesheet = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

describe("account menu focus styles", () => {
  it("suppresses the global menu-item focus outline inside the account menu", () => {
    const focusReset = new RegExp(String.raw`\.account-menu-popover\s+\[role=["']menuitem["']\]:focus\s*\{[\s\S]*?outline:\s*none\s*;[\s\S]*?box-shadow:\s*none\s*;`);
    expect(focusReset.test(stylesheet)).toBe(true);
  });
});
