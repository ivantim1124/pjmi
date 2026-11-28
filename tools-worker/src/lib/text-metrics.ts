export type TextMetrics = {
  totalChars: number;
  charsNoSpaces: number;
  hanChars: number;
  englishWords: number;
  digits: number;
  punctuation: number;
  lines: number;
  paragraphs: number;
  utf8Bytes: number;
  readingSeconds: number;
};

const HAN_RE = /\p{Script=Han}/gu;
const EN_WORD_RE = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
const DIGIT_RE = /[0-9０-９]/g;
const PUNCT_RE = /\p{P}/gu;
const WHITESPACE_RE = /\s/g;

export function analyzeText(input: string): TextMetrics {
  const totalChars = Array.from(input).length;
  const charsNoSpaces = Array.from(input.replace(WHITESPACE_RE, '')).length;
  const hanChars = input.match(HAN_RE)?.length ?? 0;
  const englishWords = input.match(EN_WORD_RE)?.length ?? 0;
  const digits = input.match(DIGIT_RE)?.length ?? 0;
  const punctuation = input.match(PUNCT_RE)?.length ?? 0;
  const lines = input.length === 0 ? 0 : input.split(/\r?\n/).length;
  const paragraphs = input
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0).length;
  const utf8Bytes = new TextEncoder().encode(input).length;
  const readingMinutes = hanChars / 400 + englishWords / 200;
  const readingSeconds = input.trim().length === 0 ? 0 : Math.max(1, Math.ceil(readingMinutes * 60));

  return {
    totalChars,
    charsNoSpaces,
    hanChars,
    englishWords,
    digits,
    punctuation,
    lines,
    paragraphs,
    utf8Bytes,
    readingSeconds,
  };
}

export function normalizeSpaces(input: string): string {
  return input
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\u3000]+/g, ' ').trim())
    .join('\n')
    .trim();
}

export function stripBlankLines(input: string): string {
  return input
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .join('\n');
}

export function fullWidthToHalfWidth(input: string): string {
  return input
    .replace(/\u3000/g, ' ')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}
