export type QaConfig = {
  enabled: boolean;
  dataPolicyVerified: boolean;
  apiKey: string;
  modelIds: string[];
  deploymentEnabled: boolean;
  modelAllowlistValid: boolean;
};

export function readQaConfig(env: NodeJS.ProcessEnv = process.env): QaConfig {
  const apiKey = env.DEEPSEEK_API_KEY?.trim() ?? "";
  const dataPolicyVerified = env.DEEPSEEK_DATA_POLICY_VERIFIED === "true";
  const configuredModelIds = (env.DEEPSEEK_TEXT_MODELS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const modelAllowlistValid = configuredModelIds.length > 0 && configuredModelIds.every((id) => /^[a-zA-Z0-9._-]{1,64}$/.test(id));
  const modelIds = modelAllowlistValid ? [...new Set(configuredModelIds)] : [];
  const deploymentEnabled = env.ADMIN_QA_ENABLED === "true";
  const enabled = deploymentEnabled && dataPolicyVerified && Boolean(apiKey) && modelAllowlistValid;
  return { enabled, deploymentEnabled, dataPolicyVerified, apiKey, modelIds, modelAllowlistValid };
}
