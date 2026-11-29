import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const stylesheet = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

describe("account menu focus styles", () => {
  it("suppresses the global menu-item focus outline inside the account menu", () => {
    const focusReset = /\.account-menu-popover\s+\[role=["']menuitem["']\]:focus\s*\{[^}]*outline:\s*none\s*;[^}]*box-shadow:\s*none\s*;/s;
    expect(focusReset.test(stylesheet)).toBe(true);
  });
});
