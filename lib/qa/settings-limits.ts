/** Shared form hints and server validation bounds; contains no server configuration or secrets. */
export const QA_SETTINGS_LIMITS = {
  dailySuccessLimit: [1, 100],
  questionMaxChars: [1, 10000],
  requestTimeoutSeconds: [1, 300],
  wikiMaxPages: [1, 20],
  articleFallbackMaxSources: [1, 20],
  wikiPageMaxChars: [1, 20000],
  articleExcerptMaxChars: [1, 10000],
} as const;
