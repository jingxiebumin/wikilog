import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "@/lib/auth/errors";
import { adminQaErrorResponse } from "./route-utils";

vi.mock("./settings-repository", () => ({ getQaSettings: async () => ({ diagnosticLoggingEnabled: true }) }));

describe("admin Q&A route errors", () => {
  afterEach(() => vi.restoreAllMocks());

  it("classifies database failures as server errors while returning a generic response", async () => {
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = Object.assign(new Error("question text and API key must not be returned"), { code: "42703" });

    const response = await adminQaErrorResponse(failure, "sessions.ask");

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "请求暂时无法完成，请稍后重试。" });
    expect(JSON.stringify(logger.mock.calls)).not.toContain("question text");
    expect(JSON.stringify(logger.mock.calls)).not.toContain("API key");
    expect(logger).toHaveBeenCalledWith("[admin-qa] operation failed", {
      operation: "sessions.ask",
      errorCode: "42703",
    });
  });

  it("marks transient database connectivity failures as retryable", async () => {
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await adminQaErrorResponse(Object.assign(new Error("connection details"), { code: "08006" }), "sessions.list");

    expect(response.status).toBe(503);
    expect(JSON.stringify(logger.mock.calls)).not.toContain("connection details");
  });

  it("preserves safe authorization and validation responses", async () => {
    const forbidden = await adminQaErrorResponse(new AuthError("FORBIDDEN", "hidden authorization details"), "sessions.get");
    const invalid = await adminQaErrorResponse(new AuthError("INVALID_INPUT", "问题不能为空。"), "sessions.ask");

    expect(forbidden.status).toBe(404);
    await expect(forbidden.json()).resolves.toEqual({ error: "Not found." });
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toEqual({ error: "问题不能为空。" });
  });

  it("returns a safe client error for malformed request JSON", async () => {
    const response = await adminQaErrorResponse(new SyntaxError("body contains private data"), "sessions.ask");

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "请求格式无效。" });
  });
});
