export type QaConfig = {
  enabled: boolean;
  dataPolicyVerified: boolean;
  apiBase: string;
  apiKey: string;
  modelIds: string[];
  deploymentEnabled: boolean;
  modelAllowlistValid: boolean;
};

export function readQaConfig(env: Partial<NodeJS.ProcessEnv> = process.env): QaConfig {
  const apiBase = env.QA_API_BASE?.trim() || "https://api.deepseek.com";
  const apiKey = (env.QA_API_KEY ?? env.DEEPSEEK_API_KEY ?? "").trim();
  const dataPolicyVerified = (env.QA_DATA_POLICY_VERIFIED ?? env.DEEPSEEK_DATA_POLICY_VERIFIED) === "true";
  const configuredModelIds = (env.QA_TEXT_MODELS ?? env.DEEPSEEK_TEXT_MODELS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const modelAllowlistValid = configuredModelIds.length > 0 && configuredModelIds.every(
    (id) => id.length <= 64 && /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(id),
  );
  const modelIds = modelAllowlistValid ? [...new Set(configuredModelIds)] : [];
  const deploymentEnabled = env.ADMIN_QA_ENABLED === "true";
  const enabled = deploymentEnabled && dataPolicyVerified && Boolean(apiKey) && modelAllowlistValid;
  return { enabled, deploymentEnabled, dataPolicyVerified, apiBase, apiKey, modelIds, modelAllowlistValid };
}
