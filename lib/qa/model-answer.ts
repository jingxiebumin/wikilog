export type ModelAnswer = {
  session_title?: unknown;
  answer: string;
  refused: boolean;
  evidence_supported: boolean;
  citations: Array<{ sourceId: string; quote: string }>;
};

export class QaStreamError extends Error {
  constructor(public readonly code: string) {
    super("问答流式响应无效。");
    this.name = "QaStreamError";
  }
}

/** Validate the complete response only after the provider stream has ended. */
export function parseQaModelAnswer(content: string): ModelAnswer {
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { throw new QaStreamError("invalid-model-json"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new QaStreamError("invalid-model-json");
  const value = parsed as Partial<ModelAnswer>;
  if (typeof value.answer !== "string" || !value.answer.trim()
    || typeof value.refused !== "boolean" || typeof value.evidence_supported !== "boolean"
    || !Array.isArray(value.citations)
    || !value.citations.every((citation) => citation && typeof citation === "object"
      && typeof citation.sourceId === "string" && typeof citation.quote === "string")) {
    throw new QaStreamError("invalid-model-answer");
  }
  return value as ModelAnswer;
}

/** Projects only a top-level answer string. JSON syntax, citations and reasoning stay server-side. */
export class AnswerDeltaProjector {
  private depth = 0;
  private inString = false;
  private escaped = false;
  private token = "";
  private key: string | undefined;
  private expectingKey = false;
  private readingKey = false;
  private readingAnswer = false;
  private answerStarted = false;
  private unicode = "";
  private unicodeRemaining = 0;
  private highSurrogate = "";

  push(chunk: string): string {
    let output = "";
    const append = (text: string) => {
      // Work in UTF-16 code units so a complete code point in one network chunk
      // is emitted immediately, while a lone high surrogate can wait for the next chunk.
      for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);
        const unit = text[index];
        if (this.highSurrogate) {
          if (code >= 0xdc00 && code <= 0xdfff) {
            output += this.highSurrogate + unit;
            this.highSurrogate = "";
            continue;
          }
          output += this.highSurrogate;
          this.highSurrogate = "";
        }
        if (code >= 0xd800 && code <= 0xdbff) this.highSurrogate = unit;
        else output += unit;
      }
    };
    for (const char of chunk) {
      if (this.inString) {
        if (this.unicodeRemaining) {
          this.unicode += char;
          this.unicodeRemaining -= 1;
          if (!this.unicodeRemaining && this.readingAnswer && /^[0-9a-f]{4}$/iu.test(this.unicode)) append(String.fromCharCode(parseInt(this.unicode, 16)));
          continue;
        }
        if (this.escaped) {
          this.escaped = false;
          if (this.readingKey) this.token += `\\${char}`;
          if (this.readingAnswer) {
            if (char === "u") { this.unicode = ""; this.unicodeRemaining = 4; }
            else {
              const escapes: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
              if (escapes[char] !== undefined) append(escapes[char]);
            }
          }
          continue;
        }
        if (char === "\\") { this.escaped = true; continue; }
        if (char === '"') {
          this.inString = false;
          if (this.readingKey) {
            try { this.key = JSON.parse(`"${this.token}"`) as string; } catch { this.key = undefined; }
            this.readingKey = false;
          }
          this.readingAnswer = false;
        } else {
          if (this.readingKey) this.token += char;
          if (this.readingAnswer) append(char);
        }
        continue;
      }
      if (char === '"') {
        this.inString = true;
        this.readingKey = this.depth === 1 && this.expectingKey;
        this.readingAnswer = this.depth === 1 && !this.expectingKey && this.key === "answer" && !this.answerStarted;
        if (this.readingAnswer) this.answerStarted = true;
        this.token = "";
      } else if (char === "{" || char === "[") {
        this.depth += 1;
        if (this.depth === 1) this.expectingKey = true;
      } else if (char === "}" || char === "]") this.depth -= 1;
      else if (char === ":" && this.depth === 1) this.expectingKey = false;
      else if (char === "," && this.depth === 1) { this.expectingKey = true; this.key = undefined; }
    }
    return output;
  }
}
