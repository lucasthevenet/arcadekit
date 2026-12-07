/**
 * Everything that only a page can use: its display, its input devices, its
 * images and sound, and the way a program starts in it. `arcadekit/Browser`
 * is the only entry point that imports a browser package, so a server, a
 * replay or a test of the game imports `arcadekit` alone.
 *
 *   import { App, Driver } from "arcadekit"
 *   import { Browser } from "arcadekit/Browser"
 *
 *   Browser.runMain(Driver.run(App.define({ plugins: [Game] }), { hz: 60 }), {
 *     target: canvas,
 *     preventDefault: ["Space", "ArrowUp", "ArrowDown"],
 *   })
 *
 * `Browser.runMain` runs the game with the platform's `runMain`, and provides
 * the page's display and devices to the whole program. The frame loop
 * follows `requestAnimationFrame`, and the input stage reads the keyboard,
 * the pointer and gamepads. When the page closes, the game is interrupted and
 * everything it holds is released.
 */
import * as BrowserRuntime from "@effect/platform-browser/BrowserRuntime";
import { Effect, Queue, Stream } from "effect";
import type { Layer, Runtime } from "effect";

import type * as Assets from "../Assets.ts";
import * as Driver from "../Driver.ts";
import * as Input from "../Input.ts";
import type * as Save from "../Save.ts";
import type * as Setting from "../Setting.ts";
import type * as Sound from "../Sound.ts";
import { playing } from "../SoundSheet.ts";
import type { ContextLike, MediaLike } from "./Audio.ts";
import * as decode from "./decode.ts";
import * as page from "./page.ts";
import * as storage from "./storage.ts";

/**
 * A page's display, on which a frame is due once per repaint, with
 * `requestAnimationFrame`, and the game is hidden while the document is. It
 * holds no state.
 *
 * @category Services
 */
export const display: Driver.DisplayShape = page.display;

/**
 * The parts of a gamepad that are read. The browser's `Gamepad` satisfies it.
 *
 * @category Models
 */
export interface GamepadLike {
  readonly index: number;
  readonly connected: boolean;
  readonly buttons: ArrayLike<{ readonly pressed: boolean }>;
  readonly axes: ArrayLike<number>;
}

/**
 * The parts of an element the pointer is measured against, and locked to.
 *
 * @category Models
 */
export interface PointerTarget extends EventTarget {
  readonly getBoundingClientRect?: () => {
    readonly left: number;
    readonly top: number;
  };
  readonly requestPointerLock?: () => unknown;
}

/**
 * Options for how `Browser.runMain` and `Browser.layer` connect a game to the
 * page: the pointer's target, gamepads, sound, and what the game does while
 * the page is hidden.
 *
 * @category Options
 */
export interface Options {
  /**
   * The element the pointer is pressed on and measured from. `PointerX` and
   * `PointerY` are CSS pixels from its top-left corner. Defaults to the
   * window.
   */
  readonly target?: PointerTarget;
  /**
   * Whether a press on `target` locks the pointer to it, for a camera turned
   * with the mouse. The pointer is hidden, and only `PointerDeltaX` and
   * `PointerDeltaY` move. Escape lets go of it, and the next press locks it
   * again. Defaults to false.
   */
  readonly pointerLock?: boolean;
  /**
   * The codes of the keys whose default action in the page is prevented, such
   * as the arrows and the space bar, which scroll it.
   */
  readonly preventDefault?: readonly Input.KeyCode[];
  /**
   * How far from center a gamepad axis must move to register. Anything
   * closer reads as 0. Defaults to 0.1. Values are rounded to two decimals,
   * so a stick held still doesn't report a change every frame.
   */
  readonly deadzone?: number;
  /** Where key presses and pointer movement are listened for. Defaults to the window. */
  readonly window?: EventTarget;
  /** The gamepads, read once per sample. Defaults to `navigator.getGamepads`. */
  readonly gamepads?: () => ArrayLike<GamepadLike | null>;
  /**
   * What the game does while the page is hidden, as when its player shows
   * another tab. `"pause"`, the default, stops the frame loop until the page
   * is shown again. `"play"` keeps it running, for a session, whose other
   * peers wait for this one on every tick.
   *
   * - While the page is shown, a frame is due on each repaint, as with
   *   `"pause"`.
   * - While it is hidden, a frame is due 60 times a second, on the timer of
   *   a worker, since a hidden page slows its own timers to once a second.
   *   Each frame runs the frame stage too, though nobody sees it.
   *   `Driver.Display` never says the page is hidden.
   * - While it is hidden, Effect's scheduler runs what it queues in tasks
   *   that a `MessageChannel` posts, not in `setTimeout`'s, so a WebSocket's
   *   messages go out and come in on every tick. A timer of the game's own,
   *   such as `Effect.sleep`, still fires at most once a second.
   * - The worker runs a script from a Blob URL. A page whose Content Security
   *   Policy restricts workers must allow `worker-src blob:`.
   * - The page's sound sleeps while the page is hidden, whichever is chosen.
   * - `Browser.layerDisplay` gives one run a display of its own, for a
   *   session that plays on in a page whose other runs pause.
   */
  readonly whenHidden?: "pause" | "play";
  /**
   * The cue sheets whose files the page plays for its whole lifetime, made
   * with `Sound.sheet`, as `Audio.layerSound` takes them. Their files are
   * fetched and decoded. A game that plays from a sheet that isn't listed
   * doesn't compile. When omitted, the page still plays the sounds in a
   * level's bundle, made with `Audio.sound`. `false` means no sound at all.
   * No audio context is created, the game is told that nothing is heard, and
   * a game may play from any sheet.
   */
  readonly sounds?: readonly Sound.Sheet[] | false;
  /**
   * The master volume, which scales every bus. Defaults to 1, the volume the
   * game requests. A game's own settings set a bus's volume with
   * `Sound.Player`'s `volume` instead.
   */
  readonly volume?: number;
  /** Creates the page's audio context. Defaults to `new AudioContext()`. */
  readonly audio?: () => ContextLike;
  /**
   * Decodes a sound from a file's bytes. Defaults to `decodeAudioData` on a
   * silent context, which needs no user gesture.
   */
  readonly decode?: (data: ArrayBuffer) => Promise<unknown>;
  /**
   * Creates the player for a streamed track from its URL. Defaults to an
   * `<audio>` element.
   */
  readonly media?: (url: string) => MediaLike;
}

/**
 * Returns a layer that provides a page's display and input devices to a whole
 * program.
 *
 * **Details**
 *
 * - The frame loop follows `requestAnimationFrame`, and pauses while the
 *   document is hidden, unless `whenHidden` is `"play"`.
 * - A key's code is its `KeyboardEvent.code`. A held key counts as pressed
 *   once, and every key and pointer button is released when the page loses
 *   focus.
 * - A key whose code is none of `Input.KeyCode` is not heard. The first time
 *   each such code comes, a warning through Effect's logger names it, since a
 *   browser can send a code the specification does not list yet. The empty
 *   code and `"Unidentified"` are no key, and are not warned of.
 * - The pointer is a mouse, a pen or a finger. `PointerX` and `PointerY` are
 *   CSS pixels from the top-left of `target`. Presses are detected on `target`,
 *   and moves and releases anywhere on the page.
 * - Mouse buttons held together are tracked individually, even though the page
 *   reports every press but the first, and every release but the last, as
 *   moves.
 * - `PointerDeltaX` and `PointerDeltaY` are the sum of the pointer's
 *   `movementX` and `movementY` since the last sample, and `PointerWheel` the
 *   sum of the wheel's `deltaY` over `target`, a line counted as 40 CSS
 *   pixels and a page as 800. Each sample starts them again from 0.
 * - `PointerLocked` follows the document's `pointerLockElement`, whoever
 *   locked the pointer. With `pointerLock`, a press on `target` asks to lock
 *   it there, and the app lets go of that lock when it is closed.
 * - Each finger that comes down on `target` takes the lowest slot of
 *   `Input.touch` free, by its `pointerId`, and keeps it until it is lifted,
 *   or taken by the browser, or the page loses focus. Its deltas are how far
 *   its place moved since the last sample. Each finger is the pointer too, as
 *   before.
 * - Gamepads are read when the input stage samples the devices, once before
 *   each tick. Unplugging one releases all its inputs.
 * - An asset's path is read against the document's base, its `<base href>`,
 *   as `fetch` reads it, unless a loader of the game's own, such as
 *   `Assets.layer(Assets.makeMemory(files))`, is provided around this layer.
 * - Each app listens to the devices for itself, from when `App.make` makes
 *   the app until the app is closed, wherever the layer is provided. Reading
 *   the devices after the app is closed throws, with an error that says so.
 * - Unless `sounds` is `false`, its sound is that of `Audio.layerSound`.
 *   `Sound.plugin` opens it when the app is made, wherever the layer is
 *   provided, and keeps it open until the app is closed. The apps made under
 *   the layer share it, and so does a player of `Sound.openPlayer`, which
 *   plays with no app.
 * - It provides the `Sound.Plays` of each sheet in `sounds`, and of every
 *   sheet when `sounds` is `false`, so a game that plays from a sheet the
 *   page isn't given doesn't compile under it.
 *
 * @category Layers
 */
export const layer = <
  const S extends readonly Sound.Sheet[] | false = readonly [],
>(
  options: Options & { readonly sounds?: S } = {}
): Layer.Layer<Heard<S>> => playing(page.layer(options));

/**
 * Returns a layer that provides a page's display alone, as `Browser.layer`
 * provides it for the same `whenHidden`: no devices, files or sound. It is
 * for a run that does what the rest of the program doesn't while the page is
 * hidden, such as a session that plays on, on a canvas whose solo runs
 * pause.
 *
 *   Driver.start(session).pipe(
 *     Effect.provide(Browser.layerDisplay({ whenHidden: "play" }))
 *   )
 *
 * **Details**
 *
 * - `whenHidden` is as `Options` says. With `"pause"`, the default, it is
 *   `Browser.display`. With `"play"`, a worker's timer calls the frames while
 *   the page is hidden, and Effect's scheduler runs what it queues in tasks
 *   that a `MessageChannel` posts.
 * - Provided to a run, it is that run's alone. The run keeps the devices,
 *   the files and the sound of the program around it.
 * - It holds nothing of its own. With `"play"`, the display makes its worker
 *   when a run first asks it for a frame, and stops it when no run follows
 *   it any more, so a run keeps it for as long as the run goes on.
 *
 * @category Layers
 */
export const layerDisplay = (
  options: Pick<Options, "whenHidden"> = {}
): Layer.Layer<never> => page.shown(options);

/**
 * The sheets a page has, by the `sounds` it is given: every one when it has
 * no sound, and otherwise each of the list.
 */
type Heard<S> = [S] extends [false]
  ? Sound.Plays<string>
  : Sound.PlaysOf<Extract<S, readonly unknown[]>[number]>;

/**
 * Where a page keeps a game's saves: its local storage, under the game's
 * name, so that two games of one site keep apart. Give it to `Save.layer`.
 *
 *   Effect.provide(Save.layer(Browser.saves("mygame")))
 *
 * **Gotchas**
 *
 * - A page's local storage holds about 5 MB for its whole site, and a save
 *   is kept there as base64 text, a third larger than its bytes. A save that
 *   doesn't fit fails `Save.write` with `Save.StoreFailed`.
 *
 * @category Services
 */
export const saves = (name: string): Save.StoreShape => storage.saves(name);

/**
 * Where a page keeps a game's settings: its local storage, under the game's
 * name. Give it to `Setting.layer`. A setting is read from the storage the
 * first time it is asked for, and from memory after. `Setting.update` reads
 * the storage each time.
 *
 *   Effect.provide(Setting.layer(Browser.settings("mygame")))
 *
 * A setting of key `game/Volume` is kept under `mygame/setting/game/Volume`.
 * A `prefix` keeps it under another: with `{ prefix: "mygame/" }`, a setting
 * of key `save` is the text a game kept before under `mygame/save`.
 *
 * **Gotchas**
 *
 * - From memory, a read doesn't see what another tab of the site kept since
 *   the first. With `cache: false`, every read is from the storage.
 *
 * @category Services
 */
export const settings = (
  name: string,
  options?: {
    /** What each setting's key is prefixed with in the storage. Defaults to `<name>/setting/`. */
    readonly prefix?: string;
    /** Whether a setting is read from memory after the first read. Defaults to `true`. */
    readonly cache?: boolean;
  }
): Setting.StoreShape => storage.settings(name, options);

/**
 * Makes an image asset, an `ImageBitmap` decoded and ready to draw, which is
 * closed when the scope it was loaded in closes.
 *
 *   const Forest = Assets.bundle("game/Forest", {
 *     backdrop: Browser.image("/forest.png"),
 *   })
 *
 * @category Constructors
 */
export const image = (url: string): Assets.Asset<ImageBitmap> =>
  decode.image(url);

/**
 * Each press of one of `buttons`, read from the page's devices once per
 * repaint, with no app: for the menus that a pad or the keys navigate before
 * any run is made, or between two.
 *
 *   const Down = Input.button("menu/Down", ["ArrowDown", Input.padButton(0, 13)])
 *   const Pick = Input.button("menu/Pick", ["Enter", Input.padButton(0, 0)])
 *   Browser.presses([Down, Pick])   // Stream<typeof Down | typeof Pick>
 *
 * - It listens to the devices through `Input.Source` for as long as the
 *   Stream runs, as an app does, and reads them once per frame of
 *   `Driver.Display`. `Browser.layer` and `Browser.runMain` provide both.
 * - A button counts once in a frame, however many of its codes went down.
 *   Buttons pressed in one frame come in the order they are given.
 * - A button already held when the Stream starts counts once it is let go
 *   and pressed again, so a press made for the screen before doesn't carry
 *   into this one.
 * - It reads each button's own bindings, not what a game rebound.
 *
 * @category Constructors
 */
export const presses = <B extends Input.Button>(
  buttons: readonly B[]
): Stream.Stream<B> =>
  Stream.callback<B>((queue) =>
    Effect.gen(function* () {
      const display = yield* Driver.Display;
      const devices = yield* (yield* Input.Source).listen;
      // What is down now went down before the Stream started.
      devices.sample();
      const frame = (): void => {
        const { pressed } = devices.sample();
        if (pressed.length > 0) {
          for (const button of buttons) {
            if (button.bindings.some((code) => pressed.includes(code))) {
              Queue.offerUnsafe(queue, button);
            }
          }
        }
        takeBack = display.request(frame);
      };
      let takeBack = display.request(frame);
      yield* Effect.addFinalizer(() => Effect.sync(() => takeBack()));
    })
  );

/**
 * Runs a game in a page, with the platform's `runMain`,
 * `BrowserRuntime.runMain`, and with `Browser.layer(options)` provided to the
 * whole program.
 *
 *   Browser.runMain(Driver.run(App.define({ plugins: [Game] }), { hz: 60 }), { target: canvas })
 *
 * **Details**
 *
 * - The game must have no remaining requirements but the `Sound.Plays` of
 *   the sheets in `sounds`. Provide your game's own services to it first,
 *   since a missing one is a compile error here, as a game that plays from a
 *   sheet `sounds` doesn't list is.
 * - A failure is reported through Effect's logger.
 * - When the page is closed for good, on a `pagehide` that doesn't enter the
 *   browser's back-forward cache, the game is interrupted. The frame loop
 *   stops, `Driver.run` closes the app, and the page is no longer listened
 *   to.
 *
 * @category Running
 */
export const runMain = <
  A,
  E,
  R extends Heard<NoInfer<S>>,
  const S extends readonly Sound.Sheet[] | false = readonly [],
>(
  game: Effect.Effect<A, E, R>,
  options: Options & {
    readonly sounds?: S;
    /** Disables error reporting. */
    readonly disableErrorReporting?: boolean;
    /** What to do when the game ends. Defaults to nothing. */
    readonly teardown?: Runtime.Teardown;
  } = {}
): void => {
  // `R`'s bound has put every sheet it plays from in `sounds`.
  const heard: Effect.Effect<A, E, Sound.Plays<string>> = game;
  BrowserRuntime.runMain(
    Effect.provide(heard, playing<Sound.Plays<string>>(page.layer(options))),
    {
      disableErrorReporting: options.disableErrorReporting,
      teardown: options.teardown,
    }
  );
};
