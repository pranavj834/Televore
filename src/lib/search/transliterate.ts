// Writes other alphabets in Latin letters by sound, so that "дарк" becomes
// "dark". This is approximate, which is fine for searching. Chinese characters
// (also used in Japanese) don't spell out sounds, so they are left as they are.
//
// Expects normalized text; see normalize.ts.

// "а=a б=b" becomes a Map from "а" to "a", and so on.
const table = (pairs: string) =>
  new Map(
    pairs
      .trim()
      .split(/\s+/)
      .map((pair) => pair.split("=") as [string, string]),
  );

const LETTERS = new Map([
  // Cyrillic
  ...table(`а=a б=b в=v г=g ґ=g д=d е=e є=ye ж=zh з=z и=i і=i ї=yi й=i к=k л=l
    м=m н=n о=o п=p р=r с=s т=t у=u ў=w ф=f х=h ц=ts ч=ch ш=sh щ=sh ъ=a ы=y ь=
    э=e ю=yu я=ya ђ=dj ѓ=g ј=j љ=l њ=n ћ=ch ќ=k џ=j ѕ=dz ә=a ғ=g қ=k ң=n ө=o
    ұ=u ү=u һ=h`),
  // Greek
  ...table(`α=a β=v γ=g δ=d ε=e ζ=z η=i θ=th ι=i κ=k λ=l μ=m ν=n ξ=x ο=o π=p
    ρ=r σ=s τ=t υ=y φ=f χ=h ψ=ps ω=o`),
  // Hebrew
  ...table(`א=a ב=b ג=g ד=d ה=h ו=o ז=z ח=h ט=t י=i כ=k ך=k ל=l מ=m ם=m נ=n ן=n
    ס=s ע=a פ=p ף=f צ=ts ץ=ts ק=k ר=r ש=sh ת=t`),
  // Arabic, Persian, Urdu and Kurdish
  ...table(`ا=a ب=b پ=p ت=t ٹ=t ث=th ج=j چ=ch ح=h خ=kh د=d ڈ=d ذ=z ر=r ڑ=r ڕ=r
    ز=z ژ=zh س=s ش=sh ص=s ض=d ط=t ظ=z ع=a غ=gh ف=f ڤ=v ق=k ك=k گ=g ل=l ڵ=l م=m
    ن=n ں=n و=o ۆ=o ه=h ھ=h ە=a ي=i ێ=e ے=e ئ=i ؤ=o ء=`),
  // Georgian
  ...table(`ა=a ბ=b გ=g დ=d ე=e ვ=v ზ=z თ=t ი=i კ=k ლ=l მ=m ნ=n ო=o პ=p ჟ=zh რ=r
    ს=s ტ=t უ=u ფ=p ქ=k ღ=gh ყ=k შ=sh ჩ=ch ც=ts ძ=dz წ=ts ჭ=ch ხ=kh ჯ=j ჰ=h`),
  // Armenian
  ...table(`ա=a բ=b գ=g դ=d ե=e զ=z է=e ը=e թ=t ժ=zh ի=i լ=l խ=kh ծ=ts կ=k հ=h
    ձ=dz ղ=gh ճ=ch մ=m յ=y ն=n շ=sh ո=o չ=ch պ=p ջ=j ռ=r ս=s վ=v տ=t ր=r ց=ts
    ւ=v փ=p ք=k և=ev օ=o ֆ=f`),
  // Thai. A silent letter is kept, as it shows the original spelling.
  ...table(`ก=k ข=k ค=k ฆ=k ง=ng จ=j ฉ=ch ช=ch ซ=s ฌ=ch ญ=y ฎ=d ฏ=t ฐ=th ฑ=th
    ฒ=th ณ=n ด=d ต=t ถ=th ท=th ธ=th น=n บ=b ป=p ผ=ph ฝ=f พ=ph ฟ=f ภ=ph ม=m ย=y
    ร=r ล=l ว=w ศ=s ษ=s ส=s ห=h ฬ=l อ=o ฮ=h ะ=a ั=a า=a ิ=i ี=i ึ=u ื=u ุ=u ู=u
    เ=e แ=ae โ=o ใ=ai ไ=ai ํ=m ็= ่= ้= ๊= ๋= ์=`),
]);

const GREEK_PAIRS = table("ου=u μπ=b ντ=d γκ=g γγ=ng αι=e ει=i οι=i");

// --- Indian scripts ---------------------------------------------------------

// Unicode arranges these scripts the same way, so one table covers them all.
const INDIC_BLOCKS = [
  0x0900, // Devanagari: Hindi, Marathi, Nepali
  0x0980, // Bengali and Assamese
  0x0a00, // Gurmukhi: Punjabi
  0x0a80, // Gujarati
  0x0b00, // Odia
  0x0b80, // Tamil
  0x0c00, // Telugu
  0x0c80, // Kannada
  0x0d00, // Malayalam
];
const fromOffset = (start: number, sounds: string) =>
  sounds.split(" ").map((sound, i) => [start + i, sound] as const);

const INDIC_CONSONANTS = new Map(
  fromOffset(
    0x15,
    "k kh g gh n ch chh j jh n t th d dh n t th d dh n n p ph b bh m y r r l l l v sh sh s h",
  ),
);
const INDIC_VOWELS = new Map([
  ...fromOffset(0x05, "a a i i u u ri l e e e ai o o o au"),
  ...fromOffset(0x3e, "a i i u u ri ri e e e ai o o o au"),
]);
const INDIC_NASALS = new Map([[0x01, "n"], [0x02, "n"], [0x03, "h"], [0x70, "n"]]);
const VIRAMA = 0x4d; // "no vowel after this consonant"
const NUKTA = 0x3c; // a dot that changes the consonant before it
const WITH_NUKTA: Record<string, string> = { ph: "f", j: "z", d: "r", dh: "r", k: "k" };
// Letters outside the shared arrangement.
const INDIC_EXTRAS = table("ৎ=t ৰ=r ৱ=v ൺ=n ൻ=n ർ=r ൽ=l ൾ=l ൿ=k ੱ=");

function transliterateIndic(word: string): string {
  let result = "";
  let consonant = ""; // waiting to see whether a vowel follows
  const flush = (vowel: string) => {
    result += consonant === "" ? "" : consonant + vowel;
    consonant = "";
  };
  for (const letter of word) {
    const code = letter.codePointAt(0)!;
    const block = INDIC_BLOCKS.find((start) => code >= start && code < start + 0x80);
    const offset = block === undefined ? -1 : code - block;
    const extra = INDIC_EXTRAS.get(letter);

    if (extra !== undefined) {
      flush("a");
      result += extra;
    } else if (INDIC_CONSONANTS.has(offset)) {
      flush("a"); // a consonant with nothing after it is followed by "a"
      consonant = INDIC_CONSONANTS.get(offset)!;
    } else if (offset === NUKTA) {
      consonant = WITH_NUKTA[consonant] ?? consonant;
    } else if (offset === VIRAMA) {
      flush("");
    } else if (INDIC_VOWELS.has(offset)) {
      flush("");
      result += INDIC_VOWELS.get(offset);
    } else {
      flush("a");
      result += INDIC_NASALS.get(offset) ?? letter;
    }
  }
  flush(""); // at the end of a word, the "a" is usually silent
  return result;
}

// --- Korean -----------------------------------------------------------------

// Every Korean syllable's code is calculated from its two or three parts.
const KOREAN_FIRST = "g kk n d tt r m b pp s ss  j jj ch k t p h".split(" ");
const KOREAN_MIDDLE =
  "a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i".split(" ");
const KOREAN_LAST =
  " k k k n n n t l k m l l l p l m p p t t ng t t k t p t".split(" ");

function transliterateKorean(syllable: string): string {
  const index = syllable.codePointAt(0)! - 0xac00;
  return (
    KOREAN_FIRST[Math.floor(index / 588)] +
    KOREAN_MIDDLE[Math.floor((index % 588) / 28)] +
    KOREAN_LAST[index % 28]
  );
}

// --- Japanese ---------------------------------------------------------------

const KATAKANA = table(`ア=a イ=i ウ=u エ=e オ=o カ=ka キ=ki ク=ku ケ=ke コ=ko ガ=ga
  ギ=gi グ=gu ゲ=ge ゴ=go サ=sa シ=shi ス=su セ=se ソ=so ザ=za ジ=ji ズ=zu ゼ=ze ゾ=zo
  タ=ta チ=chi ツ=tsu テ=te ト=to ダ=da ヂ=ji ヅ=zu デ=de ド=do ナ=na ニ=ni ヌ=nu ネ=ne
  ノ=no ハ=ha ヒ=hi フ=fu ヘ=he ホ=ho バ=ba ビ=bi ブ=bu ベ=be ボ=bo パ=pa ピ=pi プ=pu
  ペ=pe ポ=po マ=ma ミ=mi ム=mu メ=me モ=mo ヤ=ya ユ=yu ヨ=yo ラ=ra リ=ri ル=ru レ=re
  ロ=ro ワ=wa ヲ=o ン=n ヴ=vu ッ= ー=`);
const SMALL_KANA = table("ァ=a ィ=i ゥ=u ェ=e ォ=o ャ=ya ュ=yu ョ=yo");

function transliterateKana(text: string): string {
  let result = "";
  for (const letter of text) {
    // Hiragana and katakana are the same sounds, in the same order.
    const kana = /[ぁ-ゖ]/.test(letter)
      ? String.fromCodePoint(letter.codePointAt(0)! + 0x60)
      : letter;
    const small = SMALL_KANA.get(kana);
    // A small letter replaces the vowel before it: "fu" + "a" is "fa".
    if (small === undefined) result += KATAKANA.get(kana) ?? letter;
    else result = result.replace(/[aiueo]$/, "") + small;
  }
  return result;
}

// ----------------------------------------------------------------------------

export function transliterate(text: string): string {
  return text
    .replace(/[\p{Script=Hangul}]/gu, (letter) =>
      letter >= "가" && letter <= "힣" ? transliterateKorean(letter) : letter,
    )
    .replace(/[\p{Script=Hiragana}\p{Script=Katakana}ー]+/gu, transliterateKana)
    .replace(/[\u0900-\u0d7f]+/g, transliterateIndic)
    .replace(/ου|μπ|ντ|γκ|γγ|αι|ει|οι/g, (pair) => GREEK_PAIRS.get(pair)!)
    .replace(/[^\p{Script=Latin}\p{N} ]/gu, (letter) => LETTERS.get(letter) ?? letter);
}

// Reduces Latin text to its main consonant sounds, so that different spellings
// of the same sounds become equal: "dexter" and "dekster" are both "dkstr".
export function soundKey(text: string): string {
  return text
    .replaceAll(" ", "")
    .replace(/^[aeiouy]+/, "A") // a vowel at the start is worth keeping
    .replace(/(ss|t)ion/g, "Sn")
    .replace(/ph/g, "f")
    .replace(/s?ch|sh|zh|j/g, "S")
    .replace(/th/g, "t")
    .replace(/x/g, "ks")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/[cq]/g, "k")
    .replace(/w/g, "v")
    .replace(/z/g, "s")
    .replace(/l/g, "r") // the same sound in Japanese and Korean
    .replace(/[aeiouyh]/g, "")
    .replace(/(.)\1+/g, "$1");
}
