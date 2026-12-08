/**
 * The page's sound, played with Web Audio: the page's own sound files, the
 * clips in a level's bundle, and tracks streamed as they play.
 *
 *   import * as Audio from "arcadekit/Browser/Audio"
 *
 *   const Sounds = Sound.sheet("game/Sounds", {
 *     coin: "/coin.wav",
 *     theme: Audio.stream("/theme.ogg"),
 *   })
 *   Browser.runMain(game, { sounds: [Sounds] })
 *
 * A page makes no sound until its user has pressed a key or a button.
 * `Audio.layerSound` says what is played before then, and what after.
 */
import type { Layer } from "effect";

import type * as Assets from "../Assets.ts";
import type * as Sound from "../Sound.ts";
import { playing } from "../SoundSheet.ts";
import type { Options } from "./Browser.ts";
import * as decode from "./decode.ts";
import * as audio from "./webAudio.ts";

/**
 * The parts of a page's audio that are used. The browser's `AudioContext`
 * satisfies it.
 *
 * @category Models
 */
export interface ContextLike {
  readonly destination: unknown;
  readonly state?: string;
  /** Its own clock, in seconds, which times fades. */
  readonly currentTime: number;
  createBufferSource(): {
    buffer: unknown;
    loop: boolean;
    readonly playbackRate: { value: number };
    /** Called once it has stopped, which frees a voice of a sound with `maxVoices`. */
    onended: ((event: Event) => unknown) | null;
    connect(to: unknown): unknown;
    start(): void;
    stop(when?: number): void;
  };
  createGain(): {
    readonly gain: {
      value: number;
      setValueAtTime(value: number, time: number): unknown;
      linearRampToValueAtTime(value: number, time: number): unknown;
      cancelScheduledValues(time: number): unknown;
    };
    connect(to: unknown): unknown;
  };
  /** Routes a streamed track's player into the audio graph, so it fades like any track. */
  createMediaElementSource?(media: unknown): { connect(to: unknown): unknown };
  /** Stops its clock, and with it every sound, until resumed. */
  suspend?(): Promise<unknown>;
  resume?(): Promise<unknown>;
  close(): Promise<unknown>;
}

/**
 * The parts of a streamed track's player that are used. An `<audio>` element
 * satisfies it.
 *
 * @category Models
 */
export interface MediaLike {
  loop: boolean;
  play(): Promise<unknown>;
  pause(): void;
}

/**
 * Makes a streamed track, a `Sound.Clip` that holds only its file's URL. When
 * a channel plays it, the page fetches and decodes it progressively. A file
 * given by URL, and one made with `Audio.sound`, are fetched whole and kept
 * decoded instead. A long piece of music takes tens of megabytes that way,
 * and a few hundred kilobytes streamed.
 *
 *   // In a sheet, for the page's whole lifetime:
 *   const Tracks = Sound.sheet("game/Tracks", { theme: Audio.stream("/theme.ogg") })
 *
 *   // Or directly, where a level's music is chosen:
 *   const ForestTheme = Audio.stream("/forest.ogg")
 *   const Score = Sound.music("game/Score", function*() {
 *     return (yield* State.Reader(Level)).value === "forest" ? ForestTheme : undefined
 *   })
 *
 * **Details**
 *
 * - It isn't an asset and belongs to no bundle. Nothing is fetched until it
 *   plays, so there is nothing to load or release, and it doesn't go through
 *   `Assets.Loader`. A page given its sheet fetches nothing of it when its
 *   audio starts. A recorder records it by its name.
 * - It is for a channel's track. Played as a cue, it is logged once through
 *   Effect's logger and not played, since a cue must sound immediately.
 * - It starts, fades and stops like any track, and with `once` plays to its
 *   end. A looping stream may have an audible seam where it loops, so load a
 *   short piece that must loop seamlessly with `Audio.sound`, which decodes
 *   it whole.
 *
 * @category Constructors
 */
export const stream = (url: string): Sound.Clip => audio.stream(url);

/**
 * Returns a layer that plays a page's sound with Web Audio: the files of the
 * cue sheets it is given, for the page's whole lifetime, and the clips in a
 * level's bundle. It provides the `Sound.Plays` of each sheet it is given, so
 * a game that plays from another doesn't compile under it.
 *
 *   Audio.layerSound([Sfx, Tracks])
 *
 * **Details**
 *
 * - It opens nothing when it is built. `Sound.plugin` opens it when the app
 *   is made, and `Sound.openPlayer` when it runs, wherever the layer is
 *   provided, and the page is heard until that app, or that player's scope,
 *   is closed. Playing it after that throws, with an error that says so.
 * - The page's audio belongs to the page, not to one app. The apps made, and
 *   the players opened, under one `Effect.provide` of the layer share one
 *   audio context, since a browser lets a page have only a few, and each
 *   file is fetched once. The audio starts when the first of them opens it.
 *   When the last is closed, the audio context is closed, pending file
 *   requests are cancelled, and the page is no longer listened to. So a
 *   player of `Sound.openPlayer` opened for the program's lifetime keeps it
 *   open from one app to the next.
 * - The files of its sheets are fetched through `Assets.Loader` when the
 *   audio starts, and decoded as they arrive.
 * - A page can't play sound before the user interacts with it. The audio
 *   context is created on the first key or pointer press, and a cue requested
 *   in the very next frame plays. A cue requested before that, or before its
 *   file arrived, doesn't play, since a late sound is worse than none. The
 *   first cue requested before the first interaction is logged once through
 *   Effect's logger, so a game that opens with a sound learns why it isn't
 *   heard.
 * - A cue plays only while the audio is running. While the audio is
 *   suspended, or still resuming for a moment after the page becomes visible
 *   again, a cue is dropped, as one before the first interaction is. Started
 *   then, it would be delayed and play all at once with every other delayed
 *   cue.
 * - Music is never late, since it is what should be playing. A track
 *   requested before the first interaction, or before its file arrived,
 *   starts as soon as it can. It loops, or plays once to its end if
 *   requested, and a change of track or volume fades over the requested
 *   duration.
 * - A sound whose file couldn't be fetched or decoded is logged once through
 *   Effect's logger, and plays nothing. So is a clip of a sheet it wasn't
 *   given, which only a clip yielded under another layer, or a cast, can be.
 * - It plays each cue and track at the volume `Sound.Player` gives it, its
 *   bus's volume included, times `volume`, the page's own.
 * - While its display, `Driver.Display`, reports the page as hidden, the
 *   audio is suspended, music included, and it resumes when the page is
 *   visible again. The frame loop is paused then, and a frozen game should be
 *   silent. `Browser.layer` provides the page's display.
 * - Each app and player that opens it plays through a speaker of its own,
 *   which says it is `asleep` while the audio is suspended so: an app whose
 *   display hides then leaves its music to wait. A silence that one of them
 *   tells a channel another told something since is dropped.
 * - A page without Web Audio plays nothing.
 *
 * @category Layers
 */
export const layerSound = <
  const S extends readonly Sound.Sheet[] = readonly [],
>(
  sheets?: S,
  options: Pick<
    Options,
    "audio" | "decode" | "media" | "volume" | "window"
  > = {}
): Layer.Layer<Sound.PlaysOf<S[number]>> =>
  playing(audio.layerSound(sheets ?? [], options));

/**
 * Makes a sound asset, a `Sound.Clip` decoded and ready to play, which a
 * bundle loads with the rest of a level's assets. A cue or a track can play
 * it wherever it takes a sound's name.
 *
 *   const Forest = Assets.bundle("game/Forest", {
 *     chirp: Audio.sound("/chirp.wav"),
 *     theme: Audio.sound("/forest.ogg"),
 *   })
 *
 * **When to use**
 *
 * Use for a cue, or for a track that is short or must loop seamlessly. For a
 * long piece of music, use `Audio.stream`, which isn't decoded whole.
 *
 * **Details**
 *
 * - It is decoded whole into memory as it arrives, so a long track takes
 *   memory in proportion to its length.
 * - Once its bundle is released, the bundle no longer plays it. Whatever is
 *   still sounding plays to its end, or until its channel changes, and is
 *   freed afterwards.
 *
 * @category Constructors
 */
export const sound = (url: string): Assets.Asset<Sound.Clip> =>
  decode.sound(url);
