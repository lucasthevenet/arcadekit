import type { Layer } from "effect";

import type { Clip, Plays, Sheet, Speaker } from "./Sound.ts";

/**
 * How often a sound of a cue sheet starts, and how each start varies, as its
 * entry in the sheet says, with what the entry leaves out at its default.
 *
 * @internal
 */
export interface Pace {
  readonly minGap: number;
  readonly maxVoices: number;
  readonly rateJitter: number;
  readonly volumeJitter: number;
}

/**
 * What a clip of a cue sheet holds: the sheet it is in, and the file a page
 * fetches for it, or what another clip it names plays.
 *
 * @internal
 */
export class Entry {
  constructor(
    readonly sheet: string,
    /** The file's URL, for a sound the sheet gave as one. */
    readonly url: string | undefined,
    /** What is played, for a sound the sheet gave as a clip, such as a stream. */
    readonly data: unknown,
    /** How it is paced, for a sound whose entry says so. */
    readonly pace: Pace | undefined
  ) {}
}

/**
 * The sounds of each sheet, which only `Sound.Clips` gives a game, and
 * which a page reads to fetch their files.
 *
 * @internal
 */
export const soundsOf = new WeakMap<Sheet, Readonly<Record<string, Clip>>>();

/**
 * Of a speaker that passes what it is told on to one that others pass on to
 * too, that one: each speaker that `Audio.layerSound` opens passes on to the
 * page's. Their channels are the same.
 *
 * @internal
 */
export const passesTo = new WeakMap<Speaker, Speaker>();

/**
 * Says of a layer that what it provides plays the sheets of `P`. `Plays`
 * stands for nothing at run time, so nothing else is provided.
 *
 * @internal
 */
export const playing = <P extends Plays<string>>(
  layer: Layer.Layer<never>
): Layer.Layer<P> => layer as Layer.Layer<P>;
