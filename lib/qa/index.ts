import "server-only";
import { hasDatabase } from "@/lib/db";
import { readQaConfig } from "./config";
import { deepSeekProvider } from "./deepseek";
import { qaRepository } from "./repository";
import { createQaService } from "./service";
import { computeQaRuntimeStatus, getAdminQaSettingsView, getQaSettings, QA_SETTINGS_DEFAULTS } from "./settings";

const service = createQaService({
  repository: qaRepository,
  provider: deepSeekProvider,
  runtime: async () => {
    const env = readQaConfig();
    try {
      const settings = await getQaSettings();
      const runtime = computeQaRuntimeStatus(settings, env, hasDatabase);
      return { settings, available: runtime.available, modelIds: env.modelIds };
    } catch {
      return { settings: { ...QA_SETTINGS_DEFAULTS }, available: false, modelIds: env.modelIds };
    }
  },
});

export const listAdminQaSessions = service.listSessions;
export const getAdminQaSession = service.getSession;
export const deleteAdminQaSession = service.deleteSession;
export const askAdminQaQuestion = service.ask;
export const askAdminQaQuestionStream = service.askStream;
export const updateAdminQaThinkingMode = service.updateThinkingMode;

export async function getAdminQaSettings() {
  const view = await getAdminQaSettingsView();
  return {
    ...view,
    enabled: view.available,
    models: view.models,
    canSelectModel: view.models.length > 1,
  };
}
