/**
 * Sound plays cues in response to events, and keeps music playing to match
 * the game's state.
 *
 *   // The simulation reports what happened. It knows nothing about sound.
 *   const Collided = Event.define("physics/Collided", Schema.Struct({ speed: Schema.Finite }))
 *
 *   // The sounds, by name: a cue that isn't in the sheet doesn't compile.
 *   const Sfx = Sound.sheet("game/Sfx", { coin: "/coin.wav", thud: "/thud.wav" })
 *
 *   // What it sounds like: a frame-stage system, which plays from the sheet.
 *   const Cues = Sound.cues("game/Cues", Sfx, ({ coin, thud }) => [
 *     Sound.on(Scored, coin),
 *     Sound.on(Collided, ({ speed }) => ({ cue: thud, volume: Math.min(1, speed / 10) })),
 *   ])
 *
 *   const Game = Plugin.make("game/Game", {
 *     plugins: [Sound.plugin],
 *     systems: [Physics, Cues],
 *   })
 *
 *   // Where it plays: in a page, which fetches the sheet's files. A page
 *   // that isn't given a sheet the game plays from doesn't compile.
 *   Browser.runMain(Driver.run(App.define({ plugins: [Game] }), { hz: 60 }), {
 *     sounds: [Sfx],
 *   })
 *
 * Music isn't an event. It is what should be heard for as long as the game
 * stays as it is. A frame-stage system returns it each frame, and the player
 * starts, fades and stops tracks to match:
 *
 *   const Score = Sound.music("game/Score", function*() {
 *     const level = yield* State.Reader(Level)
 *     const { forest, menu } = yield* Sound.Clips(Tracks)
 *     return level.value === "menu" ? menu : { track: forest, volume: 0.6 }
 *   })
 *
 * Every sound plays on a bus, `Sound.EffectsBus` for a cue and
 * `Sound.MusicBus` for a track unless it names another, and a frame-stage
 * system sets a bus's volume while the game runs, as a settings menu does:
 *
 *   (yield* Sound.Player).volume(Sound.MusicBus, 0.5)
 *
 * A level's own sounds are assets of its bundle, made with `Audio.sound(url)`
 * in a page. They load and are released with the rest of the bundle:
 *
 *   const ForestCues = Sound.cues("forest/Cues", Forest, ({ creak, chirp }) => [
 *     Sound.on(Stepped, creak),
 *     Sound.on(Chirped, chirp),
 *   ])
 *
 * A title screen, with no app made yet, plays through a player of its own,
 * which plays at once and holds a page's audio open from one run to the next:
 *
 *   const sound = yield* Sound.openPlayer
 *   sound.music("menu", theme)
 *   button.onclick = () => sound.play(click)
 *
 * Sound follows real time, so it isn't part of the simulation. A tick emits
 * events, and a frame-stage system plays what they sound like. It reads every
 * event once, however many ticks ran since the last frame. A system of the
 * tick or the input stage, and an action handler, cannot require
 * `Sound.Player`, so the simulation never plays sound. A replay and a server
 * run no frame stage. They play nothing, and the game they run is the same.
 */
import { Context, Effect, Layer } from "effect";
import type { Scope } from "effect";

import * as Assets from "./Assets.ts";
import { Display } from "./DriverDisplay.ts";
import type { Rng } from "./Ecs/random.ts";
import type * as Event from "./Event.ts";
import * as Plugin from "./Plugin.ts";
import { Events, Frame, Random } from "./Services.ts";
import type * as Signal from "./Signal.ts";
import { Entry, handOut, playing, soundsOf } from "./SoundSheet.ts";
import type { Pace } from "./SoundSheet.ts";
import * as System from "./System.ts";
import { make as makeSystem } from "./SystemBuild.ts";
import { lookup } from "./Util/lookup.ts";
import type { Given } from "./Util/lookup.ts";

// --- what is played --------------------------------------------------------------------

/**
 * A sound that can be played: a sound of a cue sheet, a level's sound held by
 * its bundle, or a stream. Every cue and every track is a clip.
 *
 * **Details**
 *
 * Whatever makes a clip makes it for the output that will play it: a sheet
 * names a file that a page fetches, and the `Audio.sound(url)` asset is
 * decoded for a page. `name` is what a log or a recorder calls it. `data` is
 * what the output plays, and only the output reads it.
 *
 * @category Models
 */
export class Clip {
  constructor(
    readonly name: string,
    readonly data: unknown
  ) {}
}

/**
 * Makes a clip by hand, for an output of your own or for a test, where nothing
 * needs to play.
 *
 *   const Forest = Assets.bundle("game/Forest", {
 *     chirp: Assets.make("/chirp.wav", () => Effect.succeed(Sound.clip("chirp"))),
 *   })
 *
 * @category Constructors
 */
export const clip = (name: string, data?: unknown): Clip =>
  new Clip(name, data);

/**
 * What can be played: a clip, of a sheet, of a bundle, or made by hand.
 *
 * @category Models
 */
export type Playable = Clip;

/**
 * In a system's requirements, says that the system plays a sound of the cue
 * sheet named `N`, because it asks for the sheet's clips. What a game's sound goes to
 * provides it for each sheet it has: a page for each sheet of its `sounds`,
 * and `Sound.layer(speaker)`, `Sound.layerNowhere` and `Test.make` for every
 * sheet. So a game that plays from a sheet its page wasn't given doesn't
 * compile. It stands for nothing at run time.
 *
 * @category Type-level
 */
export interface Plays<out N extends string> {
  readonly "~arcadekit/Sound/Plays": N;
}

// Keeps the names of a sheet's sounds in its type, which nothing else of it says.
declare const SoundsBrand: unique symbol;

/**
 * A cue sheet: a game's sounds for its whole lifetime, each a clip under its
 * name, made by `Sound.sheet`. A frame-stage system asks for its sounds with
 * `yield* Sound.Clips(sheet)`.
 *
 * @category Models
 */
export class Sheet<N extends string = string, K extends string = string> {
  /** @internal Holds no value. It carries the names of the sheet's sounds. */
  declare readonly [SoundsBrand]: K;

  constructor(
    /** What a log and a type error call it. */
    readonly name: N,
    sounds: { readonly [P in K]: Clip }
  ) {
    soundsOf.set(this, sounds);
  }
}

const clipsOf = <K extends string>(
  _given: Given,
  sheet: Sheet<string, K>
): { readonly [P in K]: Clip } =>
  soundsOf.get(sheet) as { readonly [P in K]: Clip };

/**
 * Asks for a cue sheet's sounds, each a clip under its name. The system's
 * type then says, with `Sound.Plays`, that it plays from the sheet, so a game
 * whose page wasn't given the sheet doesn't compile.
 *
 *   const Click = System.frame("game/Click", function*() {
 *     const { click } = yield* Sound.Clips(Sfx)
 *     const player = yield* Sound.Player
 *     player.play(click, { volume: 0.5 })
 *   })
 *
 * A system of the tick that asks for them doesn't compile, since sound is
 * the frame's.
 *
 * @category Capabilities
 */
export const Clips = <N extends string, K extends string>(
  sheet: Sheet<N, K>
): Effect.Effect<{ readonly [P in K]: Clip }, never, Plays<N>> =>
  lookup(clipsOf, sheet);

/**
 * The `Sound.Plays` of each sheet of a union, and `never` for none: what a
 * page given those sheets provides. A sheet whose type has lost its name, as
 * one of a `readonly Sound.Sheet[]` has, could be any, so it gives nothing.
 *
 * @category Type-level
 */
export type PlaysOf<S> =
  S extends Sheet<infer N, string>
    ? string extends N
      ? never
      : Plays<N>
    : never;

/**
 * Makes a cue sheet: a clip for each sound a game plays by name, from the URL
 * of its file, or from a clip such as `Audio.stream(url)`. A system asks for
 * its sounds with `Sound.Clips`, so a name that isn't in it doesn't compile,
 * and a page given the sheet fetches its files.
 *
 *   const Sfx = Sound.sheet("game/Sfx", { coin: "/coin.wav", thud: "/thud.wav" })
 *
 *   Sound.cues("game/Cues", Sfx, ({ coin }) => [Sound.on(Scored, coin)])
 *   Sound.cues("game/Cues", Sfx, ({ coni }) => [Sound.on(Scored, coni)])  // doesn't compile
 *   Browser.runMain(game, { sounds: [Sfx] })
 *   Browser.runMain(game, {})                                             // doesn't compile
 *
 * **When to use**
 *
 * Use for the sounds a game has from start to end: its cues, its menu's
 * music. A level's own sounds, loaded and released with it, are assets of its
 * bundle, made with `Audio.sound(url)`.
 *
 * **Details**
 *
 * - Each clip's name is its key, as a recorder records it: `coin` plays as
 *   `"coin"`.
 * - Its sounds are reached only through `Sound.Clips`, so a system that plays one
 *   has the sheet's `Sound.Plays` in its type, and so has the game. What
 *   runs the game provides it: a page whose `sounds`, in `Browser.runMain`
 *   or `Audio.layerSound`, lists the sheet, and which fetches its files when
 *   its audio starts, or `Sound.layer(speaker)`, which has every sheet, as a
 *   recorder records any.
 * - A system of the tick that asks for its clips doesn't compile, since
 *   sound is the frame's.
 * - A sound given as a `Sound.SheetEntry` is paced, as a horde's hits need:
 *   `{ file: "/hit.wav", minGap: 0.05, maxVoices: 4, rateJitter: 0.08 }`.
 *   It throws for a pace out of range.
 *
 * @category Constructors
 */
export const sheet = <
  const N extends string,
  const F extends Readonly<Record<string, string | Clip | SheetEntry>>,
>(
  name: N,
  files: F
): Sheet<N, Extract<keyof F, string>> =>
  new Sheet(
    name,
    Object.fromEntries(
      Object.entries(files).map(([key, given]) => [
        key,
        new Clip(key, entryOf(name, key, given)),
      ])
    ) as { readonly [P in Extract<keyof F, string>]: Clip }
  );

/**
 * A sound of a cue sheet with how it is paced: how often it starts, and how
 * each start varies. A horde's hits, hundreds a second, are heard as hits and
 * not as one roar:
 *
 *   const Sfx = Sound.sheet("game/Sfx", {
 *     coin: "/coin.wav",
 *     hit: { file: "/hit.wav", minGap: 0.05, maxVoices: 4, rateJitter: 0.08 },
 *   })
 *
 * **Details**
 *
 * - A play that `minGap` or `maxVoices` refuses is dropped, as a play is
 *   before the page is touched. A sound cut short to make room would be heard
 *   as a click.
 * - The time between two starts is the sum of the frames' `delta`.
 * - The jitter is drawn from the frame's `Random`, the app's own generator,
 *   so it changes nothing in the game, and a test with the same seed hears
 *   the same.
 * - It paces a cue. A channel's track is not paced.
 *
 * @category Models
 */
export interface SheetEntry {
  /** The URL of its file, or a clip, as a sheet takes a sound. */
  readonly file: string | Clip;
  /** The least seconds from one start of it to the next. Defaults to 0. */
  readonly minGap?: number;
  /** How many of it sound at once, at most, a whole number from 1. Defaults to no limit. */
  readonly maxVoices?: number;
  /**
   * How far each start's rate, and so its pitch, strays from the one asked
   * for, as a fraction of it, below 1: at 0.1, each start's rate is drawn
   * evenly from 0.9 to 1.1 times it. Defaults to 0.
   */
  readonly rateJitter?: number;
  /**
   * How far each start's volume strays from the one asked for, as a fraction
   * of it, up to 1: at 0.2, each start's volume is drawn evenly from 0.8 to
   * 1.2 times it. Defaults to 0.
   */
  readonly volumeJitter?: number;
}

const entryOf = (
  sheet: string,
  key: string,
  given: string | Clip | SheetEntry
): Entry => {
  if (typeof given === "string") {
    return new Entry(sheet, given, undefined, undefined);
  }
  if (given instanceof Clip) {
    return new Entry(sheet, undefined, given.data, undefined);
  }
  const pace = {
    minGap: given.minGap ?? 0,
    maxVoices: given.maxVoices ?? Infinity,
    rateJitter: given.rateJitter ?? 0,
    volumeJitter: given.volumeJitter ?? 0,
  };
  if (
    !(
      pace.minGap >= 0 &&
      pace.maxVoices >= 1 &&
      (Number.isInteger(pace.maxVoices) || pace.maxVoices === Infinity) &&
      pace.rateJitter >= 0 &&
      pace.rateJitter < 1 &&
      pace.volumeJitter >= 0 &&
      pace.volumeJitter <= 1
    )
  ) {
    throw new Error(
      `The sound "${key}" of the sheet "${sheet}" is paced out of range. minGap is seconds from 0, maxVoices a whole number from 1, rateJitter from 0 up to, but not including, 1, and volumeJitter from 0 to 1.`
    );
  }
  const { file } = given;
  return typeof file === "string"
    ? new Entry(sheet, file, undefined, pace)
    : new Entry(sheet, undefined, file.data, pace);
};

const nameOf = (sound: Playable): string => sound.name;

/** A clip of a sheet, which a recorder records by its name alone, as a named sound. */
const isNamed = (sound: Playable): boolean => sound.data instanceof Entry;

// --- where sound goes ------------------------------------------------------------

/**
 * An opened output that plays sound, such as a page's Web Audio or a test's
 * recorder. `Sound.Player` tells it what to play once a frame's systems have
 * run.
 *
 * @category Models
 */
export interface Speaker {
  /**
   * Starts a cue now, at `volume`, where 1 is the cue as recorded, and at
   * `rate` times its normal speed, which also sets its pitch. The player
   * gives both, as `Sound.Player`'s `play` takes them by name. It calls
   * `ended` once the cue has stopped, or at once for a cue it doesn't
   * start, so that a sound with `maxVoices` starts again.
   */
  readonly play: (
    cue: Playable,
    options: { readonly volume: number; readonly rate: number },
    ended: () => void
  ) => void;
  /**
   * Sets what a channel plays from now on: `track` at `volume`, faded in over
   * `fade` seconds while what the channel was playing fades out over the same
   * time. The track loops, or with `once` plays to its end and stops. No track
   * means silence. The player calls it only when one of these changes, with
   * each option given.
   */
  readonly music: (
    channel: string,
    track: Playable | undefined,
    options: {
      readonly volume: number;
      readonly fade: number;
      readonly once: boolean;
    }
  ) => void;
  /**
   * Whether it sleeps now, as a page's audio does while the page is hidden:
   * what it plays waits, and goes on where it was when it wakes. Absent, it
   * never sleeps. An app's player reads it as the app's `Driver.Display`
   * hides: a speaker that fell asleep since the app's last frame keeps what
   * it plays, and any other is told to silence it, awake or asleep already
   * while the app's frames went on, as under a display its tab doesn't hide.
   */
  readonly asleep?: () => boolean;
}

/**
 * The shape of `Sound.Output`. An output says how to open a speaker, and opens
 * nothing until `open` runs.
 *
 * @category Services
 */
export interface OutputShape {
  /**
   * Opens a speaker in the current scope, and lets go of it when that scope
   * closes. An output that those who open it all play into one place, as a
   * page's audio, drops a silence one of them tells a channel that another
   * told something since: what plays there is the other's. `Sound.layer`
   * and `Audio.layerSound` do.
   */
  readonly open: Effect.Effect<Speaker, never, Scope.Scope>;
}

const silent: Speaker = {
  play(_cue, _options, ended) {
    ended();
  },
  music() {},
};

const nowhere: OutputShape = { open: Effect.succeed(silent) };

/**
 * Where an app's sound goes. By default sound goes nowhere, as a server, a
 * replay and most tests need.
 *
 * **Details**
 *
 * A page provides its own output with `Audio.layerSound(sheets)`, or with the
 * `sounds` option of `Browser.runMain`. A test provides a speaker that records
 * what it was asked, `Sound.layer(Sound.makeRecorder())`. A game whose systems
 * play from a cue sheet requires the sheet's `Sound.Plays`, which only a
 * layer that says where its sound goes provides: one of these, or
 * `Sound.layerNowhere`.
 *
 * An output opens nothing itself. `Sound.plugin` runs `open` in the app's own
 * scope, and lets go of the speaker when the app is closed. Wherever the
 * layer is provided, the app is heard for as long as it is open.
 * `Sound.openPlayer` runs it in the scope of the program that opens it.
 *
 * @category Services
 */
export const Output: Context.Reference<OutputShape> =
  Context.Reference<OutputShape>("arcadekit/Sound.Output", {
    defaultValue: () => nowhere,
  });

/**
 * Returns a layer that provides a speaker made by hand, open already, such as
 * `Sound.makeRecorder()`. A speaker is given a sound's clip, and has every
 * sheet, so the layer provides the `Sound.Plays` of each. Every app and
 * player that opens it plays into it, as into a page's audio.
 *
 *   App.make(game).pipe(Effect.provide(Sound.layer(sound)))
 *
 * @category Layers
 */
export const layer = (speaker: Speaker): Layer.Layer<Plays<string>> =>
  playing<Plays<string>>(
    Layer.succeed(Output, { open: Effect.sync(() => handOut(speaker)) })
  );

/**
 * A layer by which sound goes nowhere, as it does where nothing provides
 * `Sound.Output`, and which has every sheet: it provides the `Sound.Plays` of
 * each.
 *
 *   Replay.verify(recording, game).pipe(Effect.provide(Sound.layerNowhere))
 *
 * **When to use**
 *
 * Use where a game whose systems play from a sheet runs with no sound, as on
 * a server or in a replay. A game with no sheet needs nothing.
 *
 * @category Layers
 */
export const layerNowhere: Layer.Layer<Plays<string>> = playing<Plays<string>>(
  Layer.succeed(Output, nowhere)
);

/**
 * A played cue, as a recorder records it.
 *
 * @category Testing
 */
export interface Played {
  /** The clip's name: a sheet's key, such as `"coin"`, or a loaded clip's. */
  readonly cue: string;
  /** The volume it was played at, its bus's volume included. */
  readonly volume: number;
  readonly rate: number;
  /** The clip itself, for one that is no sheet's, such as a bundle's. */
  readonly clip?: Clip;
}

/**
 * What a channel was told to play, as a recorder records it.
 *
 * @category Testing
 */
export interface Told {
  readonly channel: string;
  /** The clip's name, such as a sheet's key, or `undefined` for silence. */
  readonly track: string | undefined;
  /** The volume it plays at, its bus's volume included. */
  readonly volume: number;
  readonly fade: number;
  /** The clip itself, for one that is no sheet's, such as a bundle's. */
  readonly clip?: Clip;
  /** Present and true for a track that plays once and ends. */
  readonly once?: true;
}

/**
 * A speaker that records what it is told and plays nothing, from
 * `Sound.makeRecorder()`.
 *
 * @category Testing
 */
export interface Recorder extends Speaker {
  /** Every cue it was asked to play, oldest first. */
  readonly played: Played[];
  /** Everything a channel was told, oldest first. */
  readonly scored: Told[];
  /** What each channel plays now, by channel name. A channel with no entry is silent. */
  readonly playing: Map<string, string>;
  /**
   * Ends every cue it is playing, as the end of its clip would. Its cues
   * play until then, so a sound held at its `maxVoices` starts again only
   * after it.
   */
  readonly end: () => void;
}

/**
 * Makes a speaker that plays nothing and records what it was asked, for a test
 * or a tool:
 *
 *   const sound = Sound.makeRecorder()
 *   const app = yield* App.make(App.define({ plugins: [Game] })).pipe(
 *     Effect.provide(Sound.layer(sound))
 *   )
 *   yield* app.tick(1 / 60)
 *   yield* app.frame()
 *   sound.played   // [{ cue: "coin", volume: 1, rate: 1 }], for a sheet's coin
 *
 * @category Testing
 */
export const makeRecorder = (): Recorder => {
  const played: Played[] = [];
  const scored: Told[] = [];
  const playing = new Map<string, string>();
  // What each cue that sounds does when it ends.
  const sounding: (() => void)[] = [];
  return {
    played,
    scored,
    playing,
    play(cue, { rate, volume }, ended) {
      played.push(
        isNamed(cue)
          ? { cue: cue.name, volume, rate }
          : { cue: cue.name, volume, rate, clip: cue }
      );
      sounding.push(ended);
    },
    end() {
      for (const ended of sounding.splice(0)) {
        ended();
      }
    },
    music(channel, track, { fade, once, volume }) {
      if (track === undefined) {
        playing.delete(channel);
        scored.push({ channel, track, volume, fade });
        return;
      }
      playing.set(channel, nameOf(track));
      scored.push({
        channel,
        track: nameOf(track),
        volume,
        fade,
        ...(isNamed(track) ? {} : { clip: track }),
        ...(once === true ? { once } : {}),
      });
    },
  };
};

// --- the player ------------------------------------------------------------------

/** The channel of a `Sound.music` system that names none. */
const MUSIC = "music";

/**
 * A group of sounds whose volume is set together, such as the music or the
 * effects of a settings menu. A bus is a value, declared once, so a bus that
 * was never declared doesn't compile.
 *
 *   player.volume(Sound.MusicBus, 0.5)
 *   player.volume(Sound.MusicBuss, 0.5)          // doesn't compile
 *
 * @category Models
 */
export class Bus {
  constructor(
    /** What an error calls it. */
    readonly name: string
  ) {}
}

/**
 * Declares a bus of a game's own, beside `Sound.MusicBus` and
 * `Sound.EffectsBus`, for sounds whose volume a menu sets apart, such as a
 * UI's clicks.
 *
 *   const UiBus = Sound.bus("ui")
 *   Sound.on(Clicked, { cue: click, bus: UiBus })
 *   player.volume(UiBus, 0.5)
 *
 * **Gotchas**
 *
 * - Each call is a bus of its own: declare one once, at module level, and
 *   use that value everywhere, as a sheet is used.
 *
 * @category Constructors
 */
export const bus = (name: string): Bus => new Bus(name);

/**
 * The bus a track plays on unless it names another.
 *
 * @category Constants
 */
export const MusicBus: Bus = new Bus("music");

/**
 * The bus a cue plays on unless it names another.
 *
 * @category Constants
 */
export const EffectsBus: Bus = new Bus("effects");

/**
 * Options for playing a cue.
 *
 * @category Options
 */
export interface PlayOptions {
  /** The volume, where 1 is the cue as recorded. Defaults to 1. A negative volume plays as 0. */
  readonly volume?: number;
  /** The playback speed, and therefore pitch, where 1 is normal speed. Defaults to 1. */
  readonly rate?: number;
  /** The bus it plays on, whose volume scales its own. Defaults to `Sound.EffectsBus`. */
  readonly bus?: Bus;
}

/**
 * Options for how a channel plays its track.
 *
 * @category Options
 */
export interface MusicOptions {
  /** The volume, where 1 is the track as recorded. Defaults to 1. A negative volume plays as 0. */
  readonly volume?: number;
  /**
   * How many seconds a change takes. The new track or volume fades in while
   * what was playing fades out over the same time. Defaults to half a second,
   * and 0 changes at once.
   */
  readonly fade?: number;
  /**
   * Whether the track plays to its end and stops instead of looping, as a
   * fanfare does. It isn't restarted while the channel keeps being given the
   * same track. Given another track or silence, and then this one again, it
   * plays again from the start.
   */
  readonly once?: boolean;
  /** The bus it plays on, whose volume scales its own. Defaults to `Sound.MusicBus`. */
  readonly bus?: Bus;
}

/**
 * The player, as a frame-stage system gets it from `yield* Sound.Player`.
 * `Sound.openPlayer` gives one of the same shape to a program outside any
 * app, which plays at once: what is said here of a frame isn't of it.
 *
 * @category Services
 */
export interface PlayerShape {
  /** Whether sound goes anywhere. False on a server, in a replay, and in most tests. */
  readonly audible: boolean;
  /**
   * Plays a cue, by name or as a clip, once every system of the frame has run.
   * A cue requested several times in one frame, by any system, plays once, at
   * the loudest requested volume. Cues play in the order they were first
   * requested. A sound of a sheet that its `Sound.SheetEntry` paces starts
   * only as often as the entry lets it, and is dropped otherwise.
   */
  readonly play: (cue: Playable, options?: PlayOptions) => void;
  /**
   * Sets what a channel should play: a track, which loops or with `once` plays
   * to its end, or `undefined` for silence. Setting the same track and volume
   * again does nothing, so a system can set it every frame. Setting another
   * fades from one to the other.
   *
   * Everything a frame's systems set for one channel resolves to one request,
   * which the output receives once they have all run. A track wins over
   * silence, whichever was set first, so among the systems that share a
   * channel, the one with something to play is heard. Two different tracks set
   * for one channel in one frame, or one track at two volumes, throws, since a
   * channel plays one track at a time.
   *
   * A channel can have any name. `Sound.music` uses `"music"` unless given
   * another.
   */
  readonly music: (
    channel: string,
    track: Playable | undefined,
    options?: MusicOptions
  ) => void;
  /**
   * Sets a bus's volume, which scales the volume of everything that plays on
   * it: 1 plays it as asked, 0.5 at half, and 0 silences it. Every bus is at 1
   * until it is set. Cues play on `Sound.EffectsBus` and tracks on
   * `Sound.MusicBus` unless they name another, declared with `Sound.bus`.
   *
   *   const Volumes = System.frame("game/Volumes", function*() {
   *     const settings = yield* Setting.get(Settings)
   *     const player = yield* Sound.Player
   *     player.volume(Sound.MusicBus, settings.music)
   *     player.volume(Sound.EffectsBus, settings.effects ? 1 : 0)
   *   })
   *
   * The volume holds from the end of the frame, for the cues of that frame
   * and every later one, until it is set again, so a system can set it every
   * frame. A track that plays on a bus whose volume changes is made louder or
   * softer at once, and keeps playing. It throws for a volume below 0 or that
   * is not a number.
   */
  readonly volume: (bus: Bus, volume: number) => void;
}

/**
 * An app's sound player, which `Sound.plugin` provides. `Sound.cues` and
 * `Sound.music` play through it.
 *
 * **When to use**
 *
 * Use in a frame-stage system to play a sound that no event stands for:
 *
 *   const { click } = yield* Sound.Clips(Sfx)
 *   const player = yield* Sound.Player
 *   player.play(click, { volume: 0.5 })
 *
 * **Gotchas**
 *
 * - Only a frame-stage system can require it. A system of the tick or the
 *   input stage, and an action handler, don't compile with it.
 *
 * @category Services
 */
export class Player extends Context.Service<Player, PlayerShape>()(
  "arcadekit/Sound.Player"
) {}

/**
 * What `Sound.plugin`'s player does around a frame, by the player: forget what
 * the last frame asked for, which a failed frame never played, and play what
 * was asked for since the frame began. A game that paces no sound pays for no
 * pace: the frame's `delta` is read only once a paced sound was asked for, and
 * its `Random` only in a frame that asked for one with jitter.
 */
const frames = new WeakMap<
  PlayerShape,
  {
    /** Whether a paced sound was ever asked for. Each frame's `delta` counts from then on. */
    readonly paced: boolean;
    /** Whether this frame asked for a paced sound with jitter. */
    readonly jitters: boolean;
    readonly begin: (delta: number) => void;
    /** Given the frame's `Random` when this frame `jitters`. */
    readonly flush: (random: Rng | undefined) => void;
  }
>();

/** What a speaker is given to call when a cue that nothing counts ends. */
const uncounted = (): void => {};

/** What a player last told the speaker of a channel: the speaker hears of a change only. */
interface Sent {
  track: Playable | undefined;
  /** The volume asked for, and the bus's volume times it, as the speaker was told. */
  base: number;
  volume: number;
  once: boolean;
  bus: Bus;
}

/**
 * Tells the speaker what a channel plays now, at `volume`, its bus's
 * included, if that is a change, and fading over `fade` unless only the bus
 * moved.
 */
const tell = (
  speaker: Speaker,
  channel: string,
  told: Sent,
  now: Omit<Sent, "volume">,
  volume: number,
  fade: number
): void => {
  const { base, bus, once, track } = now;
  if (told.track === track && told.volume === volume && told.once === once) {
    told.base = base;
    told.bus = bus;
    return;
  }
  // Only its bus's volume changed: at once, as a menu's slider moves.
  const at =
    told.track === track && told.base === base && told.once === once ? 0 : fade;
  told.track = track;
  told.base = base;
  told.volume = volume;
  told.once = once;
  told.bus = bus;
  speaker.music(channel, track, { volume, fade: at, once });
};

/** Silences every channel a player plays, in a speaker that stays. */
const silence = (
  speaker: Speaker,
  channels: ReadonlyMap<string, Sent>
): void => {
  for (const [channel, told] of channels) {
    if (told.track !== undefined) {
      speaker.music(channel, undefined, { volume: 0, fade: 0, once: false });
    }
  }
};

/** A bus's volume, refused when it is below silence or no number. */
const checked = (bus: Bus, volume: number): number => {
  if (!(volume >= 0 && Number.isFinite(volume))) {
    throw new Error(
      `The bus "${bus.name}" was given the volume ${volume}. A bus's volume is a number from 0, silent, up, where 1 plays what is on it as it asks.`
    );
  }
  return volume;
};

const paceOf = (cue: Playable): Pace | undefined =>
  cue.data instanceof Entry ? cue.data.pace : undefined;

const playerLayer = Layer.effect(
  Player,
  Effect.gen(function* () {
    const speaker = yield* (yield* Output).open;
    // Each bus's volume, 1 until a system sets it.
    const buses = new Map<Bus, number>();
    const busVolume = (bus: Bus): number => buses.get(bus) ?? 1;
    // What each channel was last told, and what this frame's systems have
    // said of it so far, if any has: kept in the same record, so that a
    // frame makes none.
    const channels = new Map<
      string,
      Sent & {
        said: boolean;
        next: Playable | undefined;
        nextVolume: number;
        nextOnce: boolean;
        nextFade: number;
        nextBus: Bus;
      }
    >();
    const describe = (
      track: Playable,
      volume: number,
      once: boolean,
      bus: Bus
    ) =>
      `"${nameOf(track)}"${volume === 1 ? "" : ` at ${volume}`}${once ? ", once" : ""}${bus === MusicBus ? "" : ` on the bus "${bus.name}"`}`;
    // Whether the app's display was hidden since a frame last told the
    // speaker anything, and the speaker told to play nothing of it.
    let silenced = false;
    // Whether the speaker was awake when a frame last told it anything.
    let awake = true;
    const display = yield* Display;
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        display.onVisibilityChange(() => {
          // Hidden as its speaker falls asleep, as a hidden page's does, what
          // it plays waits there, and goes on where it was. Hidden otherwise,
          // as a run set aside is, or once the speaker wakes, it stops.
          if (
            display.hidden() &&
            !silenced &&
            !(awake && speaker.asleep?.() === true)
          ) {
            silenced = true;
            silence(speaker, channels);
          }
        })
      ),
      (unwatch) => Effect.sync(unwatch)
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        // What goes leaves nothing playing in a speaker that stays, and
        // what was silenced plays nothing already.
        if (!silenced) {
          silence(speaker, channels);
        }
        channels.clear();
        asked.clear();
      })
    );
    // What a frame's systems have asked to hear, by the cue: one sound for
    // each, however many asked and whichever system they were.
    const asked = new Map<
      Playable,
      { volume: number; rate: number; bus: Bus }
    >();
    // The seconds of the frames since a paced sound was first asked for,
    // which space a paced sound's starts.
    let now = 0;
    let paced = false;
    let jitters = false;
    // Of each paced sound, when it last started, and how many of it sound.
    const voices = new Map<Playable, { last: number; live: number }>();
    const player: PlayerShape = {
      audible: speaker !== silent,
      play(cue, options) {
        const volume = Math.max(0, options?.volume ?? 1);
        const already = asked.get(cue);
        if (already === undefined) {
          asked.set(cue, {
            volume,
            rate: options?.rate ?? 1,
            bus: options?.bus ?? EffectsBus,
          });
          const pace = paceOf(cue);
          if (pace !== undefined) {
            paced = true;
            jitters ||= pace.rateJitter > 0 || pace.volumeJitter > 0;
          }
        } else if (volume > already.volume) {
          already.volume = volume;
          already.rate = options?.rate ?? 1;
          already.bus = options?.bus ?? EffectsBus;
        }
      },
      music(channel, track, options) {
        const volume =
          track === undefined ? 0 : Math.max(0, options?.volume ?? 1);
        const once = track !== undefined && options?.once === true;
        const fade = Math.max(0, options?.fade ?? 0.5);
        const bus = options?.bus ?? MusicBus;
        const told = channels.get(channel);
        if (told === undefined) {
          // A channel that was never told anything is silent already.
          if (track !== undefined) {
            channels.set(channel, {
              track: undefined,
              base: 0,
              volume: 0,
              once: false,
              bus,
              said: true,
              next: track,
              nextVolume: volume,
              nextOnce: once,
              nextFade: fade,
              nextBus: bus,
            });
          }
          return;
        }
        if (!told.said) {
          told.said = true;
          told.next = track;
          told.nextVolume = volume;
          told.nextOnce = once;
          told.nextFade = fade;
          told.nextBus = bus;
          return;
        }
        // Said already this frame. Silence gives way to a track, whichever
        // came first; the same thing said twice is said once.
        if (track === undefined) {
          return;
        }
        if (told.next === undefined) {
          told.next = track;
          told.nextVolume = volume;
          told.nextOnce = once;
          told.nextFade = fade;
          told.nextBus = bus;
          return;
        }
        if (
          told.next !== track ||
          told.nextVolume !== volume ||
          told.nextOnce !== once ||
          told.nextBus !== bus
        ) {
          throw new Error(
            `The channel "${channel}" was told to play two things in one frame: ${describe(told.next, told.nextVolume, told.nextOnce, told.nextBus)} and ${describe(track, volume, once, bus)}. A channel plays one track at a time. The systems made with Sound.music share the channel "${MUSIC}" unless they name another: they are one score, of which one says what plays. For two that play together, music and the wind, give one a channel of its own: Sound.music(name, body, { channel: "wind" }).`
          );
        }
      },
      volume(bus, volume) {
        buses.set(bus, checked(bus, volume));
      },
    };
    frames.set(player, {
      get paced() {
        return paced;
      },
      get jitters() {
        return jitters;
      },
      begin(delta) {
        now += delta;
        for (const told of channels.values()) {
          told.said = false;
        }
        asked.clear();
        jitters = false;
      },
      flush(random) {
        // Shown again after it was silenced, each channel plays again what it
        // is asked to now, but for the track it played once.
        const again = silenced;
        silenced = false;
        awake = speaker.asleep?.() !== true;
        for (const [channel, told] of channels) {
          // Not said this frame, a channel keeps what it plays, at its bus's
          // volume of now.
          const track = told.said ? told.next : told.track;
          const base = told.said ? told.nextVolume : told.base;
          const once = told.said ? told.nextOnce : told.once;
          const bus = told.said ? told.nextBus : told.bus;
          if (again && !(once && told.once && told.track === track)) {
            told.track = undefined;
            told.volume = 0;
          }
          if (track === undefined && told.track === undefined) {
            continue;
          }
          tell(
            speaker,
            channel,
            told,
            { track, base, once, bus },
            base * busVolume(bus),
            told.nextFade
          );
        }
        for (const [cue, how] of asked) {
          let volume = how.volume * busVolume(how.bus);
          let { rate } = how;
          const pace = paceOf(cue);
          if (pace === undefined) {
            speaker.play(cue, { volume, rate }, uncounted);
            continue;
          }
          const voice = voices.get(cue) ?? { last: -Infinity, live: 0 };
          // Frames that make a gap of `minGap` sum to a hair short of it.
          if (
            now - voice.last < pace.minGap - 1e-6 ||
            voice.live >= pace.maxVoices
          ) {
            continue;
          }
          // Given when any sound asked for has jitter, so whenever this one has.
          if (random !== undefined) {
            if (pace.rateJitter > 0) {
              rate *= random.range(1 - pace.rateJitter, 1 + pace.rateJitter);
            }
            if (pace.volumeJitter > 0) {
              volume *= random.range(
                1 - pace.volumeJitter,
                1 + pace.volumeJitter
              );
            }
          }
          voice.last = now;
          voice.live += 1;
          voices.set(cue, voice);
          let ended = false;
          speaker.play(cue, { volume, rate }, () => {
            if (!ended) {
              ended = true;
              voice.live -= 1;
            }
          });
        }
      },
    });
    return player;
  })
);

/** Forgets what the last frame asked to hear, before any system asks. */
const Begin = System.frame("arcadekit/Sound.Begin", function* () {
  const around = frames.get(yield* Player);
  if (around !== undefined) {
    around.begin(around.paced ? (yield* Frame).delta : 0);
  }
}).pipe(System.inStage("preFrame"));

/** Plays what the frame's systems asked to hear, once they have all run. */
const Flush = System.frame("arcadekit/Sound.Flush", function* () {
  const around = frames.get(yield* Player);
  if (around !== undefined) {
    around.flush(around.jitters ? yield* Random : undefined);
  }
}).pipe(System.inStage("postFrame"));

/**
 * Plays what the frame's systems request. A game with cues or music lists it
 * among its plugins.
 *
 * **Details**
 *
 * It provides `Sound.Player`. It also adds a system in `"postFrame"`, the stage
 * after the frame's own, that passes the frame's requests to the speaker once
 * all the frame's systems have run, and one in `"preFrame"` that starts each
 * frame with nothing requested: what a failed frame requested is never played,
 * and holds nothing against the next. It opens `Sound.Output` when the app is
 * made, wherever the output was provided. When the app is closed, every
 * channel it plays is silenced at once, and the plugin lets go of the speaker.
 * When the app's `Driver.Display` hides, as a run set aside hides it, every
 * channel it plays is silenced at once too, unless its speaker is asleep, as
 * a hidden page's audio is: what it plays then waits, and goes on where it
 * was. Still hidden when the display next says it changed, with the speaker
 * awake by then, as a run set aside is when its tab is shown again, it is
 * silenced then. A channel that another app or player told something since
 * plays that one's, and is left to it. Shown again after it was silenced,
 * from its next frame each channel plays what is asked of it then, from the
 * top of the track, unless that is a track it played once.
 *
 * @category Plugins
 */
export const plugin = Plugin.make("arcadekit/Sound", {
  layer: playerLayer,
  systems: [Begin, Flush],
});

/**
 * Opens `Sound.Output` in the current scope, and returns a player of the
 * program's own, which plays at once with no app made: a title screen's music,
 * and the clicks of its buttons.
 *
 *   const main = Effect.gen(function*() {
 *     const sound = yield* Sound.openPlayer
 *     const { click, theme } = yield* Sound.Clips(Menu)
 *     sound.music("menu", theme)
 *     button.onclick = () => sound.play(click)
 *     yield* Driver.run(game, { hz: 60 })
 *   }).pipe(Effect.scoped)
 *
 * **When to use**
 *
 * Use for what is heard outside a run: a menu before any app is made, and
 * music that carries on from one run to the next. What a run sounds like is
 * its frame systems', through `Sound.Player`.
 *
 * **Details**
 *
 * - It plays a cue, and tells the output of a channel's change, as soon as it
 *   is asked: a page's button calls it outside any frame. So two calls for
 *   one cue play it twice, a later track for a channel takes over from an
 *   earlier one, and a sound's `Sound.SheetEntry` doesn't pace it, since the
 *   pace counts an app's frames.
 * - Its `music` tells the output of a change only, as an app's player does,
 *   so a page can set it whenever its screen changes.
 * - Its buses are its own, as each app's are: `volume` sets how loud it
 *   plays, and no app's.
 * - Under a page, it plays through the page's audio, which every app and
 *   player opened under the page's layer shares. The audio stays open while
 *   any of them is, so a player opened for the program's lifetime keeps it
 *   open from one app to the next, and its music plays on while they come
 *   and go.
 * - An app that plays on one of its channels takes the channel over, and
 *   silences it when the app is closed, unless this player has told the
 *   channel something since: give its music a channel of its own.
 * - It follows no display, since no run plays it: a hidden tab or a run set
 *   aside leaves what it plays as it is. Under a page, the page's audio
 *   sleeps while the page is hidden, and its music with it.
 * - When the scope closes, it silences every channel it plays, but for one
 *   an app has told something since, and lets go of the output.
 *
 * @category Services
 */
export const openPlayer: Effect.Effect<PlayerShape, never, Scope.Scope> =
  Effect.gen(function* () {
    const speaker = yield* (yield* Output).open;
    const buses = new Map<Bus, number>();
    const busVolume = (bus: Bus): number => buses.get(bus) ?? 1;
    const channels = new Map<string, Sent>();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        silence(speaker, channels);
        channels.clear();
      })
    );
    return {
      audible: speaker !== silent,
      play(cue, options) {
        const bus = options?.bus ?? EffectsBus;
        speaker.play(
          cue,
          {
            volume: Math.max(0, options?.volume ?? 1) * busVolume(bus),
            rate: options?.rate ?? 1,
          },
          uncounted
        );
      },
      music(channel, track, options) {
        const base =
          track === undefined ? 0 : Math.max(0, options?.volume ?? 1);
        const once = track !== undefined && options?.once === true;
        const bus = options?.bus ?? MusicBus;
        let told = channels.get(channel);
        if (told === undefined) {
          // A channel that was never told anything is silent already.
          told = { track: undefined, base: 0, volume: 0, once: false, bus };
          channels.set(channel, told);
        }
        tell(
          speaker,
          channel,
          told,
          { track, base, once, bus },
          base * busVolume(bus),
          Math.max(0, options?.fade ?? 0.5)
        );
      },
      volume(bus, volume) {
        buses.set(bus, checked(bus, volume));
        // What plays on it is made louder or softer at once.
        for (const [channel, told] of channels) {
          if (told.bus === bus) {
            tell(speaker, channel, told, told, told.base * volume, 0);
          }
        }
      },
    };
  });

// --- cues: from the game's events to what they sound like ---------------------------

/**
 * A cue, with how to play it.
 *
 * @category Models
 */
export interface Cue extends PlayOptions {
  readonly cue: Playable;
}

/**
 * What an event sounds like: a cue's name or a clip, optionally with playback
 * options, or a function of the event's payload that returns one of those, or
 * nothing.
 *
 * @category Type-level
 */
export type CueOf<P> =
  | Playable
  | Cue
  | ((payload: P) => Playable | Cue | undefined);

/**
 * One entry of `Sound.cues`: when this event happens, play that cue.
 *
 * @category Models
 */
export interface Binding {
  /** The event or the signal it plays a cue for. */
  readonly event: Event.Event<unknown> | Signal.Signal<unknown>;
  /** What it plays for an event's payload, or nothing. */
  readonly pick: (payload: never) => Playable | Cue | undefined;
}

/**
 * Makes an entry of `Sound.cues` that plays a cue each time an event or a
 * signal happens.
 *
 *   Sound.cues("game/Cues", Sfx, ({ click, coin, crash, thud }) => [
 *     Sound.on(Scored, coin),
 *     Sound.on(Collided, ({ speed }) => ({ cue: thud, volume: Math.min(1, speed / 10) })),
 *     Sound.on(Landed, ({ hard }) => (hard ? crash : undefined)),
 *     Sound.on(Clicked, { cue: click, bus: UiBus }),
 *   ])
 *
 * The cue is a clip, such as a sound of a sheet, optionally with a volume, a
 * rate and a bus, or a function of the event's payload that returns one of
 * those, or nothing. Several entries can share an event, and each receives
 * it.
 *
 * @category Constructors
 */
export const on = <P>(
  event: Event.Event<P> | Signal.Signal<P>,
  cue: CueOf<P>
): Binding => ({
  event,
  pick: typeof cue === "function" ? cue : () => cue,
});

/** The assets of a bundle, whatever their types. */
// `any`: an asset is of whatever its `decode` makes.
type Entries = Readonly<Record<string, Assets.Asset<unknown>>>;

const isCue = (picked: Playable | Cue): picked is Cue =>
  !(picked instanceof Clip);

/** Entries grouped by event, so a system reads each event once for all of them. */
type Heard = readonly (readonly [
  Binding["event"],
  readonly Binding["pick"][],
])[];

const byEvent = (lines: readonly Binding[]): Heard => {
  const found = new Map<Binding["event"], Binding["pick"][]>();
  for (const line of lines) {
    const picks = found.get(line.event);
    if (picks === undefined) {
      found.set(line.event, [line.pick]);
    } else {
      picks.push(line.pick);
    }
  }
  return Array.from(found);
};

/**
 * Makes a frame-stage system from entries. Each frame, it plays what the events
 * since the last frame sound like. Given a cue sheet, the entries are built
 * from its sounds, once, and the system's type says that it plays from the
 * sheet:
 *
 *   const Cues = Sound.cues("game/Cues", Sfx, ({ coin, thud }) => [
 *     Sound.on(Scored, coin),
 *     Sound.on(Collided, thud),
 *   ])
 *
 * Given entries alone, it plays clips that are no sheet's, such as one made
 * with `Sound.clip`: `Sound.cues("game/Cues", Sound.on(Scored, clip))`.
 *
 * **Details**
 *
 * - Like any frame system, it reads every event once, whatever order the
 *   systems run in and however many ticks ran since the last frame.
 * - A cue that several events in one frame request plays once, at the loudest
 *   requested volume. Forty coins caught in one tick make one sound, not forty.
 *   Two systems that play the same cue in one frame also make one sound.
 * - A sound whose `Sound.SheetEntry` paces it starts only as often as the
 *   entry lets it.
 * - Cues play in the order they were first requested.
 * - When sound goes nowhere, it reads nothing and plays nothing.
 * - It requires `Sound.plugin`, and accepts `System.runIf` like any system.
 *
 * A level's cues are sounds in its bundle. Given the bundle, the entries are
 * built from what it holds, once each time it loads:
 *
 *   const ForestCues = Sound.cues("forest/Cues", Forest, ({ creak, chirp }) => [
 *     Sound.on(Stepped, creak),
 *     Sound.on(Chirped, ({ near }) => ({ cue: chirp, volume: near ? 1 : 0.3 })),
 *   ])
 *
 * - While the app doesn't have the bundle loaded, nothing plays, and events
 *   from that time aren't played later.
 * - It also requires `Assets.plugin`.
 *
 * @category Systems
 */
export function cues<N extends string, K extends string>(
  name: string,
  from: Sheet<N, K>,
  lines: (sounds: { readonly [P in K]: Clip }) => readonly Binding[]
): System.System<never, Player | Events | Plays<N>>;
export function cues<B extends Entries>(
  name: string,
  from: Assets.Bundle<B>,
  lines: (assets: Assets.Loaded<B>) => readonly Binding[]
): System.System<never, Player | Events | Assets.Store>;
export function cues(
  name: string,
  ...lines: readonly Binding[]
): System.System<never, Player | Events>;
// One body for all: the lines of a sheet, and lines that are there, ask for
// no store of assets, which their signatures say.
export function cues(
  name: string,
  ...rest: readonly unknown[]
): System.System<never, Player | Events | Assets.Store | Plays<string>> {
  const [first, second] = rest;
  const make = second as (assets: unknown) => readonly Binding[];
  const from = first instanceof Assets.Bundle ? first : undefined;
  const fixed =
    first instanceof Sheet
      ? byEvent(make(soundsOf.get(first)))
      : from === undefined
        ? byEvent(rest as readonly Binding[])
        : undefined;
  // The lines of a bundle, and the assets they were made of: per app, by
  // the app's player, since a system is made once and may be in several.
  const made = new WeakMap<
    PlayerShape,
    { readonly assets: unknown; readonly lines: Heard }
  >();
  return System.frame(name, function* () {
    const player = yield* Player;
    if (!player.audible) {
      return;
    }
    let lines = fixed;
    if (from !== undefined) {
      const status = yield* Assets.Status(from);
      if (status._tag !== "Ready") {
        // The lines hold the bundle's clips: let go, so that they can be.
        made.delete(player);
        return;
      }
      let now = made.get(player);
      if (now === undefined || now.assets !== status.assets) {
        now = { assets: status.assets, lines: byEvent(make(status.assets)) };
        made.set(player, now);
      }
      ({ lines } = now);
    }
    const events = yield* Events;
    for (const [event, picks] of lines!) {
      // Read once: a system is handed an event once, however many of its
      // lines are of it.
      const heard = events.handle(event).read();
      for (const pick of picks) {
        for (const payload of heard) {
          // Of the line's event, which is the one it was read from.
          const picked = pick(payload as never);
          if (picked === undefined) {
            continue;
          }
          // The player makes one sound of all that ask for the same cue.
          if (isCue(picked)) {
            player.play(picked.cue, picked);
          } else {
            player.play(picked);
          }
        }
      }
    }
  });
}

// --- music: what should be heard, for as long as the game is as it is ----------------

/**
 * A track, with how to play it.
 *
 * @category Models
 */
export interface Track extends MusicOptions {
  readonly track: Playable;
}

/**
 * What a channel should be playing: a track, a track with playback options, or
 * nothing.
 *
 * @category Type-level
 */
export type TrackOf = Playable | Track | undefined;

const isTrack = (picked: Playable | Track): picked is Track =>
  !(picked instanceof Clip);

/**
 * Makes a frame-stage system that keeps a channel playing the music that
 * matches the game's state. Each frame the body returns a track or nothing, and
 * the player starts, cross-fades or stops tracks when the result changes.
 *
 *   const Score = Sound.music("game/Score", function*() {
 *     const level = yield* State.Reader(Level)
 *     const { theme } = yield* Sound.Clips(Tracks)
 *     if ((yield* Singleton.Read(Paused)).on) return { track: theme, volume: 0.2 }
 *     return level.value === "menu" ? undefined : theme
 *   }, { fade: 1 })
 *
 * **Details**
 *
 * - A track loops until the body returns another, or nothing. It is a clip,
 *   such as a sound of a sheet, or one with its own `volume` and `fade`.
 * - With `once: true`, a track plays to its end and stops, such as a fanfare
 *   for as long as the game is won: `{ track: fanfare, once: true }`. It
 *   isn't restarted while the body keeps returning it. When the body returns
 *   something else before it ends, it fades like any other track.
 * - Music is computed from the game and stored nowhere in it. A game loaded
 *   from a save, or an app that starts in the middle of a level, has its music
 *   from the first frame.
 * - The body can read whatever a frame-stage system can: singletons, states,
 *   queries, events and assets. A level's own music is a clip from its bundle,
 *   such as `forest.assets.theme` once `yield* Assets.Status(Forest)` is `Ready`.
 * - Music systems share one score, on the `"music"` channel. Between a menu's
 *   system and a level's, the one with something to play is heard, and a track
 *   both play continues without a break from one to the other.
 * - Music that plays alongside the score uses a `channel` of its own, with any
 *   name, such as `Sound.music("game/Wind", body, { channel: "wind" })`.
 *   Channels play at the same time.
 * - `fade` is how many seconds a change takes. Defaults to half a second.
 * - Its tracks play on `Sound.MusicBus`, or on the `bus` it names, whose
 *   volume `Sound.Player`'s `volume` sets.
 * - When sound goes nowhere, the body doesn't run at all.
 * - It requires `Sound.plugin`.
 * - Under `System.runIf`, while the condition doesn't hold, the system requests
 *   silence as if the body had returned nothing. A level's music therefore
 *   fades out when the player leaves the level, unless another system on its
 *   channel plays. When the system runs again, the body's track plays from its
 *   start.
 *
 * **Gotchas**
 *
 * - Two systems that return different tracks for one channel in one frame, or
 *   one track at two volumes, fail the frame at the second. The error names the
 *   channel and both tracks.
 *
 * @category Systems
 */
export function music<Eff extends Effect.Effect<unknown, unknown, unknown>>(
  name: string,
  body: System.FrameBody<Eff, TrackOf>,
  options?: {
    readonly fade?: number;
    readonly channel?: string;
    readonly bus?: Bus;
  }
): System.System<System.GenError<Eff>, System.GenServices<Eff> | Player>;
export function music<Eff extends Effect.Effect<unknown, unknown, unknown>>(
  name: string,
  body: () => Generator<Eff, TrackOf, never>,
  options: {
    readonly fade?: number;
    readonly channel?: string;
    readonly bus?: Bus;
  } = {}
): System.System<System.GenError<Eff>, System.GenServices<Eff> | Player> {
  const pick = Effect.gen(body);
  const channel = options.channel ?? MUSIC;
  return makeSystem(name, "frame", function* () {
    const player = yield* Player;
    if (!player.audible) {
      return;
    }
    const picked = yield* pick;
    if (picked === undefined) {
      player.music(channel, undefined, options);
    } else if (isTrack(picked)) {
      player.music(channel, picked.track, {
        volume: picked.volume ?? 1,
        fade: picked.fade ?? options.fade ?? 0.5,
        once: picked.once === true,
        bus: picked.bus ?? options.bus ?? MusicBus,
      });
    } else {
      player.music(channel, picked, options);
    }
  }).pipe(
    // Not run, it is not asked, and there is nothing it says should play.
    System.otherwise(
      Effect.map(Player, (player) => {
        player.music(channel, undefined, options);
      })
    )
  );
}
