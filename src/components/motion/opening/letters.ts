// The wordmark while the opening is prepared. Its letters stand for how far that is: each
// one lights up when another part is really ready. They don't move otherwise: the browser
// can't draw anything while it does the long parts of the work, and something that moves
// all the time would be seen to stop. (The first letter is lit from the start, by motion.css.)

const LIGHT_MS = 260;
const APART = 75; // ms at least between two letters, when several parts are ready at once
const REST = 120; // ms for all of it to be seen, before the room comes

export type Letters = {
  show: (part: number) => void; // from 0 to 1
  all: () => Promise<void>; // everything is ready: lights the rest
  reset: () => void; // for the next time
};

export function lightLetters(word: HTMLElement): Letters {
  const letters = [...word.querySelectorAll("svg")];
  let wanted = 1;
  let lit = 1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let whenLit = () => {};

  function next() {
    timer = undefined;
    if (lit >= wanted) return lit === letters.length ? whenLit() : undefined;
    const letter = letters[lit++];
    const { opacity } = getComputedStyle(letter); // it can be glowing already
    letter.classList.add("lit");
    letter.animate([{ opacity }, { opacity: 1 }], { duration: LIGHT_MS, easing: "ease-out" });
    timer = setTimeout(next, APART);
  }
  function show(part: number) {
    // The dot is for when all of it is ready.
    wanted = Math.max(wanted, Math.min(letters.length - 1, 1 + Math.floor(part * (letters.length - 2))));
    if (timer === undefined) next();
  }
  return {
    show,
    async all() {
      const done = new Promise<void>((resolve) => (whenLit = resolve));
      wanted = letters.length;
      if (timer === undefined) next();
      await done;
      await new Promise((resolve) => setTimeout(resolve, REST));
    },
    reset() {
      clearTimeout(timer);
      whenLit();
      letters.forEach((letter) => letter.classList.remove("lit"));
    },
  };
}
