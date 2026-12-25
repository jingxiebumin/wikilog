import { afterEach, describe, expect, it, vi } from "vitest";
import { readQaConfig } from "./config";

afterEach(() => vi.unstubAllEnvs());

describe("Q&A runtime configuration", () => {
  it("prefers QA provider variables over the legacy DeepSeek variables", () => {
    const legacy = {
      ADMIN_QA_ENABLED: "true",
      DEEPSEEK_API_KEY: "legacy-key",
      DEEPSEEK_TEXT_MODELS: "deepseek-chat",
      DEEPSEEK_DATA_POLICY_VERIFIED: "true",
    };
    expect(readQaConfig({ ...legacy, QA_API_BASE: "https://api.dl.new/v1", QA_API_KEY: " qa-key ", QA_TEXT_MODELS: "qa-model", QA_DATA_POLICY_VERIFIED: "false" })).toMatchObject({
      apiBase: "https://api.dl.new/v1", apiKey: "qa-key", modelIds: ["qa-model"], dataPolicyVerified: false, enabled: false,
    });
    expect(readQaConfig({ ...legacy, DEEPSEEK_DATA_POLICY_VERIFIED: "false", QA_DATA_POLICY_VERIFIED: "true" }).enabled).toBe(true);
    expect(readQaConfig(legacy)).toEqual({
      apiBase: "https://api.deepseek.com", apiKey: "legacy-key", modelIds: ["deepseek-chat"], dataPolicyVerified: true,
      deploymentEnabled: true, modelAllowlistValid: true, enabled: true,
    });
  });

  it("keeps Q&A disabled by default", () => {
    vi.stubEnv("ADMIN_QA_ENABLED", "");
    vi.stubEnv("DEEPSEEK_DATA_POLICY_VERIFIED", "");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "");

    expect(readQaConfig()).toMatchObject({ enabled: false, dataPolicyVerified: false, modelIds: [] });
    expect(readQaConfig({})).toMatchObject({ apiBase: "https://api.deepseek.com", apiKey: "", enabled: false, dataPolicyVerified: false, modelIds: [] });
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

  it("accepts the dl.new model ID with a provider prefix", () => {
    const model = "deepseek/deepseek-v4.1-flash-1214";
    expect(readQaConfig({ QA_TEXT_MODELS: model })).toMatchObject({ modelAllowlistValid: true, modelIds: [model] });
  });

  it.each(["https://example.com/model", "provider:model", "provider/my model", "/model", "provider/", "provider//model", "m".repeat(65)])(
    "rejects the entire QA model allowlist when it contains %s",
    (invalid) => {
      expect(readQaConfig({ QA_TEXT_MODELS: "deepseek-chat," + invalid })).toMatchObject({ modelAllowlistValid: false, modelIds: [] });
    },
  );
});
