// Puts text in a standard form, so that differences that don't change the
// meaning (capitals, punctuation, optional accents) don't prevent a match.

const LATIN_LETTERS: Record<string, string> = {
  ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i",
};

// Arabic, Persian and Urdu keyboards have different codes for the same letters.
const ARABIC_LETTERS: Record<string, string> = {
  أ: "ا", إ: "ا", آ: "ا", ٱ: "ا", ى: "ي", ی: "ي", ک: "ك", ہ: "ه", ة: "ه",
};

// The first digit of each script whose digits we turn into 0-9.
const ZEROS = [
  0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66,
  0x0ce6, 0x0d66, 0x0e50,
];

function toAsciiDigit(digit: string): string {
  const code = digit.codePointAt(0)!;
  const zero = ZEROS.find((start) => code >= start && code < start + 10);
  return zero === undefined ? digit : String(code - zero);
}

export function normalize(text: string): string {
  // Most text, such as long reviews, has none of what the rest is for. Many times faster.
  if (/^[\x00-\x7f]*$/.test(text)) {
    return text.toLowerCase().replace(/['`]/g, "").replaceAll("&", " and ").replace(/[^a-z0-9]+/g, " ").trim();
  }
  return (
    text
      .toLowerCase()
      // Splits "é" into "e" and its accent, and simplifies full-width letters.
      .normalize("NFKD")
      // Accents are optional when typing Latin and Greek. In most other scripts
      // these marks are vowels (Hindi "की"), or change the letter (Japanese
      // "ガ", Russian "й"), so they must stay.
      .replace(/([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, "$1")
      .normalize("NFC")
      // Optional marks: stress in Russian, and vowels in Arabic and Hebrew.
      .replace(/[\u0300\u0301\u0591-\u05c7\u0640\u064b-\u065f\u0670]/g, "")
      // Invisible characters, such as the joiners used in Persian and Telugu.
      .replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
      .replace(/[ßæœøłđðþı]/g, (letter) => LATIN_LETTERS[letter])
      .replace(/[أإآٱىیکہة]/g, (letter) => ARABIC_LETTERS[letter])
      .replaceAll("ё", "е")
      .replaceAll("ς", "σ")
      .replace(/\p{Nd}/gu, toAsciiDigit)
      .replace(/['’‘ʼ`]/g, "")
      .replaceAll("&", " and ")
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
      .trim()
  );
}

export const hasForeignLetters = (text: string) =>
  /\p{L}/u.test(text.replace(/\p{Script=Latin}/gu, ""));
