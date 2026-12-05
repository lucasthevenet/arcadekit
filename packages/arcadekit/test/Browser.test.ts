import {
  afterEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from "@effect/vitest";
import {
  Cause,
  Data,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Schema,
  Scope,
  Stream,
} from "effect";
import type { Scope as ScopeType } from "effect";
import { Socket } from "effect/socket";

import * as Audio from "../src/Browser/Audio.ts";
import * as Browser from "../src/Browser/Browser.ts";
import {
  App,
  Assets,
  Commands,
  Component,
  Driver,
  Event,
  Field,
  Input,
  Plugin,
  Query,
  Save,
  Seed,
  Setting,
  Sound,
  System,
  Time,
  World,
} from "../src/index.ts";
import { Session, Transport } from "../src/Net/index.ts";
import * as Net from "../src/Net/index.ts";
import { thrown, unwrap } from "./checks.ts";
import * as Menu from "./volumeMenu.ts";

const Ship = Component.define("br/Ship", { x: Field.f32, shots: Field.i32 });
const Ships = Query.all(Ship).pipe(Query.writes(Ship));
const Flown = Query.all(Ship);

const run = <A, E>(effect: Effect.Effect<A, E, ScopeType.Scope>) =>
  Effect.scoped(effect);

/** Listens to the devices in the current scope, as `App.make` does. */
const listen = Effect.flatMap(Input.Source, (source) => source.listen);

/** Opens the speaker in the current scope, as `Sound.plugin` does. */
const open = Effect.flatMap(Sound.Output, (output) => output.open);

/** What the page's devices say when they are read after they were let go. */
const DEVICES_LET_GO =
  /The page's devices were read after they were let go: the app that listened to them was closed\. They would say nothing for ever/u;

/** Lets what is waiting on a promise or a timer run. */
const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

/** What a sample says, in a form that compares. */
const told = (devices: Input.Sample) => ({
  down: Array.from(devices.down).toSorted(),
  pressed: devices.pressed.toSorted(),
  released: devices.released.toSorted(),
  axes: Object.fromEntries(devices.axes),
  moved: devices.moved.toSorted(),
});

// A game steered with the keyboard, through the picture in the world.
const Steer = System.tick("Steer", function* () {
  const keys = yield* Input.Keyboard;
  const { delta } = yield* Time;
  (yield* Query.View(Ships)).each((ship) => {
    if (keys.down("ArrowLeft")) {
      ship.x -= 10 * delta;
    }
    if (keys.down("ArrowRight")) {
      ship.x += 10 * delta;
    }
    if (keys.pressed("Space")) {
      ship.shots += 1;
    }
  });
});
const Flying = Plugin.make("Flying", {
  plugins: [Input.plugin],
  systems: [Steer],
  setup: Effect.map(Commands.spawns(Ship), (commands) => {
    commands.spawn(Ship.of({ x: 0, shots: 0 }));
  }),
});
const ship = Effect.fnUntraced(function* (app: App.Any) {
  let found = { x: Number.NaN, shots: Number.NaN };
  (yield* app.read(Query.View(Flown))).each((one) => {
    found = { x: one.x, shots: one.shots };
  });
  return found;
});

const files = {
  "/forest.png": new Uint8Array([1, 2, 3]),
  "/cave.png": new Uint8Array([4, 5]),
};

/** An event target that counts who is listening. */
class Listened extends EventTarget {
  readonly listening = new Map<string, number>();
  box: { left: number; top: number } | undefined;

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null
  ): void {
    this.listening.set(type, (this.listening.get(type) ?? 0) + 1);
    super.addEventListener(type, listener);
  }

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null
  ): void {
    this.listening.set(type, (this.listening.get(type) ?? 0) - 1);
    super.removeEventListener(type, listener);
  }

  get total(): number {
    let total = 0;
    for (const count of this.listening.values()) {
      total += count;
    }
    return total;
  }

  getBoundingClientRect = (): { left: number; top: number } =>
    this.box ?? { left: 0, top: 0 };

  /** Sends an event with these fields, and says whether its default was prevented. */
  send(type: string, fields: Record<string, unknown> = {}): boolean {
    const event = Object.assign(
      new globalThis.Event(type, { cancelable: true }),
      fields
    );
    this.dispatchEvent(event);
    return event.defaultPrevented;
  }
}

const pad = (
  index: number,
  buttons: boolean[],
  axes: number[],
  connected = true
): Browser.GamepadLike => ({
  index,
  connected,
  buttons: buttons.map((pressed) => ({ pressed })),
  axes,
});

/** Stand-ins for what a page gives a frame loop, and a way to repaint. */
const makePage = () => {
  const requested = new Map<number, (now: number) => void>();
  let ids = 0;
  const visibility = new Set<() => void>();
  const document = {
    visibilityState: "visible",
    addEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") {
        visibility.add(listener);
      }
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") {
        visibility.delete(listener);
      }
    },
  };
  const window = new Listened();
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => {
    requested.set(++ids, callback);
    return ids;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    requested.delete(id);
  });
  vi.stubGlobal("document", document);
  // In a page the window is the global object.
  vi.stubGlobal("addEventListener", window.addEventListener.bind(window));
  vi.stubGlobal("removeEventListener", window.removeEventListener.bind(window));
  return {
    requested,
    visibility,
    window,
    repaint(now: number): void {
      const due = Array.from(requested.values());
      requested.clear();
      for (const callback of due) {
        callback(now);
      }
    },
    /** The tab goes out of sight, and whoever watches is told. */
    hide(): void {
      document.visibilityState = "hidden";
      for (const listener of Array.from(visibility)) {
        listener();
      }
    },
    show(): void {
      document.visibilityState = "visible";
      for (const listener of Array.from(visibility)) {
        listener();
      }
    },
  };
};

describe("a page's display", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const Roll = System.tick("Roll", function* () {});

  it.effect("is requestAnimationFrame and the document's visibility", () =>
    Effect.gen(function* () {
      const requested = new Map<number, (now: number) => void>();
      let ids = 0;
      const cancelled: number[] = [];
      const listeners = new Set<() => void>();
      const document = {
        visibilityState: "visible",
        addEventListener(type: string, listener: () => void) {
          expect(type).toBe("visibilitychange");
          listeners.add(listener);
        },
        removeEventListener(type: string, listener: () => void) {
          expect(type).toBe("visibilitychange");
          listeners.delete(listener);
        },
      };
      vi.stubGlobal(
        "requestAnimationFrame",
        (callback: (now: number) => void) => {
          requested.set(++ids, callback);
          return ids;
        }
      );
      vi.stubGlobal("cancelAnimationFrame", (id: number) => {
        cancelled.push(id);
        requested.delete(id);
      });
      vi.stubGlobal("document", document);
      const repaint = (now: number): void => {
        const due = Array.from(requested.values());
        requested.clear();
        for (const callback of due) {
          callback(now);
        }
      };
      let app: App.Any<never> | undefined;
      const fiber = yield* Effect.forkChild(
        Effect.gen(function* () {
          app = yield* App.make(App.define({ systems: [Roll] })).pipe(
            Seed.withSeed(0)
          );
          return yield* Driver.frames(app, { hz: 60 });
        }).pipe(Effect.provideService(Driver.Display, Browser.display)),
        { startImmediately: true }
      );
      expect(requested.size).toBe(1);
      expect(listeners.size).toBe(1);
      repaint(0);
      repaint(1000 / 60);
      repaint(2000 / 60);
      expect(app!.time.tick).toBe(2);
      expect(requested.size).toBe(1);
      // The tab is hidden: the request is cancelled.
      document.visibilityState = "hidden";
      for (const listener of listeners) {
        listener();
      }
      expect(requested.size).toBe(0);
      expect(cancelled).toEqual([4]);
      document.visibilityState = "visible";
      for (const listener of listeners) {
        listener();
      }
      expect(requested.size).toBe(1);
      repaint(90_000);
      repaint(90_000 + 1000 / 60);
      expect(app!.time.tick).toBe(3);
      yield* Fiber.interrupt(fiber);
      expect(requested.size).toBe(0);
      expect(listeners.size).toBe(0);
    })
  );
});

describe("a page's devices", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.effect(
    "hears the keyboard and the pointer, and lets go of both when the page loses focus",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const canvas = new Listened();
        canvas.box = { left: 100, top: 50 };
        yield* run(
          Effect.gen(function* () {
            const listener = yield* listen;
            expect(page.total).toBe(6);
            expect(canvas.listening.get("pointerdown")).toBe(1);
            expect(canvas.total).toBe(2);

            page.send("keydown", { code: "KeyA", repeat: false });
            // A key held down repeats. It went down once.
            page.send("keydown", { code: "KeyA", repeat: true });
            page.send("keydown", { code: "ShiftLeft", repeat: false });
            page.send("keyup", { code: "ShiftLeft" });
            expect(told(listener.sample())).toEqual({
              down: ["KeyA"],
              pressed: ["KeyA", "ShiftLeft"],
              released: ["ShiftLeft"],
              axes: {},
              moved: [],
            });
            // A repeat of a key that was down before the page listened is no press.
            page.send("keydown", { code: "KeyR", repeat: true });
            expect(told(listener.sample()).pressed).toEqual([]);

            // The pointer's place is measured from the target's corner.
            page.send("pointermove", { clientX: 130, clientY: 90 });
            expect(told(listener.sample())).toEqual({
              down: ["KeyA"],
              pressed: [],
              released: [],
              axes: { PointerX: 30, PointerY: 40 },
              moved: ["PointerX", "PointerY"],
            });
            // Pressed on the target, let go anywhere on the page.
            canvas.send("pointerdown", {
              button: 0,
              clientX: 140,
              clientY: 90,
            });
            canvas.send("pointerdown", {
              button: 2,
              clientX: 140,
              clientY: 90,
            });
            page.send("pointerdown", { button: 1, clientX: 0, clientY: 0 });
            page.send("pointerup", { button: 0, clientX: 600, clientY: 20 });
            expect(told(listener.sample())).toEqual({
              down: ["KeyA", "Pointer2"],
              pressed: ["Pointer0", "Pointer2"],
              released: ["Pointer0"],
              axes: { PointerX: 500, PointerY: -30 },
              moved: ["PointerX", "PointerY"],
            });
            // A pointer the browser took away lets go of its buttons, not of keys.
            page.send("pointercancel");
            expect(told(listener.sample())).toEqual({
              down: ["KeyA"],
              pressed: [],
              released: ["Pointer2"],
              axes: { PointerX: 500, PointerY: -30 },
              moved: [],
            });
            // The page loses focus: everything held is let go.
            canvas.send("pointerdown", {
              button: 0,
              clientX: 100,
              clientY: 50,
            });
            page.send("blur");
            expect(told(listener.sample())).toEqual({
              down: [],
              pressed: ["Pointer0"],
              released: ["KeyA", "Pointer0"],
              axes: { PointerX: 0, PointerY: 0 },
              moved: ["PointerX", "PointerY"],
            });
          }).pipe(
            Effect.provide(
              Browser.layer({
                window: page,
                target: canvas,
                gamepads: () => [],
                // The devices alone: a page's sound listens for a touch too.
                sounds: false,
              })
            )
          )
        );
        // Its scope has closed: nobody is listening.
        expect(page.total).toBe(0);
        expect(canvas.total).toBe(0);
      })
  );

  it.effect(
    "follows every button of a mouse held in a chord, which the page tells of as moves",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const canvas = new Listened();
        yield* run(
          Effect.gen(function* () {
            const listener = yield* listen;
            const at = { clientX: 10, clientY: 10 };
            // The main button goes down: the one press a page reports as one.
            canvas.send("pointerdown", { ...at, button: 0, buttons: 1 });
            // The secondary goes down while it is held. A page says so with a
            // move, not a press: `buttons` is what is down by then.
            page.send("pointermove", { ...at, button: 2, buttons: 3 });
            expect(told(listener.sample())).toMatchObject({
              down: ["Pointer0", "Pointer2"],
              pressed: ["Pointer0", "Pointer2"],
              released: [],
            });
            // The main button goes up, the secondary still held: a move again.
            page.send("pointermove", { ...at, button: 0, buttons: 2 });
            expect(told(listener.sample())).toMatchObject({
              down: ["Pointer2"],
              pressed: [],
              released: ["Pointer0"],
            });
            // The last button goes up: the one release a page reports as one.
            page.send("pointerup", { ...at, button: 2, buttons: 0 });
            expect(told(listener.sample())).toMatchObject({
              down: [],
              pressed: [],
              released: ["Pointer2"],
            });
            // The release of the last button lets go of every one: of one
            // whose own move the page never sent, too.
            canvas.send("pointerdown", { ...at, button: 0, buttons: 1 });
            page.send("pointerup", { ...at, button: 2, buttons: 0 });
            expect(told(listener.sample())).toMatchObject({
              down: [],
              released: ["Pointer0"],
            });
            // The middle button is the third bit of `buttons`, not the second.
            canvas.send("pointerdown", { ...at, button: 0, buttons: 1 });
            page.send("pointermove", { ...at, button: 1, buttons: 5 });
            expect(told(listener.sample()).down).toEqual([
              "Pointer0",
              "Pointer1",
            ]);
            // Let go of outside the window, the page hears of no release: the
            // next move, with nothing down, is how it is known.
            page.send("pointermove", { ...at, button: -1, buttons: 0 });
            expect(told(listener.sample())).toMatchObject({
              down: [],
              released: ["Pointer0", "Pointer1"],
            });
            // A button that went down somewhere else on the page is not one
            // the target hears of, however the pointer moves afterwards.
            page.send("pointermove", { ...at, button: -1, buttons: 1 });
            page.send("pointermove", { ...at, button: 2, buttons: 3 });
            expect(told(listener.sample()).down).toEqual([]);
            // An event that says nothing of what is down, as one made by hand
            // may, is still the press and the release of its own button.
            canvas.send("pointerdown", { ...at, button: 2, buttons: 0 });
            expect(told(listener.sample()).down).toEqual(["Pointer2"]);
            page.send("pointerup", { ...at, button: 2 });
            expect(told(listener.sample()).released).toEqual(["Pointer2"]);
          }).pipe(
            Effect.provide(
              Browser.layer({
                window: page,
                target: canvas,
                gamepads: () => [],
                sounds: false,
              })
            )
          )
        );
      })
  );

  it.effect(
    "measures the pointer from the corner of the page when given no target, and hears its presses there",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        yield* run(
          Effect.gen(function* () {
            const listener = yield* listen;
            expect(page.listening.get("pointerdown")).toBe(1);
            page.send("pointerdown", { button: 0, clientX: 12, clientY: 34 });
            expect(told(listener.sample())).toEqual({
              down: ["Pointer0"],
              pressed: ["Pointer0"],
              released: [],
              axes: { PointerX: 12, PointerY: 34 },
              moved: ["PointerX", "PointerY"],
            });
          }).pipe(
            Effect.provide(
              Browser.layer({ window: page, gamepads: () => [], sounds: false })
            )
          )
        );
        // A target that is no element is measured from where it is given.
        const bare = new EventTarget();
        yield* run(
          Effect.gen(function* () {
            const listener = yield* listen;
            bare.dispatchEvent(
              Object.assign(new globalThis.Event("pointerdown"), {
                button: 0,
                clientX: 5,
                clientY: 6,
              })
            );
            expect(told(listener.sample()).axes).toEqual({
              PointerX: 5,
              PointerY: 6,
            });
          }).pipe(
            Effect.provide(
              Browser.layer({ window: page, target: bare, gamepads: () => [] })
            )
          )
        );
      })
  );

  it.effect(
    "prevents what the keys it was told of usually do in the page, and no others",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        yield* run(
          Effect.gen(function* () {
            yield* listen;
            expect(page.send("keydown", { code: "Space", repeat: false })).toBe(
              true
            );
            expect(page.send("keydown", { code: "Space", repeat: true })).toBe(
              true
            );
            expect(page.send("keyup", { code: "Space" })).toBe(true);
            expect(page.send("keydown", { code: "KeyR", repeat: false })).toBe(
              false
            );
            expect(page.send("keyup", { code: "KeyR" })).toBe(false);
          }).pipe(
            Effect.provide(
              Browser.layer({
                window: page,
                preventDefault: ["Space"],
                gamepads: () => [],
              })
            )
          )
        );
        yield* run(
          Effect.gen(function* () {
            yield* listen;
            expect(page.send("keydown", { code: "Space", repeat: false })).toBe(
              false
            );
          }).pipe(
            Effect.provide(Browser.layer({ window: page, gamepads: () => [] }))
          )
        );
      })
  );

  it.effect(
    "does not hear a key whose code is no key's, and takes only keys' codes to prevent",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        yield* run(
          Effect.gen(function* () {
            const listener = yield* listen;
            // The empty code of a virtual keyboard, and a key the browser
            // could not name.
            page.send("keydown", { code: "", repeat: false });
            page.send("keydown", { code: "Unidentified", repeat: false });
            page.send("keydown", { code: "KeyQ", repeat: false });
            page.send("keyup", { code: "" });
            expect(told(listener.sample())).toEqual({
              down: ["KeyQ"],
              pressed: ["KeyQ"],
              released: [],
              axes: {},
              moved: [],
            });
          }).pipe(
            Effect.provide(Browser.layer({ window: page, gamepads: () => [] }))
          )
        );
        const spelt = Browser.layer({
          // @ts-expect-error a key's code spelt wrong
          preventDefault: ["Spcae"],
        });
        expect(spelt).toBeDefined();
      })
  );

  it.effect(
    "says once of each code it does not hear that it is not heard, and nothing of a key that has no code",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const logged: string[] = [];
        yield* run(
          Effect.gen(function* () {
            const listener = yield* listen;
            // Codes a browser sends that the specification does not list.
            page.send("keydown", { code: "BrightnessUp", repeat: false });
            page.send("keydown", { code: "BrightnessUp", repeat: true });
            page.send("keyup", { code: "BrightnessUp" });
            page.send("keydown", { code: "BrightnessUp", repeat: false });
            page.send("keyup", { code: "MediaRecord" });
            page.send("keydown", { code: "", repeat: false });
            page.send("keydown", { code: "Unidentified", repeat: false });
            page.send("keydown", { code: "KeyQ", repeat: false });
            expect(told(listener.sample()).down).toEqual(["KeyQ"]);
          }).pipe(
            Effect.provide(
              Layer.merge(
                Browser.layer({
                  window: page,
                  gamepads: () => [],
                  sounds: false,
                }),
                Logger.layer([
                  Logger.make((entry) => {
                    logged.push(`${entry.logLevel}: ${String(entry.message)}`);
                  }),
                ])
              )
            )
          )
        );
        const DROPPED = (code: string): string =>
          `Warn: The page sent a key whose code is "${code}", which is none of Input.KeyCode's, and it is not heard: no control and no Input.Keyboard can read it. Input.KeyCode is the UI Events specification's list, and a browser can send a code the list does not have yet. Report the code at https://github.com/lucasthevenet/arcadekit/issues, so that it is added. This is said once for each code.`;
        expect(logged).toEqual([
          DROPPED("BrightnessUp"),
          DROPPED("MediaRecord"),
        ]);
      })
  );

  it.effect("reads the gamepads when it is sampled", () =>
    Effect.gen(function* () {
      const page = new Listened();
      let pads: (Browser.GamepadLike | null)[] = [];
      let polls = 0;
      yield* run(
        Effect.gen(function* () {
          const listener = yield* listen;
          expect(polls).toBe(0);
          pads = [
            null,
            pad(1, [true, false], [0.504, -0.05, -1, 0.099, 0.15]),
            pad(2, [true], [1], false),
          ];
          expect(told(listener.sample())).toEqual({
            down: ["Pad1Button0"],
            pressed: ["Pad1Button0"],
            released: [],
            // Rounded to two decimals, and nothing within the dead zone,
            // which is a tenth unless told otherwise.
            axes: { Pad1Axis0: 0.5, Pad1Axis2: -1, Pad1Axis4: 0.15 },
            moved: ["Pad1Axis0", "Pad1Axis2", "Pad1Axis4"],
          });
          expect(polls).toBe(1);
          // Held still, and a stick that trembles: nothing happened.
          pads = [null, pad(1, [true, false], [0.5049, 0.02, -1, 0, 0.15])];
          expect(told(listener.sample())).toEqual({
            down: ["Pad1Button0"],
            pressed: [],
            released: [],
            axes: { Pad1Axis0: 0.5, Pad1Axis2: -1, Pad1Axis4: 0.15 },
            moved: [],
          });
          pads = [null, pad(1, [false, true], [0, 0, -1, 0, 0])];
          expect(told(listener.sample())).toEqual({
            down: ["Pad1Button1"],
            pressed: ["Pad1Button1"],
            released: ["Pad1Button0"],
            axes: { Pad1Axis0: 0, Pad1Axis2: -1, Pad1Axis4: 0 },
            moved: ["Pad1Axis0", "Pad1Axis4"],
          });
          // The page losing focus does not let go of a gamepad's buttons.
          page.send("keydown", { code: "KeyA", repeat: false });
          page.send("blur");
          expect(told(listener.sample())).toEqual({
            down: ["Pad1Button1"],
            pressed: ["KeyA"],
            released: ["KeyA"],
            axes: { Pad1Axis0: 0, Pad1Axis2: -1, Pad1Axis4: 0 },
            moved: [],
          });
          // Unplugged: it lets go of everything.
          pads = [];
          expect(told(listener.sample())).toEqual({
            down: [],
            pressed: [],
            released: ["Pad1Button1"],
            axes: { Pad1Axis0: 0, Pad1Axis2: 0, Pad1Axis4: 0 },
            moved: ["Pad1Axis2"],
          });
          expect(told(listener.sample()).released).toEqual([]);
        }).pipe(
          Effect.provide(
            Browser.layer({
              window: page,
              gamepads: () => {
                polls++;
                return pads;
              },
            })
          )
        )
      );
      // A dead zone of its own.
      pads = [pad(0, [], [0.3, 0.2])];
      yield* run(
        Effect.gen(function* () {
          expect(told((yield* listen).sample()).axes).toEqual({
            Pad0Axis0: 0.3,
          });
        }).pipe(
          Effect.provide(
            Browser.layer({
              window: page,
              deadzone: 0.25,
              gamepads: () => pads,
            })
          )
        )
      );
    })
  );

  it.effect(
    "lasts as long as the app, whatever its layer is provided to, and refuses to be read once the app is closed",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        // Provided to the one line that makes the app, in a scope that ends
        // with it, and heard after it.
        const app = yield* Effect.scoped(
          App.make(App.define({ plugins: [Flying] })).pipe(
            Seed.withSeed(0),
            Effect.provide(
              Browser.layer({ window: page, gamepads: () => [], sounds: false })
            )
          )
        );
        expect(page.total).toBe(8);
        page.send("keydown", { code: "Space", repeat: false });
        page.send("keyup", { code: "Space" });
        yield* app.input();
        yield* app.tick(0.1);
        expect((yield* ship(app)).shots).toBe(1);
        // Closed, nobody is listening, and a read says so.
        yield* app.close;
        expect(page.total).toBe(0);
        expect(yield* thrown(app.input())).toThrow(DEVICES_LET_GO);
      })
  );

  it.effect(
    "listens to nothing when its layer is built, and says so when read after the scope it was listened to in has closed",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const layer = Browser.layer({
          window: page,
          gamepads: () => [],
          sounds: false,
        });
        const listener = yield* run(
          Effect.gen(function* () {
            // A layer listens to nothing: listening to the devices does.
            yield* Layer.build(layer);
            expect(page.total).toBe(0);
            const listener = yield* listen.pipe(Effect.provide(layer));
            expect(page.total).toBe(8);
            return listener;
          })
        );
        expect(page.total).toBe(0);
        expect(() => listener.sample()).toThrow(DEVICES_LET_GO);
      })
  );

  it.effect(
    "is heard by each app for itself, as two apps of one page are",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const [one, two] = yield* Effect.gen(function* () {
          const one = yield* App.make(App.define({ plugins: [Flying] })).pipe(
            Seed.withSeed(0)
          );
          const two = yield* App.make(App.define({ plugins: [Flying] })).pipe(
            Seed.withSeed(0)
          );
          expect(page.total).toBe(16);
          page.send("keydown", { code: "Space", repeat: false });
          page.send("keyup", { code: "Space" });
          yield* one.input();
          yield* one.tick(0.1);
          yield* two.input();
          yield* two.tick(0.1);
          expect((yield* ship(one)).shots).toBe(1);
          expect((yield* ship(two)).shots).toBe(1);
          return [one, two] as const;
        }).pipe(
          Effect.provide(
            Browser.layer({ window: page, gamepads: () => [], sounds: false })
          )
        );
        // One goes, and the other still hears the page.
        yield* one.close;
        expect(page.total).toBe(8);
        page.send("keydown", { code: "Space", repeat: false });
        yield* two.input();
        yield* two.tick(0.1);
        expect((yield* ship(two)).shots).toBe(2);
        expect(yield* thrown(one.input())).toThrow(DEVICES_LET_GO);
        yield* two.close;
        expect(page.total).toBe(0);
      })
  );

  it.effect("drives a game through an app, end to end", () =>
    Effect.gen(function* () {
      const page = new Listened();
      yield* run(
        Effect.gen(function* () {
          const app = yield* App.make(App.define({ plugins: [Flying] })).pipe(
            Seed.withSeed(0)
          );
          const step = Driver.fixedStep(app, { hz: 10 });
          page.send("keydown", { code: "ArrowRight", repeat: false });
          yield* step(0.1);
          yield* step(0.1);
          page.send("keyup", { code: "ArrowRight" });
          page.send("keydown", { code: "Space", repeat: false });
          page.send("keyup", { code: "Space" });
          yield* step(0.1);
          expect((yield* ship(app)).x).toBeCloseTo(2, 5);
          expect((yield* ship(app)).shots).toBe(1);
        }).pipe(
          Effect.provide(Browser.layer({ window: page, gamepads: () => [] }))
        )
      );
    })
  );

  it.effect(
    "sums how far the pointer moved, and the wheel turned over the target, since the last sample",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const canvas = new Listened();
        yield* run(
          Effect.gen(function* () {
            const listener = yield* listen;
            const at = { clientX: 0, clientY: 0 };
            page.send("pointermove", { ...at, movementX: 3, movementY: -2 });
            page.send("pointermove", { ...at, movementX: 4, movementY: 1 });
            // A turn in pixels, then one in lines of 40 pixels.
            canvas.send("wheel", { deltaY: 100, deltaMode: 0 });
            canvas.send("wheel", { deltaY: 3, deltaMode: 1 });
            expect(told(listener.sample()).axes).toEqual({
              PointerDeltaX: 7,
              PointerDeltaY: -1,
              PointerWheel: 220,
            });
            // Nothing moved since: each is back at 0.
            const still = told(listener.sample());
            expect(still.axes).toEqual({
              PointerDeltaX: 0,
              PointerDeltaY: 0,
              PointerWheel: 0,
            });
            expect(still.moved).toEqual([
              "PointerDeltaX",
              "PointerDeltaY",
              "PointerWheel",
            ]);
            // A page of 800 pixels up. A wheel turned over the page, away
            // from the target, is not heard.
            canvas.send("wheel", { deltaY: -1, deltaMode: 2 });
            page.send("wheel", { deltaY: 100, deltaMode: 0 });
            expect(told(listener.sample()).axes).toEqual({
              PointerDeltaX: 0,
              PointerDeltaY: 0,
              PointerWheel: -800,
            });
          }).pipe(
            Effect.provide(
              Browser.layer({
                window: page,
                target: canvas,
                gamepads: () => [],
                sounds: false,
              })
            )
          )
        );
        expect(page.total).toBe(0);
        expect(canvas.total).toBe(0);
      })
  );

  it.effect(
    "follows the pointer's lock, and with pointerLock locks it on a press on the target until the app is closed",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        // Where a page says the pointer is locked, and tells of a change.
        const document = Object.assign(new Listened(), {
          pointerLockElement: null as unknown,
          exitPointerLock: () => lockTo(null),
        });
        const lockTo = (element: unknown): void => {
          document.pointerLockElement = element;
          document.send("pointerlockchange");
        };
        vi.stubGlobal("document", document);
        let asked = 0;
        let refused = false;
        const canvas = Object.assign(new Listened(), {
          requestPointerLock: (): Promise<void> => {
            asked += 1;
            if (refused) {
              return Promise.reject(
                new Error("The user has exited the lock before this request.")
              );
            }
            lockTo(canvas);
            return Promise.resolve();
          },
        });
        const press = { clientX: 0, clientY: 0, button: 0, buttons: 1 };
        const letGo = { clientX: 0, clientY: 0, button: 0, buttons: 0 };
        yield* run(
          Effect.gen(function* () {
            const listener = yield* listen;
            expect(document.listening.get("pointerlockchange")).toBe(1);
            expect(told(listener.sample()).axes).toEqual({});
            // A press on the target locks the pointer there.
            canvas.send("pointerdown", press);
            expect(told(listener.sample())).toMatchObject({
              pressed: ["Pointer0"],
              axes: { PointerLocked: 1 },
            });
            page.send("pointerup", letGo);
            // Locked, a press asks for nothing.
            canvas.send("pointerdown", press);
            page.send("pointerup", letGo);
            expect(asked).toBe(1);
            // Escape lets go of it.
            lockTo(null);
            const freed = told(listener.sample());
            expect(freed.axes).toEqual({ PointerLocked: 0 });
            expect(freed.moved).toEqual(["PointerLocked"]);
            // A browser may refuse, and the pointer stays as it is.
            refused = true;
            canvas.send("pointerdown", press);
            page.send("pointerup", letGo);
            yield* Effect.promise(settle);
            expect(asked).toBe(2);
            expect(told(listener.sample()).axes).toEqual({ PointerLocked: 0 });
            refused = false;
            canvas.send("pointerdown", press);
            expect(told(listener.sample()).axes).toEqual({ PointerLocked: 1 });
          }).pipe(
            Effect.provide(
              Browser.layer({
                window: page,
                target: canvas,
                pointerLock: true,
                gamepads: () => [],
                sounds: false,
              })
            )
          )
        );
        // Closed, it lets go of the lock it took, and of the document.
        expect(document.pointerLockElement).toBe(null);
        expect(document.total).toBe(0);

        // Without pointerLock, a press asks for nothing. A lock the game took
        // itself is heard from the first sample, and kept when it closes.
        lockTo(page);
        yield* run(
          Effect.gen(function* () {
            const listener = yield* listen;
            expect(told(listener.sample()).axes).toEqual({ PointerLocked: 1 });
            lockTo(null);
            canvas.send("pointerdown", press);
            expect(told(listener.sample()).axes).toEqual({ PointerLocked: 0 });
            lockTo(page);
          }).pipe(
            Effect.provide(
              Browser.layer({
                window: page,
                target: canvas,
                gamepads: () => [],
                sounds: false,
              })
            )
          )
        );
        expect(asked).toBe(3);
        expect(document.pointerLockElement).toBe(page);
      })
  );

  it.effect(
    "gives a tick how far the pointer moved and the wheel turned since the tick before, and whether it is locked",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const document = Object.assign(new Listened(), {
          pointerLockElement: null as unknown,
        });
        vi.stubGlobal("document", document);
        const seen: unknown[] = [];
        const Look = System.tick("Look", function* () {
          const { deltaX, deltaY, wheel, locked } = yield* Input.Pointer;
          seen.push({ deltaX, deltaY, wheel, locked });
        });
        yield* run(
          Effect.gen(function* () {
            const app = yield* App.make(
              App.define({ plugins: [Input.plugin], systems: [Look] })
            ).pipe(Seed.withSeed(0));
            const at = { clientX: 0, clientY: 0 };
            document.pointerLockElement = page;
            document.send("pointerlockchange");
            page.send("pointermove", { ...at, movementX: 5, movementY: 2 });
            page.send("pointermove", { ...at, movementX: -1, movementY: 2 });
            page.send("wheel", { deltaY: 2, deltaMode: 1 });
            yield* app.input();
            yield* app.tick(0.1);
            // Nothing moved since the tick before.
            yield* app.input();
            yield* app.tick(0.1);
            document.pointerLockElement = null;
            document.send("pointerlockchange");
            yield* app.input();
            yield* app.tick(0.1);
          }).pipe(
            Effect.provide(
              Browser.layer({ window: page, gamepads: () => [], sounds: false })
            )
          )
        );
        expect(seen).toEqual([
          { deltaX: 4, deltaY: 4, wheel: 80, locked: true },
          { deltaX: 0, deltaY: 0, wheel: 0, locked: true },
          { deltaX: 0, deltaY: 0, wheel: 0, locked: false },
        ]);
      })
  );

  it.effect(
    "keeps each finger on the target in a slot of its own, with its place and how far it moved since the last sample",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const canvas = new Listened();
        canvas.box = { left: 100, top: 0 };
        const finger = (
          pointerId: number,
          clientX: number,
          clientY: number
        ) => ({
          pointerType: "touch",
          pointerId,
          button: 0,
          buttons: 1,
          clientX,
          clientY,
        });
        /** The fingers' axes of a sample. */
        const fingers = (devices: Input.Sample) =>
          Object.fromEntries(
            Array.from(devices.axes).filter(([code]) =>
              code.startsWith("Touch")
            )
          );
        yield* run(
          Effect.gen(function* () {
            const listener = yield* listen;
            // Two fingers at once: the first takes slot 0, the next slot 1.
            canvas.send("pointerdown", finger(7, 110, 50));
            canvas.send("pointerdown", finger(9, 500, 60));
            page.send("pointermove", finger(7, 130, 40));
            page.send("pointermove", finger(9, 480, 60));
            page.send("pointermove", finger(9, 470, 65));
            const both = listener.sample();
            expect(told(both).pressed).toEqual([
              "Pointer0",
              "Touch0",
              "Touch1",
            ]);
            expect(fingers(both)).toEqual({
              Touch0X: 30,
              Touch0Y: 40,
              Touch0DeltaX: 20,
              Touch0DeltaY: -10,
              Touch1X: 370,
              Touch1Y: 65,
              Touch1DeltaX: -30,
              Touch1DeltaY: 5,
            });
            // The first is lifted, and the second keeps its slot.
            page.send("pointerup", { ...finger(7, 130, 40), buttons: 0 });
            const lifted = told(listener.sample());
            expect(lifted.released).toContain("Touch0");
            expect(lifted.down).toEqual(["Touch1"]);
            expect(lifted.axes).toMatchObject({
              Touch0DeltaX: 0,
              Touch1DeltaX: 0,
            });
            // The next finger takes the lowest slot free, and has moved only
            // as far as it went itself.
            canvas.send("pointerdown", finger(11, 200, 10));
            page.send("pointermove", finger(11, 205, 10));
            const next = listener.sample();
            expect(told(next).pressed).toContain("Touch0");
            expect(fingers(next)).toMatchObject({
              Touch0X: 105,
              Touch0Y: 10,
              Touch0DeltaX: 5,
              Touch0DeltaY: 0,
            });
            // A finger the browser takes for itself, as for a scroll, is
            // lifted, and the page losing focus lifts every one.
            page.send("pointercancel", finger(9, 470, 65));
            expect(told(listener.sample()).released).toContain("Touch1");
            page.send("blur");
            expect(told(listener.sample()).released).toContain("Touch0");
            // A mouse is no finger.
            canvas.send("pointerdown", {
              ...finger(1, 150, 10),
              pointerType: "mouse",
            });
            expect(told(listener.sample()).pressed).toEqual(["Pointer0"]);
          }).pipe(
            Effect.provide(
              Browser.layer({
                window: page,
                target: canvas,
                gamepads: () => [],
                sounds: false,
              })
            )
          )
        );
        expect(page.total).toBe(0);
        expect(canvas.total).toBe(0);
      })
  );

  it.effect(
    "gives a tick two fingers at once, a stick and a look, each by its slot",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const seen: unknown[] = [];
        const views = new Set<Input.TouchView>();
        const Steer = System.tick("Steer", function* () {
          const pointer = yield* Input.Pointer;
          const [stick, look] = [pointer.touch(0), pointer.touch(1)];
          views.add(look);
          seen.push({
            stick: [stick.held, stick.pressed, stick.x, stick.y],
            look: [look.held, look.released, look.deltaX, look.deltaY],
          });
        });
        yield* run(
          Effect.gen(function* () {
            const app = yield* App.make(
              App.define({ plugins: [Input.plugin], systems: [Steer] })
            ).pipe(Seed.withSeed(0));
            const finger = (pointerId: number, clientX: number) => ({
              pointerType: "touch",
              pointerId,
              button: 0,
              buttons: 1,
              clientX,
              clientY: 300,
            });
            page.send("pointerdown", finger(4, 60));
            page.send("pointerdown", finger(5, 600));
            page.send("pointermove", finger(5, 640));
            yield* app.input();
            yield* app.tick(0.1);
            page.send("pointermove", finger(5, 610));
            page.send("pointerup", { ...finger(5, 610), buttons: 0 });
            yield* app.input();
            yield* app.tick(0.1);
          }).pipe(
            Effect.provide(
              Browser.layer({ window: page, gamepads: () => [], sounds: false })
            )
          )
        );
        expect(seen).toEqual([
          { stick: [true, true, 60, 300], look: [true, false, 40, 0] },
          { stick: [true, false, 60, 300], look: [false, true, -30, 0] },
        ]);
        // Each slot is read through one view, made once.
        expect(views.size).toBe(1);
      })
  );
});

describe("Browser.presses", () => {
  it.effect(
    "hands each press of a button once in a frame, with no app, and none of one held before it started",
    () =>
      Effect.gen(function* () {
        const source = Input.makeManualSource();
        const display = Driver.makeManualDisplay();
        const Down = Input.button("menu/Down", [
          "ArrowDown",
          Input.padButton(0, 13),
        ]);
        const Pick = Input.button("menu/Pick", ["Enter"]);
        // Held from the screen before.
        source.press("Enter");
        const heard: string[] = [];
        const reading = yield* Effect.forkChild(
          Stream.runForEach(Browser.presses([Down, Pick]), (button) =>
            Effect.sync(() => {
              heard.push(button.name);
            })
          ).pipe(
            Effect.provide(
              Layer.mergeAll(Input.layer(source), Driver.layer(display))
            )
          ),
          { startImmediately: true }
        );
        const frame = Effect.fnUntraced(function* (now: number) {
          display.frame(now);
          yield* Effect.yieldNow;
        });
        expect(display.pending).toBe(1);
        yield* frame(0);
        expect(heard).toEqual([]);
        // Both of Down's codes in one frame, and a key no button has.
        source.press("ArrowDown");
        source.press(Input.padButton(0, 13));
        source.tap("KeyQ");
        yield* frame(16);
        expect(heard).toEqual(["menu/Down"]);
        // Enter counts once it is let go and pressed again.
        source.release("Enter");
        yield* frame(32);
        source.press("Enter");
        yield* frame(48);
        expect(heard).toEqual(["menu/Down", "menu/Pick"]);
        // Ended, it asks for no frame.
        yield* Fiber.interrupt(reading);
        expect(display.pending).toBe(0);
      })
  );
});

describe("a picture", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.effect(
    "is an ImageBitmap, closed when the scope it was loaded in closes",
    () =>
      Effect.gen(function* () {
        const closed: number[] = [];
        const given: number[] = [];
        vi.stubGlobal("createImageBitmap", async (blob: Blob) => {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          given.push(bytes.length);
          return { width: bytes[0], close: () => closed.push(bytes.length) };
        });
        const Art = Assets.bundle("br/Art", {
          one: Browser.image("/forest.png"),
          two: Browser.image("/cave.png"),
        });
        const scope = Scope.makeUnsafe();
        const loaded = yield* Assets.load(Art).pipe(
          Scope.provide(scope),
          Effect.provide(Assets.layer(Assets.makeMemory(files)))
        );
        expect(loaded.one.width).toBe(1);
        expect(loaded.two.width).toBe(4);
        expect(given.toSorted((a, b) => a - b)).toEqual([2, 3]);
        expect(closed).toEqual([]);
        yield* Scope.close(scope, Exit.void);
        expect(closed.toSorted((a, b) => a - b)).toEqual([2, 3]);

        // Where there is no such thing, or the bytes are no picture, it fails.
        vi.stubGlobal("createImageBitmap", () =>
          Promise.reject(new Error("The source image could not be decoded."))
        );
        const exit = yield* Effect.exit(Effect.scoped(Assets.load(Art))).pipe(
          Effect.provide(Assets.layer(Assets.makeMemory(files)))
        );
        const error = Option.getOrThrow(Exit.findErrorOption(exit));
        expect(error).toBeInstanceOf(Assets.Failed);
        expect(error.message).toBe(
          "It could not be made a picture: The source image could not be decoded."
        );
      })
  );
});

describe("Browser.layer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.effect(
    "is the page's display and its devices together, for as long as it is provided",
    () =>
      Effect.gen(function* () {
        const page = makePage();
        let made: App.Any | undefined;
        const fiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.gen(function* () {
              const run = yield* Driver.start(
                App.define({ plugins: [Flying] }),
                { hz: 60 }
              ).pipe(Seed.withSeed(0));
              made = run.app;
              return yield* run.join;
            })
          ).pipe(Effect.provide(Browser.layer({ gamepads: () => [] }))),
          { startImmediately: true }
        );
        // The frame loop asks the page for its frames, and watches its tab.
        expect(page.requested.size).toBe(1);
        expect(page.visibility.size).toBe(1);
        // The keyboard and the pointer are listened to on the window. A game
        // with no sound opens none, and waits for no touch.
        expect(page.window.total).toBe(8);
        page.repaint(0);
        page.window.send("keydown", { code: "ArrowRight", repeat: false });
        page.repaint(1000 / 60);
        page.repaint(2000 / 60);
        expect(made!.time.tick).toBe(2);
        expect((yield* ship(made!)).x).toBeCloseTo(20 / 60, 5);
        yield* Fiber.interrupt(fiber);
        expect(page.requested.size).toBe(0);
        expect(page.visibility.size).toBe(0);
        expect(page.window.total).toBe(0);
      })
  );

  it.effect(
    "reads an asset's path against the document's base, as fetch does, and keeps a loader of the game's own",
    () =>
      Effect.gen(function* () {
        makePage();
        // The page is at /play/, and its <base href> says its files are at /v2/.
        vi.stubGlobal("location", new URL("https://game.test/play/"));
        vi.stubGlobal("document", {
          visibilityState: "visible",
          addEventListener() {},
          removeEventListener() {},
          baseURI: "https://game.test/v2/",
        });
        const asked: string[] = [];
        vi.stubGlobal("fetch", (url: URL) => {
          asked.push(url.href);
          return Promise.resolve(new Response("fetched"));
        });
        const notes = Effect.scoped(
          Assets.load(
            Assets.bundle("br/Notes", {
              level: Assets.text("levels/one.txt"),
              rooted: Assets.text("/rooted.txt"),
              far: Assets.text("https://cdn.test/far.txt"),
            })
          )
        );
        const loaded = yield* notes.pipe(
          Effect.provide(Browser.layer({ gamepads: () => [], sounds: false }))
        );
        expect(loaded).toEqual({
          level: "fetched",
          rooted: "fetched",
          far: "fetched",
        });
        expect(asked.toSorted()).toEqual([
          "https://cdn.test/far.txt",
          "https://game.test/rooted.txt",
          "https://game.test/v2/levels/one.txt",
        ]);
        // Files of a test's own, around the page's layer, are what is read.
        asked.length = 0;
        const own = yield* notes.pipe(
          Effect.provide(
            Layer.provide(
              Browser.layer({ gamepads: () => [], sounds: false }),
              Assets.layer(
                Assets.makeMemory({
                  "levels/one.txt": "mine",
                  "/rooted.txt": "mine",
                  "https://cdn.test/far.txt": "mine",
                })
              )
            )
          )
        );
        expect(own).toEqual({ level: "mine", rooted: "mine", far: "mine" });
        expect(asked).toEqual([]);
      })
  );
});

/**
 * Stand-ins for the workers a page makes from a script in a Blob URL. Each
 * runs its script, and `fire` fires the timer the script set.
 */
const makeWorkers = () => {
  const scripts = new Map<string, string>();
  const revoked: string[] = [];
  vi.stubGlobal(
    "Blob",
    class {
      constructor(readonly parts: string[]) {}
    }
  );
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    const url = `blob:page/${scripts.size}`;
    scripts.set(url, (blob as unknown as { parts: string[] }).parts.join(""));
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    revoked.push(url);
  });
  class Worker {
    onmessage: (() => void) | null = null;
    terminated = false;
    /** The period of the script's timer, while one is set. */
    every: number | undefined;
    private timer: (() => void) | undefined;
    private readonly receive: (event: { data: unknown }) => void;
    constructor(readonly url: string) {
      // The script, with the worker's own postMessage and timer.
      // oxlint-disable-next-line no-implied-eval -- it runs the page's worker script, as a worker would.
      this.receive = new Function(
        "postMessage",
        "setInterval",
        "clearInterval",
        `let onmessage;${scripts.get(url)};return onmessage;`
      )(
        () => this.onmessage?.(),
        (tick: () => void, every: number) => {
          this.timer = tick;
          this.every = every;
        },
        () => {
          this.timer = undefined;
          this.every = undefined;
        }
      );
      made.push(this);
    }
    postMessage(data: unknown): void {
      if (!this.terminated) {
        this.receive({ data });
      }
    }
    terminate(): void {
      this.terminated = true;
      this.timer = undefined;
    }
    fire(): void {
      this.timer?.();
    }
  }
  const made: Worker[] = [];
  vi.stubGlobal("Worker", Worker);
  return { made, scripts, revoked };
};

/**
 * Stand-ins for the page's message channels, whose messages wait until the
 * test delivers them.
 */
const makeChannels = () => {
  let posted: (() => void)[] = [];
  vi.stubGlobal(
    "MessageChannel",
    class {
      readonly port1 = {
        onmessage: null as (() => void) | null,
        closed: false,
        close(): void {
          this.closed = true;
        },
      };
      readonly port2 = {
        postMessage: (): void => {
          posted.push(() => {
            if (!this.port1.closed) {
              this.port1.onmessage?.();
            }
          });
        },
      };
    }
  );
  return {
    /** Delivers every message posted, and those posted meanwhile. */
    flush(): void {
      while (posted.length > 0) {
        const due = posted;
        posted = [];
        for (const deliver of due) {
          deliver();
        }
      }
    },
  };
};

/** A WebSocket that a test opens and speaks through by hand. */
class StubSocket implements Socket.WebSocketLike {
  readyState = 0;
  readonly sent: (string | Uint8Array)[] = [];
  private readonly listeners = new Map<
    string,
    Set<(event: Socket.WebSocketEvent) => void>
  >();
  addEventListener(
    type: string,
    listener: (event: Socket.WebSocketEvent) => void
  ): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(
    type: string,
    listener: (event: Socket.WebSocketEvent) => void
  ): void {
    this.listeners.get(type)?.delete(listener);
  }
  private emit(type: string, event: Socket.WebSocketEvent): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
  open(): void {
    this.readyState = 1;
    this.emit("open", {});
  }
  say(data: Uint8Array): void {
    this.emit("message", { data });
  }
  close(): void {
    this.readyState = 3;
  }
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
}

describe("a page that plays on while it is hidden", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const options = {
    gamepads: () => [],
    sounds: false,
    whenHidden: "play",
  } as const;

  it.effect(
    "draws on each repaint while shown, on a worker's timer while hidden, and never says it is hidden",
    () =>
      Effect.gen(function* () {
        const page = makePage();
        const workers = makeWorkers();
        let now = 0;
        vi.spyOn(performance, "now").mockImplementation(() => now);
        let made: App.Any | undefined;
        let display: Driver.DisplayShape | undefined;
        const fiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.gen(function* () {
              const run = yield* Driver.start(
                App.define({ plugins: [Flying] }),
                { hz: 60 }
              ).pipe(Seed.withSeed(0));
              made = run.app;
              display = yield* Driver.Display;
              return yield* Effect.never;
            })
          ).pipe(Effect.provide(Browser.layer(options))),
          { startImmediately: true }
        );
        const [worker] = workers.made;
        // Shown: a frame is due on each repaint, and the timer is off.
        page.repaint(0);
        page.repaint(1000 / 60);
        expect(made!.time.tick).toBe(1);
        expect(worker!.every).toBeUndefined();
        // Hidden: the page paints nothing, and the timer calls the frames,
        // 60 a second.
        page.hide();
        expect(display!.hidden()).toBe(false);
        expect(worker!.every).toBe(1000 / 60);
        now = 2000 / 60;
        worker!.fire();
        now = 3000 / 60;
        worker!.fire();
        expect(made!.time.tick).toBe(3);
        // Shown again: the repaints call the frames, and the timer stops.
        page.show();
        expect(worker!.every).toBeUndefined();
        page.repaint(4000 / 60);
        expect(made!.time.tick).toBe(4);
        yield* Fiber.interrupt(fiber);
        // The worker is stopped, its script let go, and nothing is asked of
        // the page.
        expect(workers.made).toHaveLength(1);
        expect(worker!.terminated).toBe(true);
        expect(workers.revoked).toEqual([worker!.url]);
        expect(page.requested.size).toBe(0);
        expect(page.visibility.size).toBe(0);
      })
  );

  it.effect(
    "tells the other peers each tick, and hears them, over a WebSocket while hidden",
    () =>
      Effect.gen(function* () {
        const page = makePage();
        page.hide();
        const workers = makeWorkers();
        const channels = makeChannels();
        let now = 0;
        vi.spyOn(performance, "now").mockImplementation(() => now);
        const sockets: StubSocket[] = [];
        let online: { readonly confirmed: number } | undefined;
        const fiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.gen(function* () {
              const run = yield* Driver.start(
                Effect.flatMap(
                  Session.make(App.define({ plugins: [Flying] }), {
                    me: "ada",
                    others: ["grace"],
                    hz: 60,
                  }).pipe(Seed.withSeed(1)),
                  Transport.connect
                )
              ).pipe(Seed.withSeed(0));
              online = run.app;
              return yield* Effect.never;
            })
          ).pipe(
            Effect.provide(
              Transport.layerWebSocket("wss://relay.test/rooms/blue/ada")
            ),
            Effect.provideService(Socket.WebSocketConstructor, () => {
              const made = new StubSocket();
              sockets.push(made);
              return made;
            }),
            Effect.provide(Browser.layer(options))
          ),
          { startImmediately: true }
        );
        // Dialed in the page's next tasks, as everything below.
        channels.flush();
        expect(sockets).toHaveLength(1);
        const [socket] = sockets;
        socket!.open();
        channels.flush();
        const [worker] = workers.made;
        // The first frame runs no tick.
        worker!.fire();
        channels.flush();
        // The ticks of the messages sent, which go as bytes.
        const told = () =>
          socket!.sent
            .filter((sent): sent is Uint8Array => typeof sent !== "string")
            .map((bytes) => unwrap(Net.Message.decode(bytes)).tick);
        for (let tick = 0; tick < 3; tick++) {
          socket!.say(
            yield* Net.Message.encode({ from: "grace", tick, actions: [] })
          );
          channels.flush();
          now += 1000 / 60;
          worker!.fire();
          channels.flush();
          // On the socket as soon as the page's tasks have run, with no
          // timer of the page's, which a hidden page fires once a second.
          expect(told()).toEqual(
            Array.from({ length: tick + 1 }, (_, at) => at)
          );
          expect(online!.confirmed).toBe(tick + 1);
        }
        // Shown, the page's tasks are timers again, which the test waits for.
        page.show();
        yield* Fiber.interrupt(fiber);
        expect(worker!.terminated).toBe(true);
      })
  );
});

/** A page's local storage, which outlives a visit to the page: a reload keeps it. */
const makeStorage = () => {
  const items = new Map<string, string>();
  let full = false;
  return {
    items,
    fill: () => {
      full = true;
    },
    storage: {
      get length() {
        return items.size;
      },
      key: (index: number) => [...items.keys()][index] ?? null,
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (full) {
          throw new Error("The quota has been exceeded.");
        }
        items.set(key, value);
      },
      removeItem: (key: string) => {
        items.delete(key);
      },
    },
  };
};

describe("what a page keeps beyond a visit", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.effect(
    "is a game's saves and settings, in its local storage under its name, through a reload",
    () =>
      Effect.gen(function* () {
        const page = makeStorage();
        vi.stubGlobal("localStorage", page.storage);
        const Volume = Setting.define("br/Volume", Schema.Number, 1);
        const app = yield* App.make(App.define({ plugins: [Flying] })).pipe(
          Seed.withSeed(0)
        );
        yield* app.tick(1 / 60);
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        const hash = (yield* app.read(World)).hash();

        // A visit: it saves to a slot, and sets the volume.
        const visit = <A, E>(
          effect: Effect.Effect<A, E, Save.Store | Setting.Store>
        ) =>
          effect.pipe(
            Effect.provide(
              Layer.merge(
                Save.layer(Browser.saves("mine")),
                Setting.layer(Browser.settings("mine"))
              )
            )
          );
        yield* visit(
          Effect.gen(function* () {
            yield* Save.write("slot2", save);
            yield* Setting.set(Volume, 0.5);
          })
        );
        expect([...page.items.keys()].toSorted()).toEqual([
          "mine/save/slot2",
          "mine/setting/br/Volume",
        ]);
        expect(page.items.get("mine/setting/br/Volume")).toBe("0.5");

        // The next, after a reload: what the first kept is there.
        const kept = yield* visit(
          Effect.gen(function* () {
            return {
              slots: yield* (yield* Save.Store).slots,
              save: yield* Save.read("slot2"),
              volume: yield* Setting.get(Volume),
            };
          })
        );
        expect(kept.slots).toEqual(["slot2"]);
        expect(kept.volume).toBe(0.5);
        yield* app.tick(1 / 60);
        yield* Save.load(app, Option.getOrThrow(kept.save));
        expect((yield* app.read(World)).hash()).toBe(hash);

        // Another game of the same site keeps its own.
        expect(
          yield* Effect.provide(
            Effect.gen(function* () {
              return {
                slots: yield* (yield* Save.Store).slots,
                volume: yield* Setting.get(Volume),
              };
            }),
            Layer.merge(
              Save.layer(Browser.saves("theirs")),
              Setting.layer(Browser.settings("theirs"))
            )
          )
        ).toEqual({ slots: [], volume: 1 });
      })
  );

  it.effect(
    "fails to keep what a full storage refuses, and says where it was to go",
    () =>
      Effect.gen(function* () {
        const page = makeStorage();
        vi.stubGlobal("localStorage", page.storage);
        page.fill();
        const Volume = Setting.define("br/Loudness", Schema.Number, 1);
        const app = yield* App.make(App.define({ plugins: [Flying] })).pipe(
          Seed.withSeed(0)
        );
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        const written = yield* Effect.flip(
          Save.write("auto", save).pipe(
            Effect.provide(Save.layer(Browser.saves("mine")))
          )
        );
        expect(written).toEqual(
          new Save.StoreFailed({
            slot: "auto",
            message:
              'The page\'s storage could not keep the slot "auto": The quota has been exceeded.',
          })
        );
        const set = yield* Effect.flip(
          Setting.set(Volume, 0.2).pipe(
            Effect.provide(Setting.layer(Browser.settings("mine")))
          )
        );
        expect(set).toEqual(
          new Setting.StoreFailed({
            key: "br/Loudness",
            message:
              'The page\'s storage could not keep the setting "br/Loudness": The quota has been exceeded.',
          })
        );
        expect(
          yield* Effect.provide(
            Setting.get(Volume),
            Setting.layer(Browser.settings("mine"))
          )
        ).toBe(1);
        // What isn't a save's text is refused as one.
        page.items.set("mine/save/bad", "%%%");
        const bad = yield* Effect.flip(
          Save.read("bad").pipe(
            Effect.provide(Save.layer(Browser.saves("mine")))
          )
        );
        expect(bad).toEqual(
          new Save.StoreFailed({
            slot: "bad",
            message:
              'The page\'s storage could not read the slot "bad": what it holds is not the base64 text of a save',
          })
        );
      })
  );

  it.effect(
    "updates a setting over what another tab kept since the first read, and reads past memory with no cache",
    () =>
      Effect.gen(function* () {
        const page = makeStorage();
        vi.stubGlobal("localStorage", page.storage);
        const Best = Setting.define(
          "br/Best",
          Schema.Record(Schema.String, Schema.Number),
          {}
        );
        const tab = <A, E>(
          store: Setting.StoreShape,
          effect: Effect.Effect<A, E, Setting.Store>
        ) => Effect.provide(effect, Setting.layer(store));
        const one = Browser.settings("mine");
        const another = Browser.settings("mine");
        expect(yield* tab(one, Setting.get(Best))).toEqual({});
        yield* tab(another, Setting.set(Best, { knight: 3 }));
        // A read is from memory, as it was.
        expect(yield* tab(one, Setting.get(Best))).toEqual({});
        yield* tab(
          one,
          Setting.update(Best, (best) => ({ ...best, archer: 5 }))
        );
        expect(page.items.get("mine/setting/br/Best")).toBe(
          '{"knight":3,"archer":5}'
        );
        expect(yield* tab(one, Setting.get(Best))).toEqual({
          knight: 3,
          archer: 5,
        });
        // With no cache, a read is from the storage each time.
        const fresh = Browser.settings("mine", { cache: false });
        expect(yield* tab(fresh, Setting.get(Best))).toEqual({
          knight: 3,
          archer: 5,
        });
        yield* tab(another, Setting.set(Best, { knight: 4 }));
        expect(yield* tab(fresh, Setting.get(Best))).toEqual({ knight: 4 });
        yield* tab(
          fresh,
          Setting.update(Best, (best) => ({ ...best, archer: 6 }))
        );
        expect(page.items.get("mine/setting/br/Best")).toBe(
          '{"knight":4,"archer":6}'
        );
      })
  );

  it.effect(
    "keeps settings under a prefix given, so a record a game kept before is read, updated, and refused when it is no record",
    () =>
      Effect.gen(function* () {
        const page = makeStorage();
        vi.stubGlobal("localStorage", page.storage);
        page.items.set("mine/save", '{"knight":3}');
        page.items.set("theirs/save", "{ not json");
        const Best = Setting.define(
          "save",
          Schema.Record(Schema.String, Schema.Number),
          {}
        );
        const kept = Setting.layer(
          Browser.settings("mine", { prefix: "mine/" })
        );
        expect(yield* Effect.provide(Setting.get(Best), kept)).toEqual({
          knight: 3,
        });
        yield* Effect.provide(
          Setting.update(Best, (best) => ({ ...best, archer: 5 })),
          kept
        );
        expect(page.items.get("mine/save")).toBe('{"knight":3,"archer":5}');
        expect([...page.items.keys()].toSorted()).toEqual([
          "mine/save",
          "theirs/save",
        ]);
        // What isn't a record fails the update, and is left as it was.
        const refused = yield* Effect.flip(
          Effect.provide(
            Setting.update(Best, (best) => ({ ...best, archer: 5 })),
            Setting.layer(Browser.settings("theirs", { prefix: "theirs/" }))
          )
        );
        expect(refused).toBeInstanceOf(Setting.Invalid);
        expect(page.items.get("theirs/save")).toBe("{ not json");
      })
  );
});

describe("Browser.runMain", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.effect(
    "runs the game in the page, and interrupts it when the page goes away for good",
    () =>
      Effect.gen(function* () {
        const page = makePage();
        const log: string[] = [];
        const Sound = Plugin.make("Sound", {
          plugins: [Flying],
          layer: Layer.effectDiscard(
            Effect.acquireRelease(
              Effect.sync(() => log.push("sound opened")),
              () => Effect.sync(() => log.push("sound closed"))
            )
          ),
        });
        let made: App.Any | undefined;
        let ended: Exit.Exit<unknown, unknown> | undefined;
        Browser.runMain(
          Effect.scoped(
            Effect.gen(function* () {
              const run = yield* Driver.start(
                App.define({ plugins: [Sound] }),
                { hz: 60 }
              ).pipe(Seed.withSeed(0));
              made = run.app;
              return yield* run.join;
            })
          ),
          {
            gamepads: () => [],
            preventDefault: ["Space"],
            teardown: (exit, onExit) => {
              ended = exit;
              onExit(0);
            },
          }
        );
        expect(log).toEqual(["sound opened"]);
        expect(page.requested.size).toBe(1);
        // The page's devices, and the page going away.
        expect(page.window.total).toBe(9);
        expect(page.window.listening.get("pagehide")).toBe(1);
        page.repaint(0);
        page.window.send("keydown", { code: "ArrowLeft", repeat: false });
        expect(
          page.window.send("keydown", { code: "Space", repeat: false })
        ).toBe(true);
        page.repaint(1000 / 60);
        expect(yield* ship(made!)).toEqual({
          x: Math.fround(-10 / 60),
          shots: 1,
        });

        // Into the back/forward cache: the page may come back, so it goes on.
        page.window.send("pagehide", { persisted: true });
        yield* Effect.promise(() => settle());
        expect(ended).toBeUndefined();
        page.repaint(2000 / 60);
        expect(made!.time.tick).toBe(2);

        // Gone for good.
        page.window.send("pagehide", { persisted: false });
        yield* Effect.promise(() => settle());
        expect(ended !== undefined && Exit.isFailure(ended)).toBe(true);
        expect(
          Cause.hasInterruptsOnly(
            (ended as Exit.Failure<unknown, unknown>).cause
          )
        ).toBe(true);
        expect(log).toEqual(["sound opened", "sound closed"]);
        expect(page.requested.size).toBe(0);
        expect(page.visibility.size).toBe(0);
        expect(page.window.total).toBe(0);
        page.repaint(5000);
        expect(made!.time.tick).toBe(2);
      })
  );

  it("tells the other peers over a BroadcastChannel that this one left, before the page goes for good", async () => {
    const page = makePage();
    const posted: unknown[] = [];
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage: unknown = null;
        postMessage(data: unknown): void {
          posted.push(data);
        }
        close(): void {}
      }
    );
    Browser.runMain(
      Driver.run(
        Effect.flatMap(
          Session.make(App.define({ plugins: [Flying] }), {
            me: "ada",
            others: ["grace"],
            hz: 60,
          }).pipe(Seed.withSeed(1)),
          Transport.connect
        )
      ).pipe(
        Seed.withSeed(0),
        Effect.provide(Transport.layerBroadcastChannel("room", "ada"))
      ),
      { gamepads: () => [], teardown: (_, onExit) => onExit(0) }
    );
    await settle();
    page.repaint(0);
    expect(posted[0]).toBe(Net.Message.encodeNotice({ joined: "ada" }));
    expect(posted).not.toContain(Net.Message.encodeNotice({ left: "ada" }));
    page.window.send("pagehide", { persisted: false });
    // At once: the page may run nothing after it.
    expect(posted.at(-1)).toBe(Net.Message.encodeNotice({ left: "ada" }));
  });

  it("ends with what the game fails with, and takes only a game that needs nothing more", async () => {
    class NoCanvas extends Data.TaggedError("NoCanvas")<{}> {}
    const page = makePage();
    // What Effect's logger writes, wherever it writes it.
    const said: string[] = [];
    for (const method of ["log", "error", "warn", "info", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        said.push(args.map(String).join(" "));
      });
    }
    let ended: Exit.Exit<unknown, unknown> | undefined;
    Browser.runMain(Effect.fail(new NoCanvas()), {
      gamepads: () => [],
      disableErrorReporting: true,
      teardown: (exit, onExit) => {
        ended = exit;
        onExit(1);
      },
    });
    await settle();
    expect(ended !== undefined && Exit.isFailure(ended)).toBe(true);
    expect(
      Cause.squash((ended as Exit.Failure<unknown, unknown>).cause)
    ).toEqual(new NoCanvas());
    // Nothing of the page is held on to.
    expect(page.window.total).toBe(0);
    // Told not to report it, it said nothing. Otherwise it is reported.
    expect(said).toEqual([]);
    ended = undefined;
    Browser.runMain(Effect.fail(new NoCanvas()), {
      gamepads: () => [],
      teardown: (exit, onExit) => {
        ended = exit;
        onExit(1);
      },
    });
    await settle();
    expect(ended).toBeDefined();
    expect(said.join("\n")).toMatch(/NoCanvas/);
    vi.restoreAllMocks();

    const unprovided = Effect.flatMap(
      Effect.service(Assets.Store),
      () => Effect.never
    );
    // @ts-expect-error the game still needs a service
    void (() => Browser.runMain(unprovided));
  });
});

/** A game's one sound, as a sheet names it. */
const Coins = Sound.sheet("br/Coins", { coin: "/coin.wav" });

describe("a page's sound", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** What a source that plays over and over was asked, as the stand-in notes it. */
  interface Looped {
    readonly buffer: unknown;
    readonly into: unknown;
    /** What its volume was told, in order: set to, ramp to, or cancel, and when. */
    readonly levels: (readonly [string, ...number[]])[];
    /** When it was told to stop, if it was. */
    stopped: number | undefined;
    /** There, and true, while it is to play to its end and no further. */
    once?: true;
  }
  /** A stand-in for the page's audio, which notes what it is asked. */
  const makeAudio = () => {
    const destination = { name: "speakers" };
    interface Gain {
      readonly gain: {
        value: number;
        setValueAtTime(value: number, time: number): void;
        linearRampToValueAtTime(value: number, time: number): void;
        cancelScheduledValues(time: number): void;
      };
      readonly levels: (readonly [string, ...number[]])[];
      into: unknown;
      connect(to: unknown): unknown;
    }
    const audio = {
      destination,
      state: "running",
      /** The audio's own clock, which the test turns. */
      currentTime: 0,
      started: [] as {
        readonly buffer: unknown;
        readonly rate: number;
        readonly volume: number;
        readonly into: unknown;
      }[],
      /** Every source that was started as a channel's track. */
      loops: [] as Looped[],
      /** Ends each cue that was started, in the order they were, as its end would. */
      endings: [] as (() => void)[],
      resumed: 0,
      suspended: 0,
      closed: 0,
      /** What was streamed into it, each with the volume it plays at. */
      streams: [] as { readonly media: unknown; readonly gain: Gain }[],
      createMediaElementSource(media: unknown) {
        return {
          connect(to: unknown) {
            audio.streams.push({ media, gain: to as Gain });
            return to;
          },
        };
      },
      createBufferSource() {
        let gain: Gain | undefined;
        let looped: Looped | undefined;
        let loop = false;
        const source = {
          buffer: undefined as unknown,
          get loop(): boolean {
            return loop;
          },
          set loop(value: boolean) {
            loop = value;
            if (looped !== undefined) {
              if (value) {
                delete looped.once;
              } else {
                looped.once = true;
              }
            }
          },
          playbackRate: { value: 1 },
          onended: null as ((event: globalThis.Event) => unknown) | null,
          connect(to: unknown) {
            gain = to as Gain;
            return to;
          },
          start() {
            // A track's volume is led there; a cue's is set.
            if (source.loop || (gain?.levels.length ?? 0) > 0) {
              looped = {
                buffer: source.buffer,
                into: gain?.into,
                levels: gain?.levels ?? [],
                stopped: undefined,
                ...(source.loop ? {} : { once: true as const }),
              };
              audio.loops.push(looped);
              return;
            }
            audio.endings.push(() =>
              source.onended?.(new globalThis.Event("ended"))
            );
            audio.started.push({
              buffer: source.buffer,
              rate: source.playbackRate.value,
              volume: gain?.gain.value ?? Number.NaN,
              into: gain?.into,
            });
          },
          stop(when?: number) {
            if (looped !== undefined) {
              looped.stopped = when ?? audio.currentTime;
            }
          },
        };
        return source;
      },
      createGain() {
        const levels: (readonly [string, ...number[]])[] = [];
        const gain: Gain = {
          gain: {
            value: 1,
            setValueAtTime(value, time) {
              gain.gain.value = value;
              levels.push(["set", value, time]);
            },
            // The stand-in is there at once: what is read back is where it
            // was last told to go.
            linearRampToValueAtTime(value, time) {
              gain.gain.value = value;
              levels.push(["ramp", value, time]);
            },
            cancelScheduledValues(time) {
              levels.push(["cancel", time]);
            },
          },
          levels,
          into: undefined,
          connect(to: unknown) {
            gain.into = to;
            return to;
          },
        };
        return gain;
      },
      suspend() {
        audio.suspended++;
        audio.state = "suspended";
        return Promise.resolve();
      },
      resume() {
        audio.resumed++;
        audio.state = "running";
        return Promise.resolve();
      },
      close() {
        audio.closed++;
        return Promise.resolve();
      },
    };
    return audio;
  };
  const sounds = {
    "/coin.wav": new Uint8Array(3),
    "/thud.wav": new Uint8Array(5),
    "/noise.wav": new Uint8Array(1),
  };
  /** Makes a sound of a file: one of a single byte is none. */
  const decodeInto =
    (decoded: number[]) =>
    (data: ArrayBuffer): Promise<unknown> => {
      decoded.push(data.byteLength);
      return data.byteLength === 1
        ? Promise.reject(new Error("Unable to decode audio data"))
        : Promise.resolve({ samples: data.byteLength });
    };
  /** A stand-in for what plays a streamed track, which notes what it is asked. */
  const makeMedia = (url: string, broken: boolean) => {
    const media = {
      url,
      loop: false,
      playing: false,
      plays: 0,
      pauses: 0,
      play(): Promise<void> {
        media.plays++;
        if (broken) {
          return Promise.reject(
            new Error("The element has no supported sources.")
          );
        }
        media.playing = true;
        return Promise.resolve();
      },
      pause(): void {
        media.pauses++;
        media.playing = false;
      },
    };
    return media;
  };
  /** A sheet the pages of these tests are never given. */
  const Elsewhere = Sound.sheet("br/Elsewhere", {
    hiss: "/hiss.wav",
    laser: "/laser.wav",
    nothing: "/nothing.wav",
    toString: "/toString.wav",
  });
  /**
   * A speaker that takes the name of a sound of the page's sheet, or of the
   * sheet it is never given, as a game names one, or a clip.
   */
  const byName = (
    speaker: Sound.Speaker,
    given: Readonly<Record<string, Sound.Clip>>,
    elsewhere: Readonly<Record<string, Sound.Clip>>
  ) => {
    const clipOf = (sound: string | Sound.Clip): Sound.Clip => {
      if (typeof sound !== "string") {
        return sound;
      }
      const found = Object.hasOwn(given, sound)
        ? given[sound]
        : Object.hasOwn(elsewhere, sound)
          ? elsewhere[sound]
          : undefined;
      if (found === undefined) {
        throw new Error(`No sheet of these tests has "${sound}"`);
      }
      return found;
    };
    return {
      play: (
        cue: string | Sound.Clip,
        options: Parameters<Sound.Speaker["play"]>[1],
        ended: () => void = () => {}
      ) => speaker.play(clipOf(cue), options, ended),
      music: (
        channel: string,
        track: string | Sound.Clip | undefined,
        options: Parameters<Sound.Speaker["music"]>[2]
      ) =>
        speaker.music(
          channel,
          track === undefined ? undefined : clipOf(track),
          options
        ),
    };
  };
  const build = Effect.fnUntraced(function* (
    files: Readonly<Record<string, string | Sound.Clip>>,
    options: {
      readonly volume?: number;
      readonly loader?: Assets.LoaderShape;
      readonly decode?: (data: ArrayBuffer) => Promise<unknown>;
      /** Whether what is streamed cannot be played. */
      readonly brokenMedia?: boolean;
      /** Whether the audio is one that takes no stream. */
      readonly noStreams?: boolean;
    } = {}
  ) {
    const page = new Listened();
    const audio = makeAudio();
    if (options.noStreams === true) {
      delete (audio as { createMediaElementSource?: unknown })
        .createMediaElementSource;
    }
    const streamed: ReturnType<typeof makeMedia>[] = [];
    const display = Driver.makeManualDisplay();
    let made = 0;
    /** The length of each file that was given to be decoded. */
    const decoded: number[] = [];
    const decode = options.decode ?? decodeInto(decoded);
    const logged: string[] = [];
    const scope = Scope.makeUnsafe();
    // Opened in a scope of the test's, as an app opens it: the layer is
    // provided to the opening alone.
    // The page's sounds are a sheet's, which the page is given; a name that
    // is not in it is a sound of a sheet the page was not given.
    const sheet = Sound.sheet("br/Sounds", files);
    const opened = yield* open.pipe(
      Scope.provide(scope),
      Effect.provide(
        Audio.layerSound([sheet], {
          window: page,
          audio: () => {
            made++;
            return audio;
          },
          decode,
          media: (url) => {
            const media = makeMedia(url, options.brokenMedia === true);
            streamed.push(media);
            return media;
          },
          ...(options.volume === undefined ? {} : { volume: options.volume }),
        })
      ),
      Effect.provideService(Driver.Display, display),
      Effect.provide(
        Layer.mergeAll(
          options.loader === undefined
            ? Assets.layer(Assets.makeMemory(sounds))
            : Layer.succeed(Assets.Loader, options.loader),
          Logger.layer([
            Logger.make((entry) => {
              logged.push(String(entry.message));
            }),
          ])
        )
      )
    );
    yield* Effect.promise(() => settle());
    const output = byName(
      opened,
      yield* Effect.provide(Sound.Clips(sheet), Sound.layerNowhere),
      yield* Effect.provide(Sound.Clips(Elsewhere), Sound.layerNowhere)
    );
    return {
      page,
      audio,
      display,
      decoded,
      logged,
      streamed,
      made: () => made,
      output,
      close: Scope.close(scope, Exit.void),
    };
  });

  /** What the page's sound says when it is played after it was let go. */
  const LET_GO =
    /The page's sound was played after it was let go: what opened it, an app or Sound\.openPlayer, was closed\. Nothing would be heard/u;

  /** What is said, once, of a sound of a sheet the page was not given. */
  const NOT_GIVEN = (sound: string): string =>
    `The sound "${sound}" of the sheet "br/Elsewhere" was played, and the page was not given its sheet, so it has not its file. Give the sheet in sounds, as Browser.runMain(game, { sounds: [Sheet] }) does. The page's sheets are: "br/Sounds".`;

  /** What is said, once, of a cue that came before the page was touched. */
  const UNTOUCHED = (cue: string): string =>
    `The cue "${cue}" was asked for before the page was touched, and is not played: a browser lets a page make no sound until its user has pressed a key or a button, and a cue that came late would be worse than none. A track asked for then starts at the first touch. This is said once.`;

  it.effect(
    "makes the page's audio at the first touch, and plays a cue's file through it",
    () =>
      Effect.gen(function* () {
        const { audio, decoded, logged, made, output, page } = yield* build({
          coin: "/coin.wav",
          thud: "/thud.wav",
        });
        // The files are decoded as they arrive, which needs no touch.
        expect(decoded.toSorted((a, b) => a - b)).toEqual([3, 5]);
        // A page may not make a sound before its user has touched it: nothing
        // is made, and what is asked for is not played, then or later.
        expect(made()).toBe(0);
        expect(Object.fromEntries(page.listening)).toEqual({
          pointerdown: 1,
          keydown: 1,
        });
        output.play("coin", { volume: 1, rate: 1 });
        expect(audio.started).toEqual([]);
        page.send("keydown", { code: "Enter" });
        expect(made()).toBe(1);
        expect(audio.started).toEqual([]);
        // At once: what the touch itself set off is heard.
        output.play("coin", { volume: 0.5, rate: 2 });
        output.play("thud", { volume: 1, rate: 1 });
        expect(audio.started).toEqual([
          {
            buffer: { samples: 3 },
            rate: 2,
            volume: 0.5,
            into: audio.destination,
          },
          {
            buffer: { samples: 5 },
            rate: 1,
            volume: 1,
            into: audio.destination,
          },
        ]);
        // Another touch makes no second audio, and wakes one that was put to sleep.
        page.send("pointerdown");
        expect(made()).toBe(1);
        expect(audio.resumed).toBe(0);
        audio.state = "suspended";
        page.send("pointerdown");
        expect(audio.resumed).toBe(1);
        expect(decoded.length).toBe(2);
        // The cue that came before the touch was said, and nothing else.
        expect(logged).toEqual([UNTOUCHED("coin")]);
      })
  );

  it.effect(
    "says a cue has ended when its source ends, and at once for one it doesn't start",
    () =>
      Effect.gen(function* () {
        const { audio, output, page } = yield* build({ coin: "/coin.wav" });
        const ended: string[] = [];
        const cue = (name: string) =>
          output.play("coin", { volume: 1, rate: 1 }, () => ended.push(name));
        // Before the first touch nothing starts.
        cue("untouched");
        expect(ended).toEqual(["untouched"]);
        page.send("keydown", { code: "Enter" });
        cue("heard");
        expect(audio.started.length).toBe(1);
        expect(ended).toEqual(["untouched"]);
        audio.endings[0]!();
        expect(ended).toEqual(["untouched", "heard"]);
        // Asleep, nothing starts either.
        audio.state = "suspended";
        cue("asleep");
        expect(audio.started.length).toBe(1);
        expect(ended).toEqual(["untouched", "heard", "asleep"]);
      })
  );

  it.effect(
    "says once that a cue came before the first touch, by the first one's name, and not where no touch would help",
    () =>
      Effect.gen(function* () {
        const { audio, close, logged, output, page } = yield* build({
          coin: "/coin.wav",
        });
        const clip = Sound.clip("/level/chirp.wav", { samples: 2 });
        // A clip is named as it is; a track is not a cue, and waits.
        output.music("score", "coin", { volume: 1, fade: 0, once: false });
        expect(logged).toEqual([]);
        output.play(clip, { volume: 1, rate: 1 });
        output.play("coin", { volume: 1, rate: 1 });
        output.play("nothing", { volume: 1, rate: 1 });
        expect(logged).toEqual([
          UNTOUCHED("/level/chirp.wav"),
          // What has no file is said for itself, as ever.
          NOT_GIVEN("nothing"),
        ]);
        // Touched, a cue is played, and nothing more is said of it: nor when
        // the audio sleeps, which is the page being away.
        page.send("pointerdown");
        output.play("coin", { volume: 1, rate: 1 });
        audio.state = "suspended";
        output.play("coin", { volume: 1, rate: 1 });
        expect(audio.started.length).toBe(1);
        expect(logged.length).toBe(2);
        // Let go, the page's audio refuses to play, and has nothing to note.
        yield* close;
        expect(() => output.play("coin", { volume: 1, rate: 1 })).toThrow(
          LET_GO
        );
        expect(logged.length).toBe(2);

        // Let go before it was ever touched, it refuses all the same.
        const gone = yield* build({ coin: "/coin.wav" });
        yield* gone.close;
        expect(() => gone.output.play("coin", { volume: 1, rate: 1 })).toThrow(
          LET_GO
        );
        expect(gone.logged).toEqual([]);
      })
  );

  it.effect(
    "plays nothing on a page with no Web Audio, touched or not, and has nothing to say of it",
    () =>
      Effect.gen(function* () {
        // As it is here: nothing is given to make an audio with, and there
        // is no AudioContext to make one of.
        expect(typeof AudioContext).toBe("undefined");
        const page = new Listened();
        const logged: string[] = [];
        const scope = Scope.makeUnsafe();
        const Sheet = Sound.sheet("br/Sounds", { coin: "/coin.wav" });
        const output = yield* open.pipe(
          Scope.provide(scope),
          Effect.provide(
            Audio.layerSound([Sheet], { window: page, decode: decodeInto([]) })
          ),
          Effect.provideService(Driver.Display, Driver.makeManualDisplay()),
          Effect.provide(
            Layer.mergeAll(
              Assets.layer(Assets.makeMemory(sounds)),
              Logger.layer([
                Logger.make((entry) => {
                  logged.push(String(entry.message));
                }),
              ])
            )
          )
        );
        yield* Effect.promise(() => settle());
        const { coin } = yield* Effect.provide(
          Sound.Clips(Sheet),
          Sound.layerNowhere
        );
        output.play(coin, { volume: 1, rate: 1 }, () => {});
        output.music("score", coin, { volume: 1, fade: 0, once: false });
        page.send("pointerdown");
        output.play(coin, { volume: 1, rate: 1 }, () => {});
        // No touch would have helped, so nothing is said of one.
        expect(logged).toEqual([]);
        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect("plays every cue at the volume it was given for all of them", () =>
    Effect.gen(function* () {
      const { audio, output, page } = yield* build(
        { coin: "/coin.wav" },
        { volume: 0.5 }
      );
      page.send("pointerdown");
      yield* Effect.promise(() => settle());
      output.play("coin", { volume: 0.5, rate: 1 });
      output.play("coin", { volume: 1, rate: 1 });
      expect(audio.started.map((one) => one.volume)).toEqual([0.25, 0.5]);
    })
  );

  it.effect(
    "says once of a cue that has no file, could not be fetched or is no sound, and plays nothing for it",
    () =>
      Effect.gen(function* () {
        const { audio, logged, output, page } = yield* build({
          coin: "/coin.wav",
          noise: "/noise.wav",
          lost: "/lost.wav",
        });
        // Said when the request fails, or the file turns out to be no sound.
        expect(logged.toSorted()).toEqual([
          'The sound "lost" (/lost.wav) will not be played: There is no such file.',
          'The sound "noise" (/noise.wav) will not be played: Unable to decode audio data',
        ]);
        page.send("pointerdown");
        expect(logged.length).toBe(2);
        for (let i = 0; i < 3; i++) {
          output.play("noise", { volume: 1, rate: 1 });
          output.play("lost", { volume: 1, rate: 1 });
          output.play("laser", { volume: 1, rate: 1 });
          // A name every object has is no cue either.
          output.play("toString", { volume: 1, rate: 1 });
        }
        expect(audio.started).toEqual([]);
        expect(logged.slice(2)).toEqual([
          NOT_GIVEN("laser"),
          NOT_GIVEN("toString"),
        ]);
        output.play("coin", { volume: 1, rate: 1 });
        expect(audio.started.length).toBe(1);
      })
  );

  it.effect(
    "plays a cue once its file has arrived, and gives up a file still on its way when it is let go",
    () =>
      Effect.gen(function* () {
        const waiting = new Map<string, (bytes: Uint8Array) => void>();
        const givenUp: string[] = [];
        const loader: Assets.LoaderShape = {
          bytes: (url) =>
            Effect.callback<Uint8Array, Assets.Failed>((resume) => {
              waiting.set(url, (bytes) => resume(Effect.succeed(bytes)));
              return Effect.sync(() => {
                givenUp.push(url);
              });
            }),
        };
        const { audio, close, decoded, output, page } = yield* build(
          { coin: "/coin.wav", thud: "/thud.wav" },
          { loader }
        );
        // Both asked for at once, and neither is here.
        expect(Array.from(waiting.keys()).toSorted()).toEqual([
          "/coin.wav",
          "/thud.wav",
        ]);
        page.send("pointerdown");
        expect(decoded).toEqual([]);
        output.play("coin", { volume: 1, rate: 1 });
        expect(audio.started).toEqual([]);
        waiting.get("/coin.wav")!(new Uint8Array(7));
        yield* Effect.promise(() => settle());
        expect(decoded).toEqual([7]);
        output.play("coin", { volume: 1, rate: 1 });
        // The one that was asked for too early is not played late.
        expect(audio.started.length).toBe(1);
        expect(givenUp).toEqual([]);
        yield* close;
        expect(givenUp).toEqual(["/thud.wav"]);
      })
  );

  it.effect(
    "closes the audio and stops listening when its scope closes, and refuses to play after",
    () =>
      Effect.gen(function* () {
        const { audio, close, made, output, page } = yield* build({
          coin: "/coin.wav",
        });
        page.send("pointerdown");
        yield* Effect.promise(() => settle());
        output.play("coin", { volume: 1, rate: 1 });
        expect(audio.closed).toBe(0);
        yield* close;
        expect(audio.closed).toBe(1);
        expect(page.total).toBe(0);
        expect(() => output.play("coin", { volume: 1, rate: 1 })).toThrow(
          LET_GO
        );
        expect(() =>
          output.music("score", "coin", { volume: 1, fade: 0, once: false })
        ).toThrow(LET_GO);
        expect(audio.started.length).toBe(1);
        page.send("pointerdown");
        expect(made()).toBe(1);

        // A file that is still being decoded when the audio is let go starts
        // nothing when it is done, not even the track that waited for it.
        let done = (_sound: unknown): void => {};
        const late = yield* build(
          { coin: "/coin.wav" },
          {
            decode: () =>
              new Promise((resolve) => {
                done = resolve;
              }),
          }
        );
        late.page.send("pointerdown");
        late.output.music("score", "coin", { volume: 1, fade: 0, once: false });
        yield* late.close;
        done({ samples: 3 });
        yield* Effect.promise(() => settle());
        expect(late.audio.started).toEqual([]);
        expect(late.audio.loops).toEqual([]);

        // One that was never touched made no audio, and has none to close.
        const untouched = yield* build({ coin: "/coin.wav" });
        yield* untouched.close;
        expect(untouched.made()).toBe(0);
        expect(untouched.audio.closed).toBe(0);
        expect(untouched.page.total).toBe(0);
      })
  );

  it.effect(
    "starts a track when it can, plays it over and over, and fades from one to the next",
    () =>
      Effect.gen(function* () {
        const { audio, made, output, page } = yield* build(
          { theme: "/coin.wav", drip: "/thud.wav" },
          { volume: 0.5 }
        );
        // Asked for before the first touch: music is not a cue, which would be
        // late. It is what should be playing, and starts when it can.
        output.music("score", "theme", { volume: 0.8, fade: 2, once: false });
        expect(made()).toBe(0);
        expect(audio.loops).toEqual([]);
        audio.currentTime = 10;
        page.send("keydown", { code: "Enter" });
        // From silence to its volume, of the page's own, over the two seconds.
        expect(audio.loops).toEqual([
          {
            buffer: { samples: 3 },
            into: audio.destination,
            levels: [
              ["set", 0, 10],
              ["ramp", 0.4, 12],
            ],
            stopped: undefined,
          },
        ]);
        // It is no cue: nothing was started to play once.
        expect(audio.started).toEqual([]);

        // The same track, softer: the one source, turned down from where it is.
        audio.currentTime = 20;
        output.music("score", "theme", { volume: 0.2, fade: 1, once: false });
        expect(audio.loops.length).toBe(1);
        expect(audio.loops[0]!.levels.slice(2)).toEqual([
          ["cancel", 20],
          ["set", 0.4, 20],
          ["ramp", 0.1, 21],
        ]);
        expect(audio.loops[0]!.stopped).toBeUndefined();

        // Another track: the first fades out and stops when it has, while the
        // second fades in.
        audio.currentTime = 30;
        output.music("score", "drip", { volume: 1, fade: 4, once: false });
        expect(audio.loops.length).toBe(2);
        expect(audio.loops[0]!.levels.slice(5)).toEqual([
          ["cancel", 30],
          ["set", 0.1, 30],
          ["ramp", 0, 34],
        ]);
        expect(audio.loops[0]!.stopped).toBe(34);
        expect(audio.loops[1]).toEqual({
          buffer: { samples: 5 },
          into: audio.destination,
          levels: [
            ["set", 0, 30],
            ["ramp", 0.5, 34],
          ],
          stopped: undefined,
        });

        // Silence: it fades out, stops, and nothing takes its place.
        audio.currentTime = 40;
        output.music("score", undefined, { volume: 0, fade: 0.5, once: false });
        expect(audio.loops.length).toBe(2);
        expect(audio.loops[1]!.levels.slice(2)).toEqual([
          ["cancel", 40],
          ["set", 0.5, 40],
          ["ramp", 0, 40.5],
        ]);
        expect(audio.loops[1]!.stopped).toBe(40.5);
        // Silence again changes nothing, and the first is left as it was.
        output.music("score", undefined, { volume: 0, fade: 0.5, once: false });
        expect(audio.loops[1]!.levels.length).toBe(5);
        expect(audio.loops[0]!.levels.length).toBe(8);
        // At once is a fade of no time.
        audio.currentTime = 50;
        output.music("score", "theme", { volume: 1, fade: 0, once: false });
        expect(audio.loops[2]!.levels).toEqual([
          ["set", 0, 50],
          ["ramp", 0.5, 50],
        ]);
      })
  );

  it.effect(
    "plays a track to its end and no further when it is asked to, and over and over when it is asked that after all",
    () =>
      Effect.gen(function* () {
        const { audio, output, page } = yield* build({
          fanfare: "/coin.wav",
          theme: "/thud.wav",
        });
        page.send("pointerdown");
        output.music("score", "fanfare", { volume: 1, fade: 0.5, once: true });
        expect(audio.loops).toEqual([
          {
            buffer: { samples: 3 },
            into: audio.destination,
            levels: [
              ["set", 0, 0],
              ["ramp", 1, 0.5],
            ],
            stopped: undefined,
            once: true,
          },
        ]);
        // It is a track all the same, and not a cue: it is on its channel, and
        // another track fades it out if it has not ended.
        expect(audio.started).toEqual([]);
        audio.currentTime = 1;
        output.music("score", "theme", { volume: 1, fade: 2, once: false });
        expect(audio.loops[0]!.stopped).toBe(3);
        expect(audio.loops[1]!.once).toBeUndefined();
        // The track that is playing, asked to stop at its end after all, and
        // then to go on again: the one source, told so.
        output.music("score", "theme", { volume: 1, fade: 2, once: true });
        expect(audio.loops.length).toBe(2);
        expect(audio.loops[1]!.once).toBe(true);
        output.music("score", "theme", { volume: 1, fade: 2, once: false });
        expect(audio.loops[1]!.once).toBeUndefined();
        expect(audio.loops.length).toBe(2);
      })
  );

  it.effect(
    "streams a track that is given as a stream: fetched as it plays, and faded and stopped as any track",
    () =>
      Effect.gen(function* () {
        const { audio, decoded, logged, made, output, page, streamed } =
          yield* build(
            { theme: Audio.stream("/theme.ogg"), coin: "/coin.wav" },
            { volume: 0.5 }
          );
        // Only the file that is to be decoded was fetched, and nothing was
        // said of the other.
        expect(decoded).toEqual([3]);
        expect(logged).toEqual([]);
        // Asked for before the first touch, it waits for it, as any track.
        output.music("score", "theme", { volume: 0.8, fade: 2, once: false });
        expect(made()).toBe(0);
        expect(streamed).toEqual([]);
        audio.currentTime = 10;
        page.send("keydown", { code: "Enter" });
        expect(streamed.length).toBe(1);
        expect(streamed[0]).toMatchObject({
          url: "/theme.ogg",
          loop: true,
          playing: true,
          plays: 1,
        });
        // It plays into the page's audio, on a volume of its own, led from
        // silence as a decoded track's is; and it is no decoded track.
        expect(audio.streams.length).toBe(1);
        expect(audio.streams[0]!.media).toBe(streamed[0]);
        expect(audio.streams[0]!.gain.into).toBe(audio.destination);
        expect(audio.streams[0]!.gain.levels).toEqual([
          ["set", 0, 10],
          ["ramp", 0.4, 12],
        ]);
        expect(audio.loops).toEqual([]);
        expect(audio.started).toEqual([]);

        // Softer, and to its end and no further: the one stream, told so.
        audio.currentTime = 20;
        output.music("score", "theme", { volume: 0.2, fade: 1, once: true });
        expect(streamed.length).toBe(1);
        expect(streamed[0]!.loop).toBe(false);
        expect(audio.streams[0]!.gain.levels.slice(2)).toEqual([
          ["cancel", 20],
          ["set", 0.4, 20],
          ["ramp", 0.1, 21],
        ]);
        output.music("score", "theme", { volume: 0.2, fade: 1, once: false });
        expect(streamed[0]!.loop).toBe(true);

        // Another track, at once: the stream is silenced and stopped, and
        // the other starts.
        output.music("score", "coin", { volume: 1, fade: 0, once: false });
        expect(audio.streams[0]!.gain.levels.at(-1)).toEqual(["ramp", 0, 20]);
        expect(streamed[0]).toMatchObject({ playing: false, pauses: 1 });
        expect(audio.loops.length).toBe(1);

        // Back to it, and away over a moment: it is a new stream, and is
        // stopped when the moment has gone, and not before.
        output.music("score", "theme", { volume: 1, fade: 0, once: false });
        expect(streamed.length).toBe(2);
        expect(audio.loops[0]!.stopped).toBe(20);
        output.music("score", undefined, {
          volume: 0,
          fade: 0.02,
          once: false,
        });
        expect(streamed[1]!.playing).toBe(true);
        yield* Effect.promise(
          () => new Promise((resolve) => setTimeout(resolve, 60))
        );
        expect(streamed[1]).toMatchObject({ playing: false, pauses: 1 });
        expect(streamed[0]!.pauses).toBe(1);
      })
  );

  it.effect(
    "takes a stream as it is, on any channel, and plays none as a cue",
    () =>
      Effect.gen(function* () {
        const { audio, display, logged, output, page, streamed } = yield* build(
          {
            theme: Audio.stream("/theme.ogg"),
          }
        );
        const wind = Audio.stream("/wind.ogg");
        // A clip like any other, named for where it is.
        expect(wind).toBeInstanceOf(Sound.Clip);
        expect(wind.name).toBe("/wind.ogg");
        page.send("pointerdown");
        output.music("air", wind, { volume: 0.3, fade: 0, once: false });
        output.music("score", "theme", { volume: 1, fade: 0, once: false });
        expect(streamed.map((media) => media.url)).toEqual([
          "/wind.ogg",
          "/theme.ogg",
        ]);
        // One channel stops; the other plays on.
        output.music("air", undefined, { volume: 0, fade: 0, once: false });
        expect(streamed.map((media) => media.playing)).toEqual([false, true]);
        // What was stopped is done with: the page hidden and seen again
        // starts only what was playing.
        display.hide();
        display.show();
        expect(streamed.map((media) => [media.playing, media.plays])).toEqual([
          [false, 1],
          [true, 2],
        ]);
        // A cue is to be heard at once, and a stream is not there yet.
        output.play(wind, { volume: 1, rate: 1 });
        output.play("theme", { volume: 1, rate: 1 });
        output.play(wind, { volume: 1, rate: 1 });
        expect(audio.started).toEqual([]);
        expect(streamed.length).toBe(2);
        expect(logged).toEqual([
          'The sound "/wind.ogg" is streamed, which is for a channel\'s track: as a cue it is not played. A cue is a file given by its URL, or Audio.sound.',
          'The sound "/theme.ogg" is streamed, which is for a channel\'s track: as a cue it is not played. A cue is a file given by its URL, or Audio.sound.',
        ]);
        // Asked to play once from the start, it is started so.
        output.music("jingle", Audio.stream("/jingle.ogg"), {
          volume: 1,
          fade: 0,
          once: true,
        });
        expect(streamed.at(-1)).toMatchObject({
          url: "/jingle.ogg",
          loop: false,
          playing: true,
        });
      })
  );

  it.effect(
    "stops what is streamed while the page is hidden and when its scope closes, and starts it when the page is seen again",
    () =>
      Effect.gen(function* () {
        const { audio, close, display, output, page, streamed } = yield* build({
          theme: Audio.stream("/theme.ogg"),
          other: Audio.stream("/other.ogg"),
        });
        page.send("pointerdown");
        output.music("score", "theme", { volume: 1, fade: 0, once: false });
        output.music("air", "other", { volume: 1, fade: 0, once: false });
        // One of the two is on its way out when the page is hidden.
        output.music("air", undefined, { volume: 0, fade: 30, once: false });
        display.hide();
        // It keeps a time of its own, which the audio's sleep does not stop.
        expect(audio.suspended).toBe(1);
        expect(streamed.map((media) => media.playing)).toEqual([false, false]);
        display.show();
        expect(streamed.map((media) => [media.playing, media.plays])).toEqual([
          [true, 2],
          [true, 2],
        ]);
        // One more on its way out, for a moment that has not gone when the
        // scope closes.
        output.music("score", undefined, {
          volume: 0,
          fade: 0.01,
          once: false,
        });
        const before = streamed.map((media) => media.pauses);
        yield* close;
        expect(streamed.map((media) => media.playing)).toEqual([false, false]);
        expect(streamed.map((media) => media.pauses)).toEqual(
          before.map((pauses) => pauses + 1)
        );
        // Nothing is left waiting to stop one, and nothing is started after.
        expect(() =>
          output.music("score", "other", { volume: 1, fade: 0, once: false })
        ).toThrow(LET_GO);
        display.show();
        yield* Effect.promise(
          () => new Promise((resolve) => setTimeout(resolve, 40))
        );
        expect(streamed.length).toBe(2);
        expect(streamed.map((media) => media.plays)).toEqual([2, 2]);
        expect(streamed.map((media) => media.pauses)).toEqual(
          before.map((pauses) => pauses + 1)
        );
      })
  );

  it.effect(
    "says once of a stream that cannot be played, and of an audio that takes none",
    () =>
      Effect.gen(function* () {
        const broken = yield* build(
          { theme: Audio.stream("/gone.ogg") },
          { brokenMedia: true }
        );
        broken.page.send("pointerdown");
        broken.output.music("score", "theme", {
          volume: 1,
          fade: 0,
          once: false,
        });
        broken.output.music("score", undefined, {
          volume: 0,
          fade: 0,
          once: false,
        });
        broken.output.music("score", "theme", {
          volume: 1,
          fade: 0,
          once: false,
        });
        yield* Effect.promise(() => settle());
        expect(broken.logged).toEqual([
          'The sound "/gone.ogg" will not be played: The element has no supported sources.',
        ]);
        const deaf = yield* build(
          { theme: Audio.stream("/theme.ogg"), coin: "/coin.wav" },
          { noStreams: true }
        );
        deaf.page.send("pointerdown");
        deaf.output.music("score", "theme", {
          volume: 1,
          fade: 0,
          once: false,
        });
        deaf.output.music("score", "theme", {
          volume: 0.5,
          fade: 0,
          once: false,
        });
        expect(deaf.streamed).toEqual([]);
        expect(deaf.logged).toEqual([
          'The sound "/theme.ogg" is streamed, and the page\'s audio cannot take a stream: it will not be played.',
        ]);
        // What it can play, it plays.
        deaf.output.music("score", "coin", { volume: 1, fade: 0, once: false });
        expect(deaf.audio.loops.length).toBe(1);
      })
  );

  it.effect(
    "sleeps while the page is hidden, music and all, and wakes when it is seen again",
    () =>
      Effect.gen(function* () {
        const { audio, close, display, output, page } = yield* build({
          theme: "/coin.wav",
        });
        // Before it was ever touched there is no audio to put to sleep, and
        // the page is not watched.
        expect(display.watching).toBe(0);
        display.hide();
        display.show();
        expect([audio.suspended, audio.resumed]).toEqual([0, 0]);
        page.send("pointerdown");
        page.send("pointerdown");
        expect(display.watching).toBe(1);
        output.music("score", "theme", { volume: 1, fade: 1, once: false });
        display.hide();
        expect([audio.suspended, audio.resumed]).toEqual([1, 0]);
        // Music that is asked for meanwhile is what it wakes to: nothing is
        // forgotten.
        output.music("score", undefined, { volume: 0, fade: 0, once: false });
        // A cue is: started now it would wait, and every cue that waited
        // would be heard at once when the audio wakes.
        output.play("theme", { volume: 1, rate: 1 });
        output.play("theme", { volume: 1, rate: 1 });
        expect(audio.started).toEqual([]);
        // Seen again, the audio takes its time to wake, as a laptop's does
        // when its lid is opened, while the game goes on at once.
        const waking = audio.resume.bind(audio);
        audio.resume = () => {
          audio.resumed++;
          return Promise.resolve();
        };
        display.show();
        expect([audio.suspended, audio.resumed]).toEqual([1, 1]);
        expect(audio.state).toBe("suspended");
        output.play("theme", { volume: 1, rate: 1 });
        expect(audio.started).toEqual([]);
        // Awake, a cue is played, and none of the ones that came too early.
        audio.resume = waking;
        audio.state = "running";
        output.play("theme", { volume: 0.5, rate: 1 });
        expect(audio.started.length).toBe(1);
        expect(audio.started[0]!.volume).toBe(0.5);
        expect(audio.loops[0]!.stopped).toBe(0);
        // The browser can put it to sleep for reasons of its own, and by
        // other names: a touch wakes it from any of them.
        audio.state = "interrupted";
        output.play("theme", { volume: 1, rate: 1 });
        expect(audio.started.length).toBe(1);
        page.send("keydown", { code: "Enter" });
        expect(audio.resumed).toBe(2);
        expect(audio.state).toBe("running");
        // An audio that does not say how it is, as one of your own may not,
        // is taken to be running.
        delete (audio as { state?: string }).state;
        output.play("theme", { volume: 1, rate: 1 });
        expect(audio.started.length).toBe(2);
        page.send("keydown", { code: "Enter" });
        expect(audio.resumed).toBe(2);
        audio.state = "running";
        yield* close;
        expect(display.watching).toBe(0);
        display.hide();
        expect(audio.suspended).toBe(1);
      })
  );

  it.effect("plays each channel by itself, beside the cues", () =>
    Effect.gen(function* () {
      const { audio, output, page } = yield* build({
        theme: "/coin.wav",
        wind: "/thud.wav",
      });
      page.send("pointerdown");
      output.music("score", "theme", { volume: 1, fade: 1, once: false });
      output.music("air", "wind", { volume: 0.3, fade: 1, once: false });
      output.play("theme", { volume: 1, rate: 1 });
      expect(audio.loops.map((loop) => loop.buffer)).toEqual([
        { samples: 3 },
        { samples: 5 },
      ]);
      // A cue of the same file is a sound of its own, played once.
      expect(audio.started.length).toBe(1);
      // One channel goes quiet; the other is not touched.
      audio.currentTime = 5;
      output.music("air", undefined, { volume: 0, fade: 2, once: false });
      expect(audio.loops[1]!.stopped).toBe(7);
      expect(audio.loops[0]!.stopped).toBeUndefined();
      expect(audio.loops[0]!.levels.length).toBe(2);
      // The same track on two channels is played twice.
      output.music("air", "theme", { volume: 1, fade: 0, once: false });
      expect(audio.loops.length).toBe(3);
      expect(audio.loops[2]!.buffer).toEqual({ samples: 3 });
    })
  );

  it.effect(
    "starts a track whose file was not there yet when it is, and says once of one that has no file",
    () =>
      Effect.gen(function* () {
        const waiting = new Map<string, (bytes: Uint8Array) => void>();
        const loader: Assets.LoaderShape = {
          bytes: (url) =>
            Effect.callback<Uint8Array, Assets.Failed>((resume) => {
              waiting.set(url, (bytes) => resume(Effect.succeed(bytes)));
            }),
        };
        const { audio, logged, output, page } = yield* build(
          { theme: "/coin.wav", drip: "/thud.wav" },
          { loader }
        );
        page.send("pointerdown");
        output.music("score", "theme", { volume: 1, fade: 1, once: false });
        // What it changed its mind to before either file came is what plays.
        output.music("score", "drip", { volume: 0.5, fade: 1, once: false });
        output.music("air", "hiss", { volume: 1, fade: 1, once: false });
        output.music("air", "hiss", { volume: 0.5, fade: 1, once: false });
        expect(audio.loops).toEqual([]);
        audio.currentTime = 3;
        waiting.get("/coin.wav")!(new Uint8Array(7));
        yield* Effect.promise(() => settle());
        expect(audio.loops).toEqual([]);
        waiting.get("/thud.wav")!(new Uint8Array(9));
        yield* Effect.promise(() => settle());
        expect(audio.loops).toEqual([
          {
            buffer: { samples: 9 },
            into: audio.destination,
            levels: [
              ["set", 0, 3],
              ["ramp", 0.5, 4],
            ],
            stopped: undefined,
          },
        ]);
        expect(logged).toEqual([NOT_GIVEN("hiss")]);
      })
  );

  it.effect(
    "plays a clip as it plays a file of its own, with nothing said of a name it does not have",
    () =>
      Effect.gen(function* () {
        const { audio, logged, output, page } = yield* build({});
        page.send("pointerdown");
        const chirp = Sound.clip("/chirp.wav", { samples: 11 });
        const wind = Sound.clip("/wind.ogg", { samples: 99 });
        output.play(chirp, { volume: 0.5, rate: 2 });
        output.music("air", wind, { volume: 0.25, fade: 1, once: false });
        expect(audio.started).toEqual([
          {
            buffer: { samples: 11 },
            rate: 2,
            volume: 0.5,
            into: audio.destination,
          },
        ]);
        expect(audio.loops.map((loop) => loop.buffer)).toEqual([
          { samples: 99 },
        ]);
        // Another clip of the same file is another track: the one fades to it.
        const again = Sound.clip("/wind.ogg", { samples: 98 });
        output.music("air", again, { volume: 0.25, fade: 1, once: false });
        expect(audio.loops.map((loop) => loop.buffer)).toEqual([
          { samples: 99 },
          { samples: 98 },
        ]);
        expect(audio.loops[0]!.stopped).toBe(1);
        // The clip it is playing, at another volume, is the one source still.
        output.music("air", again, { volume: 0.5, fade: 1, once: false });
        expect(audio.loops.length).toBe(2);
        expect(audio.loops[1]!.levels.at(-1)).toEqual(["ramp", 0.5, 1]);
        expect(logged).toEqual([]);
      })
  );

  it.effect(
    "refuses to play music after its scope closes, and plays none in a page that has no audio",
    () =>
      Effect.gen(function* () {
        const { audio, close, output, page } = yield* build({
          theme: "/coin.wav",
        });
        page.send("pointerdown");
        output.music("score", "theme", { volume: 1, fade: 1, once: false });
        expect(audio.loops.length).toBe(1);
        yield* close;
        expect(audio.closed).toBe(1);
        expect(() =>
          output.music("score", "theme", { volume: 0.5, fade: 1, once: false })
        ).toThrow(LET_GO);
        expect(() =>
          output.music("other", "theme", { volume: 1, fade: 1, once: false })
        ).toThrow(LET_GO);
        // Nor a clip, which the page never held and so did not let go of.
        expect(() =>
          output.music("air", Sound.clip("wind", { samples: 1 }), {
            volume: 1,
            fade: 1,
            once: false,
          })
        ).toThrow(LET_GO);
        expect(() =>
          output.play(Sound.clip("chirp", { samples: 1 }), {
            volume: 1,
            rate: 1,
          })
        ).toThrow(LET_GO);
        expect(audio.loops.length).toBe(1);
        expect(audio.loops[0]!.levels.length).toBe(2);
        expect(audio.started).toEqual([]);

        // No Web Audio at all, as under Node: a touch makes nothing, and
        // nothing throws.
        const bare = new Listened();
        const scope = Scope.makeUnsafe();
        const quiet = yield* open.pipe(
          Scope.provide(scope),
          Effect.provide(Audio.layerSound(undefined, { window: bare }))
        );
        expect(bare.total).toBe(2);
        bare.send("pointerdown");
        bare.send("keydown", { code: "Enter" });
        quiet.play(Sound.clip("x", {}), { volume: 1, rate: 1 }, () => {});
        quiet.music("score", Sound.clip("y", {}), {
          volume: 1,
          fade: 1,
          once: false,
        });
        yield* Scope.close(scope, Exit.void);
        expect(bare.total).toBe(0);
      })
  );

  it.effect(
    "has an asset for a level's sound, which is decoded as it arrives and played as a clip",
    () =>
      Effect.gen(function* () {
        const decoded: number[] = [];
        vi.stubGlobal(
          "OfflineAudioContext",
          class {
            decodeAudioData(data: ArrayBuffer): Promise<unknown> {
              decoded.push(data.byteLength);
              return data.byteLength === 1
                ? Promise.reject(new Error("Unable to decode audio data"))
                : Promise.resolve({ samples: data.byteLength });
            }
          }
        );
        const Forest = Assets.bundle("br/Forest", {
          chirp: Audio.sound("/coin.wav"),
          wind: Audio.sound("/thud.wav"),
        });
        const { chirp, wind } = yield* Effect.scoped(Assets.load(Forest)).pipe(
          Effect.provide(Assets.layer(Assets.makeMemory(sounds)))
        );
        expect(chirp).toBeInstanceOf(Sound.Clip);
        // Named for where it came from, which is what a log calls it.
        expect([chirp.name, chirp.data]).toEqual(["/coin.wav", { samples: 3 }]);
        expect([wind.name, wind.data]).toEqual(["/thud.wav", { samples: 5 }]);
        expect(decoded.toSorted((a, b) => a - b)).toEqual([3, 5]);
        // The page plays it as it is.
        const { audio, output, page } = yield* build({});
        page.send("pointerdown");
        output.play(chirp, { volume: 1, rate: 1 });
        expect(audio.started[0]!.buffer).toEqual({ samples: 3 });

        // A file that is no sound fails its bundle, as any asset does.
        const exit = yield* Effect.exit(
          Effect.scoped(
            Assets.load(
              Assets.bundle("br/Broken", { noise: Audio.sound("/noise.wav") })
            )
          )
        ).pipe(Effect.provide(Assets.layer(Assets.makeMemory(sounds))));
        expect(Exit.isFailure(exit)).toBe(true);
        const error = Cause.squash(
          (exit as Exit.Failure<never, unknown>).cause
        );
        expect(error).toBeInstanceOf(Assets.Failed);
        expect((error as Assets.Failed).url).toBe("/noise.wav");
        expect((error as Assets.Failed).message).toBe(
          "It could not be made a sound: Unable to decode audio data"
        );
      })
  );

  it.effect(
    "is part of Browser.layer unless the page is told it has none, and a game's events are heard through it",
    () =>
      Effect.gen(function* () {
        const Scored = Event.define("br/Scored");
        const Score = System.tick("br/Score", function* () {
          if ((yield* Time).tick === 2) {
            (yield* Event.Emitter(Scored)).emit();
          }
        });
        const Cues = Sound.cues("br/Cues", Coins, ({ coin }) => [
          Sound.on(Scored, { cue: coin, volume: 0.8 }),
        ]);
        const Game = Plugin.make("br/Noisy", {
          plugins: [Sound.plugin],
          systems: [Score, Cues],
        });
        const page = makePage();
        const audio = makeAudio();
        const audible: boolean[] = [];
        const Ask = System.frame("br/Ask", function* () {
          audible.push((yield* Sound.Player).audible);
        });
        const Noisy = App.define({ plugins: [Game], systems: [Ask] });
        const onPage = <
          const S extends readonly Sound.Sheet[] | false = readonly [],
        >(
          options: Browser.Options & { readonly sounds?: S }
        ) =>
          Browser.layer({ gamepads: () => [], ...options }).pipe(
            Layer.provideMerge(Assets.layer(Assets.makeMemory(sounds)))
          );
        const start = <E>(game: Effect.Effect<void, E>) =>
          Effect.forkChild(game, { startImmediately: true });
        const fiber = yield* start(
          Driver.run(Noisy, { hz: 60 }).pipe(
            Seed.withSeed(0),
            Effect.provide(
              onPage({
                sounds: [Coins],
                audio: () => audio,
                decode: decodeInto([]),
              })
            )
          )
        );
        yield* Effect.promise(() => settle());
        // The devices' seven listeners, and the two that wait for a touch.
        expect(page.window.total).toBe(10);
        page.window.send("keydown", { code: "Space", repeat: false });
        yield* Effect.promise(() => settle());
        page.repaint(0);
        page.repaint(1000 / 60);
        expect(audio.started).toEqual([]);
        page.repaint(2000 / 60);
        expect(audio.started).toEqual([
          {
            buffer: { samples: 3 },
            rate: 1,
            volume: 0.8,
            into: audio.destination,
          },
        ]);
        expect(audible.at(-1)).toBe(true);
        // It is the page's own document that puts it to sleep, the one the
        // frame loop rests by.
        expect(page.visibility.size).toBe(2);
        page.hide();
        expect(audio.suspended).toBe(1);
        page.show();
        expect(audio.resumed).toBe(1);
        yield* Fiber.interrupt(fiber);
        expect(page.visibility.size).toBe(0);
        expect(page.window.total).toBe(0);
        expect(audio.closed).toBe(1);

        // Given no sheet the page has sound all the same, for a game whose
        // sounds are its levels' clips, which need no name here.
        audible.length = 0;
        const plain = yield* start(
          Driver.run(App.define({ plugins: [Sound.plugin], systems: [Ask] }), {
            hz: 60,
          }).pipe(
            Seed.withSeed(0),
            Effect.provide(onPage({ audio: () => audio }))
          )
        );
        yield* Effect.promise(() => settle());
        expect(page.window.total).toBe(10);
        page.repaint(0);
        expect(audible).toEqual([true]);
        yield* Fiber.interrupt(plain);
        expect(page.window.total).toBe(0);

        // Told it has none, the page's sound goes nowhere, and no touch is
        // waited for.
        audible.length = 0;
        const silent = yield* start(
          Driver.run(Noisy, { hz: 60 }).pipe(
            Seed.withSeed(0),
            Effect.provide(onPage({ sounds: false }))
          )
        );
        yield* Effect.promise(() => settle());
        expect(page.window.total).toBe(8);
        page.repaint(0);
        expect(audible).toEqual([false]);
        yield* Fiber.interrupt(silent);
      })
  );

  it("is given every sheet the game plays from, or the game doesn't compile", () => {
    const Scored = Event.define("br/Scored");
    const Tunes = Sound.sheet("br/Tunes", { theme: "/theme.ogg" });
    const game = Driver.run(
      App.define({
        plugins: [Sound.plugin],
        systems: [
          Sound.cues("br/Cues", Coins, ({ coin }) => [Sound.on(Scored, coin)]),
          Sound.music("br/Theme", function* () {
            return (yield* Sound.Clips(Tunes)).theme;
          }),
        ],
      }),
      { hz: 60 }
    ).pipe(Seed.withSeed(0));
    // What it requires names each sheet, cues and music alike.
    expectTypeOf<Effect.Services<typeof game>>().toEqualTypeOf<
      Sound.Plays<"br/Coins"> | Sound.Plays<"br/Tunes">
    >();
    // Given each, in any order, it runs; and with no sound at all.
    void (() => Browser.runMain(game, { sounds: [Tunes, Coins] }));
    void (() => Browser.runMain(game, { sounds: false }));
    // Run where it is made, as a page writes it, and so is a game of none.
    void (() =>
      Browser.runMain(
        Driver.run(
          App.define({
            plugins: [Sound.plugin],
            systems: [
              Sound.cues("br/Cues", Coins, ({ coin }) => [
                Sound.on(Scored, coin),
              ]),
            ],
          }),
          { hz: 60 }
        ).pipe(Seed.withSeed(0)),
        { sounds: [Coins] }
      ));
    void (() =>
      Browser.runMain(
        Driver.run(App.define({ plugins: [] }), { hz: 60 }).pipe(
          Seed.withSeed(0)
        )
      ));
    void (() =>
      Browser.runMain(
        game.pipe(Effect.provide(Browser.layer({ sounds: [Coins, Tunes] })))
      ));
    void (() =>
      Browser.runMain(
        game.pipe(Effect.provide(Audio.layerSound([Coins, Tunes])))
      ));
    // Not given one, it doesn't compile, and the error names the one:
    // Plays<"br/Tunes"> is not assignable to Plays<"br/Coins">.
    void (() =>
      Browser.runMain(
        // @ts-expect-error The page has no "br/Tunes".
        game,
        { sounds: [Coins] }
      ));
    // @ts-expect-error Nor any sheet.
    void (() => Browser.runMain(game));
    void (() =>
      Browser.runMain(
        // @ts-expect-error A list whose sheets' names are lost could be any.
        game,
        { sounds: [Coins, Tunes] as readonly Sound.Sheet[] }
      ));
    void (() =>
      Browser.runMain(
        // @ts-expect-error The page's layer has no "br/Coins".
        game.pipe(Effect.provide(Browser.layer({ sounds: [Tunes] })))
      ));
    void (() =>
      Browser.runMain(
        // @ts-expect-error Nor has its sound's.
        game.pipe(Effect.provide(Audio.layerSound([Tunes])))
      ));
    expect(Tunes.name).toBe("br/Tunes");
  });

  /** A game that plays a coin in each frame. */
  const Clinking = App.define({
    plugins: [Sound.plugin],
    systems: [
      System.frame("br/Clink", function* () {
        (yield* Sound.Player).play((yield* Sound.Clips(Coins)).coin);
      }),
    ],
  });

  it.effect(
    "is heard, and the devices read, by an app carried out of the scope it was made in, until the app is closed",
    () =>
      Effect.gen(function* () {
        const Plink = System.frame("br/Plink", function* () {
          if ((yield* Input.Keyboard).down("Space")) {
            (yield* Sound.Player).play((yield* Sound.Clips(Coins)).coin);
          }
        });
        const Game = App.define({
          plugins: [Input.plugin, Sound.plugin],
          systems: [Plink],
        });
        const page = makePage();
        const audio = makeAudio();
        // Made in a scope that has closed by the time the app is used.
        const app = yield* Effect.scoped(
          App.make(Game).pipe(
            Seed.withSeed(0),
            Effect.provide(
              Browser.layer({
                gamepads: () => [],
                sounds: [Coins],
                audio: () => audio,
                decode: decodeInto([]),
              }).pipe(
                Layer.provideMerge(Assets.layer(Assets.makeMemory(sounds)))
              )
            )
          )
        );
        yield* Effect.promise(() => settle());
        page.window.send("keydown", { code: "Space", repeat: false });
        yield* app.input();
        yield* app.tick(1 / 60);
        yield* app.frame();
        expect(audio.started).toEqual([
          {
            buffer: { samples: 3 },
            rate: 1,
            volume: 1,
            into: audio.destination,
          },
        ]);
        // Closed, it lets go of the page, and what is used after says so.
        yield* app.close;
        expect(page.window.total).toBe(0);
        expect(audio.closed).toBe(1);
        expect(yield* thrown(app.input())).toThrow(DEVICES_LET_GO);
        expect(yield* thrown(app.frame(1))).toThrow(LET_GO);
        expect(audio.started.length).toBe(1);
      })
  );

  it.effect(
    "lasts as long as the app, wherever it is provided, and refuses to play once the app is closed",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const audio = makeAudio();
        // Provided to the making of the app alone, in a scope of its own: both
        // end here.
        const app = yield* Effect.scoped(
          App.make(Clinking).pipe(
            Seed.withSeed(0),
            Effect.provide(
              Audio.layerSound([Coins], {
                window: page,
                audio: () => audio,
                decode: decodeInto([]),
              })
            ),
            Effect.provideService(Driver.Display, Driver.makeManualDisplay()),
            Effect.provide(Assets.layer(Assets.makeMemory(sounds)))
          )
        );
        yield* Effect.promise(() => settle());
        page.send("pointerdown");
        yield* app.frame();
        expect(audio.started).toEqual([
          {
            buffer: { samples: 3 },
            rate: 1,
            volume: 1,
            into: audio.destination,
          },
        ]);
        expect(audio.closed).toBe(0);
        yield* app.close;
        expect(audio.closed).toBe(1);
        expect(page.total).toBe(0);
        // A frame that plays a cue after that says so, where it would be heard
        // by nobody.
        expect(yield* thrown(app.frame(1))).toThrow(LET_GO);
        expect(audio.started.length).toBe(1);
        // Closing it again does nothing.
        yield* app.close;
        expect(audio.closed).toBe(1);
      })
  );

  it.effect(
    "is one audio for every app made under it, each file fetched once, and closed with the last of them",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const audio = makeAudio();
        let made = 0;
        const decoded: number[] = [];
        // Built once, as a program provides it, and its own scope closed at once.
        const provided = yield* Effect.scoped(
          Layer.build(
            Audio.layerSound([Coins], {
              window: page,
              audio: () => {
                made++;
                return audio;
              },
              decode: decodeInto(decoded),
            })
          )
        ).pipe(
          Effect.provideService(Driver.Display, Driver.makeManualDisplay()),
          Effect.provide(Assets.layer(Assets.makeMemory(sounds)))
        );
        const start = Effect.fnUntraced(function* () {
          const app = yield* App.make(Clinking).pipe(
            Seed.withSeed(0),
            Effect.provideContext(provided)
          );
          return { app, close: app.close };
        });
        const one = yield* start();
        const two = yield* start();
        yield* Effect.promise(() => settle());
        expect(decoded).toEqual([3]);
        expect(Object.fromEntries(page.listening)).toEqual({
          pointerdown: 1,
          keydown: 1,
        });
        page.send("pointerdown");
        expect(made).toBe(1);
        yield* one.app.frame();
        yield* two.app.frame();
        expect(audio.started.length).toBe(2);
        // The first app goes; the other still plays through the same audio, and
        // the one that went refuses to.
        yield* one.close;
        expect(audio.closed).toBe(0);
        yield* two.app.frame(1);
        expect(audio.started.length).toBe(3);
        expect(yield* thrown(one.app.frame(1))).toThrow(LET_GO);
        expect(audio.started.length).toBe(3);
        yield* two.close;
        expect(audio.closed).toBe(1);
        expect(made).toBe(1);
        expect(page.total).toBe(0);

        // An app made after that opens the page's audio again, and its files.
        const three = yield* start();
        yield* Effect.promise(() => settle());
        expect(decoded).toEqual([3, 3]);
        page.send("pointerdown");
        expect(made).toBe(2);
        yield* three.app.frame();
        expect(audio.started.length).toBe(4);
        yield* three.close;
        expect(audio.closed).toBe(2);
        expect(page.total).toBe(0);
      })
  );

  it.effect(
    "plays with no app through a player of the program's own, on the audio its apps play through, which it keeps open, with its music, from one app to the next",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const audio = makeAudio();
        let made = 0;
        const Title = Sound.sheet("br/Title", { theme: "/thud.wav" });
        const provided = yield* Effect.scoped(
          Layer.build(
            Audio.layerSound([Coins, Title], {
              window: page,
              audio: () => {
                made++;
                return audio;
              },
              decode: decodeInto([]),
            })
          )
        ).pipe(
          Effect.provideService(Driver.Display, Driver.makeManualDisplay()),
          Effect.provide(Assets.layer(Assets.makeMemory(sounds)))
        );
        // The title screen, opened for as long as the program runs: no app
        // is made.
        const program = Scope.makeUnsafe();
        const sound = yield* Sound.openPlayer.pipe(
          Scope.provide(program),
          Effect.provideContext(provided)
        );
        const { coin } = yield* Effect.provideContext(
          Sound.Clips(Coins),
          provided
        );
        const { theme } = yield* Effect.provideContext(
          Sound.Clips(Title),
          provided
        );
        yield* Effect.promise(() => settle());
        sound.music("menu", theme);
        page.send("pointerdown");
        sound.play(coin);
        expect(made).toBe(1);
        expect(audio.started).toEqual([
          {
            buffer: { samples: 3 },
            rate: 1,
            volume: 1,
            into: audio.destination,
          },
        ]);
        const menu = audio.loops[0]!;
        expect(menu.buffer).toEqual({ samples: 5 });

        // A run, then another: each plays through the same audio, which
        // stays open between them, and the theme plays on throughout.
        for (const run of [1, 2]) {
          const app = yield* App.make(Clinking).pipe(
            Seed.withSeed(0),
            Effect.provideContext(provided)
          );
          yield* app.frame();
          expect(audio.started.length).toBe(1 + run);
          expect(audio.started.at(-1)?.into).toBe(audio.destination);
          yield* app.close;
          expect(audio.closed).toBe(0);
        }
        expect(made).toBe(1);
        expect(audio.loops).toEqual([menu]);
        expect(menu.stopped).toBeUndefined();

        // The program ends: the theme stops at once, and the audio is closed.
        yield* Scope.close(program, Exit.void);
        expect(menu.stopped).toBe(0);
        expect(audio.closed).toBe(1);
        expect(page.total).toBe(0);
        expect(() => sound.play(coin)).toThrow(LET_GO);
      })
  );

  it.effect(
    "plays a sheet it was given, at the volumes of the buses a frame system sets: the music at half and the effects silent while both play",
    () =>
      Effect.gen(function* () {
        const page = new Listened();
        const audio = makeAudio();
        const app = yield* App.make(Menu.Game).pipe(
          Seed.withSeed(0),
          Effect.provide(
            Audio.layerSound([Menu.Sfx], {
              window: page,
              audio: () => audio,
              decode: decodeInto([]),
            })
          ),
          Effect.provideService(Driver.Display, Driver.makeManualDisplay()),
          Effect.provide(Assets.layer(Assets.makeMemory(sounds)))
        );
        yield* Effect.promise(() => settle());
        page.send("pointerdown");
        const caught = Effect.fnUntraced(function* () {
          yield* app.dispatch(Menu.Catch);
          yield* app.tick(1 / 60);
          yield* app.frame();
        });
        yield* caught();
        // The coin's file, at its own volume, and the theme on its way to its.
        expect(audio.started).toEqual([
          {
            buffer: { samples: 3 },
            rate: 1,
            volume: 1,
            into: audio.destination,
          },
        ]);
        const theme = audio.loops[0]!;
        expect(theme.buffer).toEqual({ samples: 5 });
        expect(theme.levels.at(-1)).toEqual(["ramp", 1, 0.5]);

        // The menu: the music at half, the effects off.
        yield* app.dispatch(Menu.Choose, { music: 0.5, effects: false });
        yield* caught();
        expect(audio.started.at(-1)?.volume).toBe(0);
        // The same theme, not begun again, at half, at once.
        expect(audio.loops.length).toBe(1);
        expect(theme.levels.at(-1)).toEqual(["ramp", 0.5, 0]);
        yield* app.close;
      })
  );
});
