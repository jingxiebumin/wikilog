import { afterEach, describe, expect, it, vi } from "vitest";
import { readQaConfig } from "./config";

afterEach(() => vi.unstubAllEnvs());

describe("Q&A runtime configuration", () => {
  it("keeps Q&A disabled by default", () => {
    vi.stubEnv("ADMIN_QA_ENABLED", "");
    vi.stubEnv("DEEPSEEK_DATA_POLICY_VERIFIED", "");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "");

    expect(readQaConfig()).toMatchObject({ enabled: false, dataPolicyVerified: false, modelIds: [] });
  });

  it("requires an explicit data-policy verification flag and server credentials", () => {
    vi.stubEnv("ADMIN_QA_ENABLED", "true");
    vi.stubEnv("DEEPSEEK_DATA_POLICY_VERIFIED", "false");
    vi.stubEnv("DEEPSEEK_API_KEY", "secret");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat");
    expect(readQaConfig().enabled).toBe(false);

    vi.stubEnv("DEEPSEEK_DATA_POLICY_VERIFIED", "true");
    expect(readQaConfig()).toMatchObject({ enabled: true, modelIds: ["deepseek-chat"] });
  });

  it("rejects a partially invalid allowlist instead of exposing arbitrary deployment values", () => {
    expect(readQaConfig({ NODE_ENV: "test", ADMIN_QA_ENABLED: "true", DEEPSEEK_API_KEY: "secret", DEEPSEEK_DATA_POLICY_VERIFIED: "true", DEEPSEEK_TEXT_MODELS: "deepseek-chat,https://secret.example/key" })).toMatchObject({ enabled: false, modelAllowlistValid: false, modelIds: [] });
    expect(readQaConfig({ NODE_ENV: "test", DEEPSEEK_TEXT_MODELS: " deepseek-chat,deepseek-chat,deepseek-reasoner " })).toMatchObject({ modelAllowlistValid: true, modelIds: ["deepseek-chat", "deepseek-reasoner"] });
  });
});
