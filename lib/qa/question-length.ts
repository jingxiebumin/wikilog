/** Count user-visible Unicode code points, matching server validation. */
export function countQaQuestionChars(value: string): number {
  return Array.from(value).length;
}

/** Trim by Unicode code points rather than UTF-16 code units. */
export function limitQaQuestionChars(value: string, maximum: number): string {
  return Array.from(value).slice(0, maximum).join("");
}
