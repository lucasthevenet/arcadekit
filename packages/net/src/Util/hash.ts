/**
 * The hash of what peers compare as numbers: what a game simulates, and the
 * seed a lobby mixes from its players' parts. It is built one 32-bit word at
 * a time, with only 32-bit integer arithmetic, so it is the same number on
 * every machine and in every JavaScript engine: MurmurHash3's steps, as
 * `World.hash` takes them.
 */

/** Folds one 32-bit word into a hash state. */
export const add = (state: number, word: number): number => {
  let k = Math.imul(word, 0xcc9e2d51);
  k = (k << 15) | (k >>> 17);
  k = Math.imul(k, 0x1b873593);
  const h = state ^ k;
  return (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
};

/** Scrambles a state so every bit of it depends on every bit of the input. */
export const finish = (state: number): number => {
  let h = state;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};

/** Folds a text into a hash state: its length, then each of its code units. */
export const addString = (state: number, text: string): number => {
  let h = add(state, text.length);
  for (let i = 0; i < text.length; i++) {
    h = add(h, text.charCodeAt(i));
  }
  return h;
};
