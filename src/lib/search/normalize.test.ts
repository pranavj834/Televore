import assert from "node:assert/strict";
import { test } from "node:test";
import { normalize } from "./normalize";
import { soundKey, transliterate } from "./transliterate";

const assertSame = (...texts: string[]) =>
  assert.equal(new Set(texts.map(normalize)).size, 1, texts.join(" / "));
const assertDifferent = (a: string, b: string) =>
  assert.notEqual(normalize(a), normalize(b), `${a} / ${b}`);

test("differences that don't matter are removed", () => {
  assertSame("Café", "cafe", "CAFÉ", "Cafe\u0301");
  assertSame("The Queen's Gambit", "the queen’s gambit!", "  the  queens gambit ");
  assertSame("Dark", "ＤＡＲＫ");
  assertSame("Straße", "strasse");
  assertSame("Ντέξτερ", "ντεξτερ");
  assertSame("Чёрное", "черное");
  assertSame("کتاب", "كتاب"); // Persian and Arabic keyboards
  assertSame("كِتَاب", "كتاب"); // optional vowels
  assertSame("शेरलॉक\u200d", "शेरलॉक"); // an invisible joiner
  assertSame("99", "९९", "౯౯", "٩٩", "９９");
});

test("vowels and letters that carry meaning are kept", () => {
  assertDifferent("कि", "की"); // Hindi
  assertDifferent("कल", "काल");
  assertDifferent("కల", "కలా"); // Telugu
  assertDifferent("మనం", "మన");
  assertDifferent("ডাক", "ডিক"); // Bengali
  assertDifferent("மலை", "மலே"); // Tamil
  assertDifferent("カ", "ガ"); // Japanese
  assertDifferent("и", "й"); // Russian
  assertDifferent("і", "ї"); // Ukrainian
  for (const word of ["డార్క్", "मिर्ज़ापुर", "ব্রেকিং", "டார்க்", "ดาร์ก", "ガンダム", "한국"]) {
    assert.equal(normalize(word), word.normalize("NFC"), word);
  }
});

test("other alphabets are written in Latin letters by sound", () => {
  for (const [text, expected] of [
    ["Дарк", "dark"],
    ["डार्क", "dark"],
    ["డార్క్", "dark"],
    ["ಡಾರ್ಕ್", "dark"],
    ["ডার্ক", "dark"],
    ["ดาร์ก", "dark"],
    ["Դարք", "dark"],
    ["ფრენდს", "prends"],
    ["मिर्ज़ापुर", "mirzapur"],
    ["पंचायत", "panchayat"],
    ["Ντέξτερ", "dexter"],
    ["שרלוק", "shrlok"],
    ["شرلوك", "shrlok"],
    ["브레이킹", "beureiking"],
    ["フレンズ", "furenzu"],
    ["ファ", "fa"],
    ["進撃の巨人", "進撃no巨人"], // Chinese characters don't spell sounds
  ]) {
    assert.equal(transliterate(normalize(text)), expected, text);
  }
});

test("different spellings of the same sounds are equal", () => {
  for (const [a, b] of [
    ["dexter", "dekster"],
    ["breaking bad", "breiking bed"],
    ["friends", "phrends"],
    ["sherlock", "sharokku"],
  ]) {
    assert.equal(soundKey(a), soundKey(b), `${a} / ${b}`);
  }
});

// "ß" sends it the long way, and always becomes "ss".
test("plain text takes a shorter way to the same result", () => {
  const ascii = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code)).join("");
  for (const text of [ascii, [...ascii].join(" x"), "It's `R&B`, isn't it?", " A--B\tC\n\n9 ", "'", "&", ""]) {
    assert.equal(`${normalize(`${text} q`)} ss`.trim(), normalize(`${text} q ß`), text);
  }
});
