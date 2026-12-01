import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Schema, Scope, Stream } from "effect";

import {
  Action,
  App,
  Commands,
  Component,
  Driver,
  Event,
  Field,
  Plugin,
  Query,
  Replay,
  Save,
  Singleton,
  State,
  System,
  Time,
  Timeline,
  View,
  World,
} from "../src/index.ts";
import { thrown } from "./checks.ts";

// --- a game with a heads-up display and a menu -------------------------------------
const Coin = Component.define("vw/Coin", { value: Field.i32 });
const Coins = Query.all(Coin);
const Purse = Singleton.define("vw/Purse", { gold: Field.i32 }, { gold: 0 });
const Phase = State.define("vw/Phase", ["title", "playing"]);

// What the UI may see.
const Hud = View.define("vw/Hud", { gold: 0, coins: 0 });
const Menu = View.define("vw/Menu", { phase: "title" as "title" | "playing" });
class TooPoor extends Schema.TaggedError<TooPoor>()("TooPoor", {}) {}
// What it may ask for.
// oxlint-disable-next-line arcadekit/no-empty-payload -- the log the test expects holds its payload as {}.
const Start = Action.define("vw/Start", { payload: Schema.Struct({}) });
const Buy = Action.define("vw/Buy", {
  payload: Schema.Struct({ price: Schema.Int }),
  error: TooPoor,
});
const Ping = Action.define("vw/Ping");

/** How often each view was worked out. */
const worked = { hud: 0, menu: 0 };
const ShowHud = View.publish(Hud, function* () {
  worked.hud++;
  return {
    gold: (yield* Singleton.Read(Purse)).gold,
    coins: (yield* Query.View(Coins)).count(),
  };
});
const ShowMenu = View.publish(Menu, function* () {
  worked.menu++;
  return { phase: (yield* State.Reader(Phase)).value };
});

/** A coin is worth one more gold each tick it is kept, while the game is played. */
const Earn = System.tick("vw/Earn", function* () {
  const purse = yield* Singleton.Write(Purse);
  let earned = 0;
  (yield* Query.View(Coins)).each((coin) => {
    earned += coin.value;
  });
  if (earned > 0) {
    purse.gold += earned;
  }
}).pipe(System.runIf(State.is(Phase, "playing")));

let pings = 0;
const Game = Plugin.make("vw/Game", {
  plugins: [View.plugin],
  systems: [Earn, ShowHud, ShowMenu],
  handlers: [
    Action.handler(Start, function* () {
      (yield* State.Setter(Phase)).set("playing");
    }),
    Action.handler(Buy, function* ({ price }) {
      const purse = yield* Singleton.Write(Purse);
      if (purse.gold < price) {
        return yield* TooPoor.make({});
      }
      purse.gold -= price;
      (yield* Commands.spawns(Coin)).spawn(Coin.of({ value: 1 }));
    }),
    Action.handler(Ping, function* () {
      pings++;
    }),
  ],
});
/** The game a UI is made for: `play` begins it as it is told. */
const Played = App.define({ plugins: [Game] });

/** What a game begins with: coins of these values, and gold in the purse. */
interface Begun {
  readonly coins?: readonly number[];
  readonly gold?: number;
}
const begun = ({ coins = [], gold }: Begun) =>
  Plugin.make("vw/Begun", {
    setup: Effect.gen(function* () {
      const commands = yield* Commands.spawns(Coin);
      for (const value of coins) {
        commands.spawn(Coin.of({ value }));
      }
      if (gold !== undefined) {
        (yield* Singleton.Write(Purse)).gold = gold;
      }
    }),
  });

/** What a UI of the game above may send. */
type Sends = typeof Start | typeof Buy | typeof Ping;

/** A UI that keeps the bridge its app hands it, and does nothing else. */
const keeper = <S extends Action.Any = never>() => {
  const handed: View.Bridge<S>[] = [];
  return {
    mount: (ui: View.Bridge<S>): void => {
      handed.push(ui);
    },
    /** The bridge it was handed last. */
    ui: () => handed.at(-1)!,
  };
};

const play = Effect.fnUntraced(function* (
  mount: ((ui: View.Bridge<Sends>) => void) | undefined,
  { seed = 1, ...start }: Begun & { readonly seed?: number } = {}
) {
  worked.hud = 0;
  worked.menu = 0;
  const game = App.define({ plugins: [Game, begun(start)] });
  const made = App.make(game, { seed, hashEvery: 1 });
  return yield* mount === undefined
    ? made
    : made.pipe(Effect.provide(View.mount(game, mount)));
});

/** Plays the game above with a UI, and returns the app and the bridge it handed the UI. */
const playWithUi = Effect.fnUntraced(function* (
  start?: Parameters<typeof play>[1]
) {
  const kept = keeper<Sends>();
  const app = yield* play(kept.mount, start);
  return { app, ui: kept.ui() };
});

// What the game above has no handler for.
const Unknown = Action.define("vw/Unknown");

const isAction = (entry: Action.LogEntry): entry is Action.Logged =>
  !Action.isHashCheck(entry);

const coinsOf = Effect.fnUntraced(function* (app: App.Any) {
  return (yield* app.read(Query.View(Coins))).count();
});
const goldOf = Effect.fnUntraced(function* (app: App.Any) {
  return (yield* app.read(Singleton.Read(Purse))).gold;
});
const hashOf = Effect.fnUntraced(function* (app: App.Any) {
  return (yield* app.read(World)).hash();
});

/**
 * A UI that only notes what it is told: `now`, the value it is handed when it
 * subscribes, and `heard`, each value published after.
 */
const listen = <A>(ui: View.Bridge, view: View.View<A>) => {
  const heard: A[] = [];
  const stop = ui.subscribe(view, (value) => {
    heard.push(value);
  });
  const now = heard.splice(0);
  expect(now).toHaveLength(1);
  return { heard, now: now[0]!, stop };
};

describe("a view", () => {
  it.effect(
    "has its initial value until the game publishes, and then what the game last said",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* playWithUi({ coins: [5] });
        // Making the app publishes nothing: a frame does.
        expect(ui.get(Hud)).toEqual({ gold: 0, coins: 0 });
        expect(ui.get(Hud)).toBe(Hud.initial);
        expect(ui.get(Menu)).toEqual({ phase: "title" });
        yield* app.frame();
        expect(ui.get(Hud)).toEqual({ gold: 0, coins: 1 });
        expect(ui.get(Menu)).toEqual({ phase: "title" });
        yield* app.dispatch(Start, {});
        yield* app.tick(1);
        // A tick publishes nothing either.
        expect(ui.get(Hud)).toEqual({ gold: 0, coins: 1 });
        yield* app.frame();
        expect(ui.get(Hud)).toEqual({ gold: 5, coins: 1 });
        expect(ui.get(Menu)).toEqual({ phase: "playing" });
      })
  );

  it.effect(
    "is published once per frame, and only when it changed: a value that did not change costs the UI nothing",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* playWithUi({ coins: [2] });
        const hud = listen(ui, Hud);
        const menu = listen(ui, Menu);
        yield* app.frame();
        // The menu is as it was at first: nobody is told. The display is not.
        expect(menu.heard).toEqual([]);
        expect(hud.heard).toEqual([{ gold: 0, coins: 1 }]);
        const shown = ui.get(Hud);
        const first = ui.get(Menu);
        // Frames, and ticks of a game that is not played yet: nothing changes.
        for (let i = 0; i < 20; i++) {
          yield* app.tick(1);
          yield* app.frame();
          yield* app.frame(0.5);
        }
        expect(hud.heard.length).toBe(1);
        expect(menu.heard.length).toBe(0);
        // What the UI holds is the very object it held: `===` tells it so.
        expect(ui.get(Hud)).toBe(shown);
        expect(ui.get(Menu)).toBe(first);
        expect(first).toBe(Menu.initial);
        // The game worked each out every frame; that is all it cost.
        expect(worked).toEqual({ hud: 41, menu: 41 });
        yield* app.dispatch(Start, {});
        // Several ticks, then one frame: told once, of the latest.
        yield* app.tick(1);
        yield* app.tick(1);
        yield* app.tick(1);
        yield* app.frame();
        expect(hud.heard).toEqual([
          { gold: 0, coins: 1 },
          { gold: 6, coins: 1 },
        ]);
        expect(menu.heard).toEqual([{ phase: "playing" }]);
        expect(ui.get(Hud)).not.toBe(shown);
        // And once more, nothing.
        yield* app.frame(0.3);
        yield* app.frame(0.6);
        expect(hud.heard.length).toBe(2);
        expect(menu.heard.length).toBe(1);
      })
  );

  it.effect(
    "is compared as data, however deep, and not by the object that holds it",
    () =>
      Effect.gen(function* () {
        const Board = View.define("vw/Board", {
          rows: [[0, 0]] as number[][],
          turn: { player: 1, note: undefined as string | undefined },
        });
        const values = [
          { rows: [[0, 0]], turn: { player: 1, note: undefined } },
          { rows: [[0, 0]], turn: { player: 1, note: undefined } },
          { rows: [[0, 1]], turn: { player: 1, note: undefined } },
          { rows: [[0, 1]], turn: { player: 1, note: undefined } },
          { rows: [[0, 1], []], turn: { player: 1, note: undefined } },
          { rows: [[0, 1], []], turn: { player: 2, note: undefined } },
          { rows: [[0, 1], []], turn: { player: 2, note: "check" } },
          { rows: [[0, 1], []], turn: { player: 2, note: "check" } },
        ];
        let frame = 0;
        const Show = View.publish(Board, function* () {
          return values[frame]!;
        });
        const Boards = App.define({ plugins: [View.plugin], systems: [Show] });
        const kept = keeper();
        const app = yield* App.make(Boards).pipe(
          Effect.provide(View.mount(Boards, kept.mount))
        );
        const ui = kept.ui();
        const { heard } = listen(ui, Board);
        for (frame = 0; frame < values.length; frame++) {
          yield* app.frame();
        }
        expect(heard).toEqual([values[2], values[4], values[5], values[6]]);
        expect(heard[0]).toBe(values[2]);
        expect(ui.get(Board)).toBe(values[6]);
      })
  );

  it.effect(
    "is told to every listener there is, and to none that has stopped",
    () =>
      Effect.gen(function* () {
        // A coin can be found, and every coin lost.
        const Find = Action.define("vw/Find", {
          payload: Schema.Struct({ value: Schema.Int }),
        });
        const Lose = Action.define("vw/Lose");
        const Chance = Plugin.make("vw/Chance", {
          handlers: [
            Action.handler(Find, function* ({ value }) {
              (yield* Commands.spawns(Coin)).spawn(Coin.of({ value }));
            }),
            Action.handler(Lose, function* () {
              const commands = yield* Commands;
              for (const coin of (yield* Query.View(Coins)).entities()) {
                commands.despawn(coin);
              }
            }),
          ],
        });
        const Lucky = App.define({ plugins: [Game, Chance] });
        const kept = keeper();
        const app = yield* App.make(Lucky).pipe(
          Effect.provide(View.mount(Lucky, kept.mount))
        );
        const ui = kept.ui();
        const a = listen(ui, Hud);
        const b = listen(ui, Hud);
        yield* app.dispatch(Find, { value: 1 });
        yield* app.frame();
        expect(a.heard).toEqual([{ gold: 0, coins: 1 }]);
        expect(b.heard).toEqual(a.heard);
        a.stop();
        // Stopping twice is stopping once.
        a.stop();
        yield* app.dispatch(Lose);
        yield* app.frame();
        expect(a.heard.length).toBe(1);
        expect(b.heard).toEqual([
          { gold: 0, coins: 1 },
          { gold: 0, coins: 0 },
        ]);
        // A listener that stops itself, or another, while being told.
        const order: string[] = [];
        // Each is handed the value at once, and acts only on what is published.
        let published = false;
        let stopLater = (): void => {};
        const stopOnce = ui.subscribe(Hud, () => {
          if (published) {
            order.push("once");
            stopOnce();
            stopLater();
          }
        });
        stopLater = ui.subscribe(Hud, () => {
          if (published) {
            order.push("later");
          }
        });
        published = true;
        yield* app.dispatch(Find, { value: 1 });
        yield* app.frame();
        yield* app.dispatch(Find, { value: 1 });
        yield* app.frame();
        expect(order).toEqual(["once"]);
        expect(b.heard.length).toBe(4);
      })
  );

  it.effect(
    "hands a subscriber its value at once: the initial one, then the last one published",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* playWithUi({ coins: [1] });
        expect(listen(ui, Hud).now).toBe(Hud.initial);
        yield* app.frame();
        expect(listen(ui, Hud).now).toEqual({ gold: 0, coins: 1 });
        expect(listen(ui, Hud).now).toBe(ui.get(Hud));
      })
  );

  it.effect(
    "fails the frame with what a listener threw, once every other listener was told",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* playWithUi({ coins: [1] });
        // One that throws at once throws to the UI, and isn't subscribed.
        expect(() =>
          ui.subscribe(Hud, () => {
            throw new Error("no label yet");
          })
        ).toThrow("no label yet");
        // These throw on the value the frame publishes, and not on the one
        // they are handed at once.
        ui.subscribe(Hud, ({ coins }) => {
          if (coins > 0) {
            throw new Error("the label is gone");
          }
        });
        const after = listen(ui, Hud);
        // A second one that throws: it is the first that the frame fails with.
        ui.subscribe(Hud, ({ coins }) => {
          if (coins > 0) {
            throw new Error("and so is the button");
          }
        });
        expect(yield* thrown(app.frame())).toThrow("the label is gone");
        expect(after.heard).toEqual([{ gold: 0, coins: 1 }]);
        // The value was published: the next frame has nothing new to say.
        expect(ui.get(Hud)).toEqual({ gold: 0, coins: 1 });
        yield* app.frame();
        expect(after.heard.length).toBe(1);
      })
  );

  it.effect("is not worked out at all where there is no UI", () =>
    Effect.gen(function* () {
      const app = yield* play(undefined, { coins: [1] });
      for (let i = 0; i < 5; i++) {
        yield* app.tick(1);
        yield* app.frame();
      }
      expect(worked).toEqual({ hud: 0, menu: 0 });
      // With one that watches both, once per frame.
      const { app: withUi, ui } = yield* playWithUi();
      listen(ui, Hud);
      listen(ui, Menu);
      yield* withUi.frame();
      yield* withUi.frame();
      expect(worked).toEqual({ hud: 2, menu: 2 });
    })
  );

  it.effect(
    "is not worked out while the UI does not watch it, and is again once it does",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* playWithUi({ coins: [1] });
        yield* app.dispatch(Start, {});
        yield* app.tick(1);
        yield* app.frame();
        yield* app.frame();
        expect(worked).toEqual({ hud: 0, menu: 0 });
        // Read without listening: what it had, and worked out at the next frame.
        expect(ui.get(Hud)).toBe(Hud.initial);
        yield* app.frame();
        yield* app.frame();
        expect(worked).toEqual({ hud: 1, menu: 0 });
        expect(ui.get(Hud)).toEqual({ gold: 1, coins: 1 });
        yield* app.tick(1);
        yield* app.frame();
        const hud = listen(ui, Hud);
        // The frame after the tick worked it out because it was read; now it
        // is listened to, it is worked out each frame.
        yield* app.tick(1);
        yield* app.frame();
        yield* app.frame();
        expect(worked).toEqual({ hud: 4, menu: 0 });
        expect(hud.heard).toEqual([{ gold: 3, coins: 1 }]);
        hud.stop();
        yield* app.tick(1);
        yield* app.frame();
        expect(worked).toEqual({ hud: 4, menu: 0 });
        expect(ui.get(Hud)).toEqual({ gold: 3, coins: 1 });
      })
  );

  it.effect(
    "given `when`, is worked out again only when what `when` returns changed",
    () =>
      Effect.gen(function* () {
        let bodies = 0;
        const Quit = Action.define("vw/QuitWhen");
        const Shown = View.publish(
          Menu,
          {
            when: function* () {
              return (yield* State.Reader(Phase)).value;
            },
          },
          function* () {
            bodies++;
            return { phase: (yield* State.Reader(Phase)).value };
          }
        );
        const Rules = Plugin.make("vw/When", {
          plugins: [View.plugin],
          systems: [Shown],
          handlers: [
            Action.handler(Start, function* () {
              (yield* State.Setter(Phase)).set("playing");
            }),
            Action.handler(Quit, function* () {
              (yield* State.Setter(Phase)).set("title");
            }),
          ],
        });
        const Gated = App.define({ plugins: [Rules] });
        const kept = keeper<typeof Start | typeof Quit>();
        const app = yield* App.make(Gated).pipe(
          Effect.provide(View.mount(Gated, kept.mount))
        );
        const { heard } = listen(kept.ui(), Menu);
        for (let i = 0; i < 5; i++) {
          yield* app.tick(1);
          yield* app.frame();
        }
        expect(bodies).toBe(1);
        yield* app.dispatch(Start, {});
        yield* app.tick(1);
        yield* app.frame();
        yield* app.frame();
        expect(bodies).toBe(2);
        yield* app.dispatch(Quit);
        yield* app.tick(1);
        yield* app.frame();
        expect(bodies).toBe(3);
        expect(heard).toEqual([{ phase: "playing" }, { phase: "title" }]);
        expect(Shown.name).toBe("View.publish(vw/Menu)");

        View.publish(
          Menu,
          {
            // @ts-expect-error `when` reads the game, and cannot change it
            when: function* () {
              return (yield* Singleton.Write(Purse)).gold;
            },
          },
          function* () {
            return Menu.initial;
          }
        );
      })
  );

  it("refuses a singleton read whole as its value and as what `when` returns, and takes its fields", () => {
    const Gold = View.define("vw/Gold", { gold: 0 });
    // The world's own object is the same every frame, so it would never
    // differ, and the view would keep its first value.
    View.publish(
      Gold,
      {
        // @ts-expect-error a singleton read whole, from `when`
        when: function* () {
          return yield* Singleton.Read(Purse);
        },
      },
      function* () {
        return { gold: (yield* Singleton.Read(Purse)).gold };
      }
    );
    View.publish(
      Gold,
      // @ts-expect-error a singleton read whole, as the view's value
      function* () {
        return yield* Singleton.Read(Purse);
      }
    );
    View.publish(
      Gold,
      {
        // @ts-expect-error a singleton read whole, in a union
        when: function* () {
          const purse = yield* Singleton.Read(Purse);
          return purse.gold > 3 ? purse : undefined;
        },
      },
      function* () {
        return { gold: 0 };
      }
    );
    View.publish(
      Gold,
      {
        // @ts-expect-error a singleton read whole, in a tuple
        when: function* () {
          return [
            yield* Singleton.Read(Purse),
            (yield* State.Reader(Phase)).value,
          ] as const;
        },
      },
      function* () {
        return { gold: 0 };
      }
    );
    View.publish(
      Gold,
      {
        // @ts-expect-error a singleton read whole, in an object
        when: function* () {
          return { purse: yield* Singleton.Read(Purse) };
        },
      },
      function* () {
        return { gold: 0 };
      }
    );

    View.publish(
      Gold,
      {
        // @ts-expect-error a singleton read whole, four levels down
        when: function* () {
          return { a: { b: { c: { purse: yield* Singleton.Read(Purse) } } } };
        },
      },
      function* () {
        return { gold: 0 };
      }
    );
    View.publish(
      Gold,
      {
        // @ts-expect-error a singleton read whole, seven levels down
        when: function* () {
          return [
            [[{ a: { b: { c: yield* Singleton.Read(Purse) } } }]],
          ] as const;
        },
      },
      function* () {
        return { gold: 0 };
      }
    );
    View.publish(
      Gold,
      {
        // @ts-expect-error a singleton read whole from the world
        when: function* () {
          return (yield* World).singleton(Purse);
        },
      },
      function* () {
        return { gold: 0 };
      }
    );
    View.publish(
      Gold,
      // @ts-expect-error a singleton read whole from the world, as the value
      function* () {
        return (yield* World).singleton(Purse);
      }
    );
    System.frame("vw/PublishWhole", function* () {
      const port = yield* View.Port;
      // @ts-expect-error a singleton read whole, published through the port
      port.publish(Gold, yield* Singleton.Read(Purse));
      port.publish(Gold, { gold: (yield* World).singleton(Purse).gold });
    });

    // A field, a spread and a value built from them are data.
    interface Branch {
      readonly label: string;
      readonly children: readonly Branch[];
    }
    const Tree = View.define<Branch>("vw/Tree", { label: "", children: [] });
    const Rows = View.define("vw/Rows", {
      rows: [] as readonly { readonly gold: number }[],
    });
    const taken = [
      View.publish(
        Gold,
        {
          when: function* () {
            return (yield* Singleton.Read(Purse)).gold;
          },
        },
        function* () {
          return { ...(yield* Singleton.Read(Purse)) };
        }
      ),
      View.publish(
        Gold,
        {
          when: function* () {
            return {
              purse: { ...(yield* Singleton.Read(Purse)) },
              tags: ["gold"],
              seen: new Map([["gold", (yield* Singleton.Read(Purse)).gold]]),
            };
          },
        },
        function* () {
          const { gold } = yield* Singleton.Read(Purse);
          return { gold };
        }
      ),
      View.publish(Rows, function* () {
        const { gold } = yield* Singleton.Read(Purse);
        return { rows: [gold, gold * 2].map((one) => ({ gold: one })) };
      }),
      View.publish(Tree, function* () {
        const { gold } = yield* Singleton.Read(Purse);
        return { label: `${gold}`, children: [{ label: "", children: [] }] };
      }),
    ];
    expect(taken.map((system) => system.name)).toEqual([
      "View.publish(vw/Gold)",
      "View.publish(vw/Gold)",
      "View.publish(vw/Rows)",
      "View.publish(vw/Tree)",
    ]);
  });

  it.effect(
    "given `when`, shows what its body last said even after a reset, though `when` returns what it did",
    () =>
      Effect.gen(function* () {
        let bodies = 0;
        const Quit = Action.define("vw/QuitWhenReset", {
          // oxlint-disable-next-line arcadekit/no-empty-payload -- it is dispatched with {} in one loop with vw/Start, which keeps {}.
          payload: Schema.Struct({}),
        });
        const Shown = View.publish(
          Hud,
          {
            when: function* () {
              return (yield* Singleton.Read(Purse)).gold;
            },
          },
          function* () {
            bodies++;
            return { gold: (yield* Singleton.Read(Purse)).gold, coins: 0 };
          }
        ).pipe(
          System.runIf(State.is(Phase, "playing")),
          System.otherwise(View.reset(Hud))
        );
        const Rules = Plugin.make("vw/WhenReset", {
          plugins: [View.plugin],
          systems: [Shown],
          handlers: [
            Action.handler(Start, function* () {
              (yield* State.Setter(Phase)).set("playing");
            }),
            Action.handler(Quit, function* () {
              (yield* State.Setter(Phase)).set("title");
            }),
          ],
        });
        const Reset = App.define({ plugins: [Rules, begun({ gold: 9 })] });
        const kept = keeper<typeof Start | typeof Quit>();
        const app = yield* App.make(Reset).pipe(
          Effect.provide(View.mount(Reset, kept.mount))
        );
        const { heard } = listen(kept.ui(), Hud);
        for (const action of [Start, Quit, Start]) {
          yield* app.dispatch(action, {});
          yield* app.tick(1);
          yield* app.frame();
        }
        expect(bodies).toBe(1);
        expect(heard).toEqual([{ gold: 9, coins: 0 }, Hud.initial, heard[0]]);
      })
  );

  it.effect(
    "keeps the value it had while the system that publishes it does not run",
    () =>
      Effect.gen(function* () {
        const Shown = View.publish(Hud, function* () {
          return { gold: (yield* Singleton.Read(Purse)).gold, coins: 0 };
        }).pipe(System.runIf(State.is(Phase, "playing")));
        const Rules = Plugin.make("vw/Gated", {
          plugins: [View.plugin],
          systems: [Shown],
          handlers: [
            Action.handler(Start, function* () {
              (yield* State.Setter(Phase)).set("playing");
            }),
          ],
        });
        const Gated = App.define({ plugins: [Rules, begun({ gold: 9 })] });
        const kept = keeper();
        const app = yield* App.make(Gated).pipe(
          Effect.provide(View.mount(Gated, kept.mount))
        );
        const { heard } = listen(kept.ui(), Hud);
        const ui = kept.ui();
        yield* app.frame();
        expect(heard).toEqual([]);
        expect(ui.get(Hud)).toBe(Hud.initial);
        yield* app.dispatch(Start, {});
        yield* app.tick(1);
        yield* app.frame();
        expect(heard).toEqual([{ gold: 9, coins: 0 }]);
        expect(Shown.name).toBe("View.publish(vw/Hud)");
        expect(Shown.stage).toBe("frame");
      })
  );

  it.effect(
    "is put back to its first value while its system does not run, when the system says so",
    () =>
      Effect.gen(function* () {
        // oxlint-disable-next-line arcadekit/no-empty-payload -- it is dispatched with {} in one step with vw/Start, which keeps {}.
        const Quit = Action.define("vw/Quit", { payload: Schema.Struct({}) });
        const Shown = View.publish(Hud, function* () {
          return { gold: (yield* Singleton.Read(Purse)).gold, coins: 0 };
        }).pipe(
          System.runIf(State.is(Phase, "playing")),
          System.otherwise(View.reset(Hud))
        );
        const Rules = Plugin.make("vw/Reset", {
          plugins: [View.plugin],
          systems: [Shown],
          handlers: [
            Action.handler(Start, function* () {
              (yield* State.Setter(Phase)).set("playing");
            }),
            Action.handler(Quit, function* () {
              (yield* State.Setter(Phase)).set("title");
            }),
          ],
        });
        const Reset = App.define({ plugins: [Rules, begun({ gold: 9 })] });
        const kept = keeper();
        const made = App.make(Reset);
        const app = yield* made.pipe(
          Effect.provide(View.mount(Reset, kept.mount))
        );
        const ui = kept.ui();
        const { heard } = listen(ui, Hud);
        const step = Effect.fnUntraced(function* (
          action?: typeof Start | typeof Quit
        ) {
          if (action !== undefined) {
            yield* app.dispatch(action, {});
          }
          yield* app.tick(1);
          yield* app.frame();
        });
        // At the title it is what it was defined as, and nobody is told so.
        yield* step();
        yield* step();
        expect(heard).toEqual([]);
        yield* step(Start);
        expect(heard).toEqual([{ gold: 9, coins: 0 }]);
        // The game goes back to the title: the gold of the game that was left
        // is not left on the screen. Told once, however long it stays there.
        yield* step(Quit);
        yield* step();
        yield* step();
        expect(heard).toEqual([{ gold: 9, coins: 0 }, Hud.initial]);
        expect(ui.get(Hud)).toBe(Hud.initial);
        yield* step(Start);
        expect(heard.at(-1)).toEqual({ gold: 9, coins: 0 });
        // Where no UI is there, it publishes to nobody and asks nothing more
        // than the port.
        const alone = yield* made;
        yield* alone.dispatch(Start, {});
        yield* alone.tick(1);
        yield* alone.frame();
        yield* alone.dispatch(Quit, {});
        yield* alone.tick(1);
        yield* alone.frame();
        const needs: Effect.Effect<void, never, View.Port> = View.reset(Hud);
        expect(Effect.isEffect(needs)).toBe(true);
      })
  );

  it.effect(
    "can be published by a frame system of the game's own, through the port, and not from the tick",
    () =>
      Effect.gen(function* () {
        const told: boolean[] = [];
        const Own = System.frame("vw/Own", function* () {
          const port = yield* View.Port;
          const { tick } = yield* Time;
          told.push(port.publish(Hud, { gold: tick, coins: 0 }));
        });
        const Owned = App.define({ plugins: [View.plugin], systems: [Own] });
        const kept = keeper();
        const app = yield* App.make(Owned).pipe(
          Effect.provide(View.mount(Owned, kept.mount))
        );
        const { heard } = listen(kept.ui(), Hud);
        yield* app.frame();
        yield* app.tick(1);
        yield* app.frame();
        yield* app.frame();
        // Whether each was news: the first is what the view was at first.
        expect(told).toEqual([false, true, false]);
        expect(heard).toEqual([{ gold: 1, coins: 0 }]);

        System.tick(
          "vw/InTick",
          // @ts-expect-error a view is published from the frame
          function* () {
            (yield* View.Port).publish(Hud, { gold: 1, coins: 1 });
          }
        );
      })
  );

  it.effect(
    "is known by its name: a bridge refuses two different views with one",
    () =>
      Effect.gen(function* () {
        const { ui } = yield* playWithUi();
        const twin = View.define("vw/Hud", { gold: 0, coins: 0 });
        ui.get(Hud);
        expect(() => ui.get(twin)).toThrow(
          'Two different views are both named "vw/Hud"'
        );
        expect(() => ui.subscribe(twin, () => {})).toThrow("vw/Hud");
        // On another bridge it is the first of its name.
        expect((yield* playWithUi()).ui.get(twin)).toBe(twin.initial);
      })
  );
});

describe("a view's changes", () => {
  it.effect(
    "are its value now, then each new one: a reader that is behind gets the latest, and the view is worked out only while the Stream runs",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* playWithUi({ coins: [1] });
        yield* app.dispatch(Start, {});
        const frame = Effect.fnUntraced(function* () {
          yield* app.tick(1);
          yield* app.frame();
        });
        // Nobody reads it yet: it is not worked out.
        yield* frame();
        expect(worked.hud).toBe(0);

        const scope = yield* Scope.make();
        const pull = yield* Stream.toPull(ui.changes(Hud)).pipe(
          Scope.provide(scope)
        );
        // The value now, before any frame publishes it.
        expect(yield* pull).toEqual([Hud.initial]);
        // Three frames, each with a new value, before the reader comes back:
        // it gets the last, and none of the two before it.
        for (let i = 0; i < 3; i++) {
          yield* frame();
        }
        expect(worked.hud).toBe(3);
        expect(yield* pull).toEqual([{ gold: 4, coins: 1 }]);
        yield* frame();
        expect(yield* pull).toEqual([{ gold: 5, coins: 1 }]);

        // Ended, the Stream no longer watches the view.
        yield* Scope.close(scope, Exit.void);
        yield* frame();
        yield* frame();
        expect(worked.hud).toBe(4);
      })
  );
});

describe("what the UI sends", () => {
  it.effect(
    "is heard when the input stage runs, which a tick alone does not, and by a replay not at all",
    () =>
      Effect.gen(function* () {
        // The game, begun with gold to spend.
        const Funded = App.define({ plugins: [Game, begun({ gold: 5 })] });
        const kept = keeper<Sends>();
        const app = yield* App.make(Funded, {
          seed: 1,
          hashEvery: 1,
        }).pipe(Effect.provide(View.mount(Funded, kept.mount)));
        const ui = kept.ui();
        yield* ui.send(Buy, { price: 3 });
        yield* ui.send(Start, {});
        // A tick alone hears none of it.
        yield* app.tick(1);
        expect(yield* goldOf(app)).toBe(5);
        yield* app.input();
        yield* app.tick(1);
        expect(yield* coinsOf(app)).toBe(1);
        expect(yield* goldOf(app)).toBe(3);
        const recording = yield* Replay.record(app);
        expect(
          recording.log
            .filter((entry) => !Action.isHashCheck(entry))
            .map((entry) => (Action.isHashCheck(entry) ? "" : entry.name))
        ).toEqual(["vw/Buy", "vw/Start"]);
        // A replay with a UI of its own that is sending things is told what
        // the log says and nothing else.
        // oxlint-disable-next-line arcadekit/no-run-in-tests -- View.mount hands the UI its bridge outside any Effect.
        const runSync = Effect.runSyncWith(yield* Effect.context());
        const sending = View.mount(Funded, (other) => {
          runSync(other.send(Buy, { price: 1 }));
          runSync(other.send(Buy, { price: 1 }));
        });
        const again = yield* Replay.verify(recording, Funded, {
          hashEvery: 1,
        }).pipe(Effect.provide(sending));
        expect(yield* hashOf(again)).toBe(yield* hashOf(app));
        expect(yield* coinsOf(again)).toBe(1);
        expect(
          again.actionLog.filter((entry) => !Action.isHashCheck(entry)).length
        ).toBe(2);
      })
  );

  it.effect(
    "is issued before the next tick, in the order it was sent, and is in the log like any input",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* playWithUi({ gold: 5 });
        listen(ui, Menu);
        yield* ui.send(Buy, { price: 3 });
        yield* ui.send(Start, {});
        yield* ui.send(Buy, { price: 4 });
        // Nothing happens until the game takes it.
        expect(
          app.actionLog.filter((entry) => !Action.isHashCheck(entry))
        ).toEqual([]);
        expect(yield* goldOf(app)).toBe(5);
        yield* app.input();
        expect(
          app.actionLog.filter((entry) => !Action.isHashCheck(entry))
        ).toEqual([
          { tick: 0, name: "vw/Buy", payload: { price: 3 }, queued: true },
          { tick: 0, name: "vw/Start", payload: {}, queued: true },
          { tick: 0, name: "vw/Buy", payload: { price: 4 }, queued: true },
        ]);
        // Applied by the tick: the second purchase is refused by the rules.
        yield* app.tick(1);
        expect(yield* coinsOf(app)).toBe(1);
        // Three spent, and one earned by the coin it bought, once the game began.
        expect(yield* goldOf(app)).toBe(3);
        yield* app.frame();
        expect(ui.get(Menu)).toEqual({ phase: "playing" });
        const logged = app.actionLog.filter(
          (entry): entry is Action.Logged => !Action.isHashCheck(entry)
        );
        expect(logged.map((entry) => entry.refused)).toEqual([
          undefined,
          undefined,
          "TooPoor",
        ]);
        // Taken once: the next run of the stage has nothing to issue.
        yield* app.input();
        yield* app.tick(1);
        expect(
          app.actionLog.filter((entry) => !Action.isHashCheck(entry)).length
        ).toBe(3);
      })
  );

  it.effect("needs no payload for an action that takes none", () =>
    Effect.gen(function* () {
      const { app, ui } = yield* playWithUi();
      pings = 0;
      yield* ui.send(Ping);
      yield* ui.send(Ping, undefined);
      yield* app.input();
      yield* app.tick(1);
      expect(pings).toBe(2);
      // @ts-expect-error Buy needs its price
      void ui.send(Buy);
      // @ts-expect-error and of the right type
      void ui.send(Buy, { price: "three" });
    })
  );

  it.effect(
    "with a payload its schema refuses, is refused where it is sent, and the game plays on",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* playWithUi({ gold: 5 });
        // The compiler takes 1.5 for a number; the schema wants a whole one.
        const refused = yield* Effect.exit(ui.send(Buy, { price: 1.5 }));
        const bought = yield* Effect.exit(ui.send(Buy, { price: 3 }));
        yield* app.input();
        yield* app.tick(1);
        expect(refused).toEqual(
          Exit.fail(
            Action.InvalidPayload.make({
              action: "vw/Buy",
              message: 'Expected an integer\n  at ["price"]',
            })
          )
        );
        expect(bought).toEqual(Exit.void);
        // Neither queued nor logged: only the purchase the schema took.
        expect(app.actionLog.filter(isAction)).toEqual([
          { tick: 0, name: "vw/Buy", payload: { price: 3 }, queued: true },
        ]);
        expect(yield* goldOf(app)).toBe(2);
      })
  );

  it.effect(
    "can be sent as the UI is mounted, and is heard before the first tick",
    () =>
      Effect.gen(function* () {
        // oxlint-disable-next-line arcadekit/no-run-in-tests -- View.mount hands the UI its bridge outside any Effect.
        const runSync = Effect.runSyncWith(yield* Effect.context());
        const app = yield* play((ui) => {
          runSync(ui.send(Start, {}));
        });
        yield* app.input();
        yield* app.tick(1);
        expect(app.actionLog.filter(isAction).map((e) => e.name)).toEqual([
          "vw/Start",
        ]);
      })
  );

  it.effect(
    "is issued by a driver before each tick, so a button is as good as a key",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* playWithUi();
        const advance = Driver.fixedStep(app, { hz: 10 });
        const menu = listen(ui, Menu);
        yield* advance(0.1);
        expect(menu.heard).toEqual([]);
        yield* ui.send(Start, {});
        // A frame in which no tick is due issues nothing, and loses nothing.
        yield* advance(0.01);
        expect(menu.heard).toEqual([]);
        yield* advance(0.1);
        expect(menu.heard).toEqual([{ phase: "playing" }]);
      })
  );

  it.effect(
    "replays with no UI: the log holds what it sent, and the game goes the same way",
    () =>
      Effect.gen(function* () {
        // The game, begun with a coin.
        const Kept = App.define({ plugins: [Game, begun({ coins: [1] })] });
        const start = { seed: 11, hashEvery: 1 } as const;
        const kept = keeper<Sends>();
        const app = yield* App.make(Kept, start).pipe(
          Effect.provide(View.mount(Kept, kept.mount))
        );
        const ui = kept.ui();
        const hashes: number[] = [];
        const step = Effect.fnUntraced(function* () {
          yield* app.input();
          yield* app.tick(1);
          yield* app.frame();
          hashes.push(yield* hashOf(app));
        });
        yield* step();
        yield* ui.send(Start, {});
        yield* step();
        yield* step();
        yield* ui.send(Buy, { price: 2 });
        yield* ui.send(Buy, { price: 50 });
        yield* step();
        yield* step();
        expect(yield* coinsOf(app)).toBe(2);

        // No bridge, no input stage and no frame: a server, or a replay.
        const played = yield* Replay.record(app);
        const again = yield* Replay.verify(played, Kept, {
          hashEvery: 1,
        });
        expect(yield* hashOf(again)).toBe(hashes.at(-1));
        expect(yield* coinsOf(again)).toBe(2);
        // And the same game with no UI at all, given nothing, differs.
        const idle = yield* App.make(Kept, start);
        for (let i = 0; i < 5; i++) {
          yield* idle.input();
          yield* idle.tick(1);
          yield* idle.frame();
        }
        expect(yield* hashOf(idle)).not.toBe(hashes.at(-1));
      })
  );

  it.effect(
    "is an action its game has a handler for: any other does not compile",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* playWithUi();
        listen(ui, Menu);
        yield* ui.send(Start, {});
        yield* app.input();
        yield* app.tick(1);
        expect(app.actionLog.filter(isAction).map((e) => e.name)).toEqual([
          "vw/Start",
        ]);
        yield* app.frame();
        expect(ui.get(Menu)).toEqual({ phase: "playing" });
        // @ts-expect-error the game has no handler for vw/Unknown
        void ui.send(Unknown);
        // Said of the action, and not of a payload it does not take.
        const Shop = App.define({
          plugins: [View.plugin],
          handlers: [Action.handler(Buy, function* () {})],
        });
        View.mount(Shop, (shop) => {
          void shop.send(
            // @ts-expect-error the game has no handler for vw/Ping
            Ping
          );
        });
        // @ts-expect-error a bridge is handed out by the app of a game
        View.mount(Game, () => {});
      })
  );

  it.effect(
    "from a bridge made for another game, is refused in the input stage of a game with no handler for it",
    () =>
      Effect.gen(function* () {
        const Larger = App.define({
          plugins: [Game],
          handlers: [Action.handler(Unknown, function* () {})],
        });
        // oxlint-disable-next-line arcadekit/no-run-in-tests -- View.mount hands the UI its bridge outside any Effect.
        const runSync = Effect.runSyncWith(yield* Effect.context());
        const app = yield* App.make(Played).pipe(
          Effect.provide(
            View.mount(Larger, (ui) => {
              runSync(ui.send(Unknown));
            })
          )
        );
        expect(yield* thrown(app.input())).toThrow(
          'No handler for action "vw/Unknown"'
        );
      })
  );

  it.effect(
    "is what a system can ask too: Actions.handles says whether an action can be issued",
    () =>
      Effect.gen(function* () {
        const said: boolean[] = [];
        const Ask = (name: string, stage: "input" | "update" | "frame") => {
          const body = function* () {
            const { handles } = yield* Action.Actions;
            said.push(handles(Start), handles(Unknown));
          };
          if (stage === "input") {
            return System.input(name, body);
          }
          if (stage === "frame") {
            return System.frame(name, body);
          }
          return System.tick(name, body);
        };
        const app = yield* App.make(
          App.define({
            plugins: [Game],
            systems: [
              Ask("vw/AskInput", "input"),
              Ask("vw/AskTick", "update"),
              Ask("vw/AskFrame", "frame"),
            ],
          })
        );
        yield* app.input();
        yield* app.tick(1);
        yield* app.frame();
        expect(said).toEqual([true, false, true, false, true, false]);
      })
  );
});

// --- a run whose facts the UI hears ------------------------------------------------
const Granted = Event.define(
  "vw/Granted",
  Schema.Struct({ relic: Schema.String })
);
const Grant = Action.define("vw/Grant", {
  payload: Schema.Struct({ relic: Schema.String }),
});
const Granting = App.define({
  plugins: [View.plugin],
  handlers: [
    Action.handler(Grant, function* ({ relic }) {
      (yield* Event.Emitter(Granted)).emit({ relic });
    }),
  ],
});

/** Plays the game above with a UI, and returns the app and the bridge it handed the UI. */
const granting = Effect.fnUntraced(function* () {
  const kept = keeper<typeof Grant>();
  const app = yield* App.make(Granting).pipe(
    Effect.provide(View.mount(Granting, kept.mount))
  );
  return { app, ui: kept.ui() };
});

/**
 * A UI that only notes the events its Stream hands it, read in a fiber of
 * its own until `stop`.
 */
const hear = Effect.fnUntraced(function* <P>(
  ui: View.Bridge,
  event: Event.Event<P>
) {
  const heard: P[] = [];
  const reading = yield* Effect.forkChild(
    Stream.runForEach(ui.events(event), (payload) =>
      Effect.sync(() => {
        heard.push(payload);
      })
    ),
    { startImmediately: true }
  );
  return { heard, stop: Fiber.interrupt(reading) };
});

/** Draws a frame, and lets each reader take what the frame handed it. */
const drawn = <E>(app: { readonly frame: () => Effect.Effect<void, E> }) =>
  Effect.andThen(app.frame(), Effect.yieldNow);

describe("an event the UI hears", () => {
  it.effect(
    "is handed to the UI once, in the frame after its tick, however many ticks ran",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* granting();
        const { heard } = yield* hear(ui, Granted);
        // An event has no value to start from: nothing is handed at once.
        yield* Effect.yieldNow;
        expect(heard).toEqual([]);
        yield* app.enqueue(Grant, { relic: "axe" });
        yield* app.enqueue(Grant, { relic: "bow" });
        yield* app.tick(1);
        yield* app.enqueue(Grant, { relic: "cap" });
        yield* app.tick(1);
        // A tick hands nothing: a frame does.
        yield* Effect.yieldNow;
        expect(heard).toEqual([]);
        yield* drawn(app);
        expect(heard).toEqual([
          { relic: "axe" },
          { relic: "bow" },
          { relic: "cap" },
        ]);
        // A frame with none hands none, and what was handed isn't again.
        yield* drawn(app);
        yield* app.tick(1);
        yield* drawn(app);
        expect(heard.length).toBe(3);
      })
  );

  it.effect(
    "is handed to a Stream only from the frame before it started, and until it ended",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* granting();
        // Nobody reads it: the axe is heard by no one, then or later.
        yield* app.enqueue(Grant, { relic: "axe" });
        yield* app.tick(1);
        yield* drawn(app);
        const first = yield* hear(ui, Granted);
        yield* drawn(app);
        expect(first.heard).toEqual([]);
        yield* app.enqueue(Grant, { relic: "bow" });
        yield* app.tick(1);
        yield* drawn(app);
        expect(first.heard).toEqual([{ relic: "bow" }]);
        // A second Stream of the same event, started later.
        const second = yield* hear(ui, Granted);
        yield* drawn(app);
        expect(second.heard).toEqual([]);
        yield* first.stop;
        yield* app.enqueue(Grant, { relic: "cap" });
        yield* app.tick(1);
        yield* drawn(app);
        expect(first.heard).toEqual([{ relic: "bow" }]);
        expect(second.heard).toEqual([{ relic: "cap" }]);
        // Nobody reads it again: nothing waits for the next one.
        yield* second.stop;
        yield* app.enqueue(Grant, { relic: "dart" });
        yield* app.tick(1);
        yield* drawn(app);
        const third = yield* hear(ui, Granted);
        yield* drawn(app);
        expect(third.heard).toEqual([]);
      })
  );

  it.effect(
    "is handed the ticks since the frame before to a Stream started between frames",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* granting();
        yield* app.enqueue(Grant, { relic: "axe" });
        yield* app.tick(1);
        yield* drawn(app);
        // A tick after the frame, then a UI that starts reading, as a panel
        // opened between two frames.
        yield* app.enqueue(Grant, { relic: "bow" });
        yield* app.tick(1);
        const { heard } = yield* hear(ui, Granted);
        yield* drawn(app);
        expect(heard).toEqual([{ relic: "bow" }]);
      })
  );

  it.effect(
    "is heard once when a rollback runs its tick again, and never from a tick given up before a frame drew it",
    () =>
      Effect.gen(function* () {
        const { app, ui } = yield* granting();
        const { heard } = yield* hear(ui, Granted);
        const first = yield* Timeline.capture(app);
        yield* app.enqueue(Grant, { relic: "axe" });
        yield* app.tick(1);
        yield* drawn(app);
        expect(heard).toEqual([{ relic: "axe" }]);
        // The prediction was right: the tick run again grants the axe again.
        yield* Timeline.rewind(app, first, { again: true });
        yield* app.enqueue(Grant, { relic: "axe" });
        yield* app.tick(1);
        yield* drawn(app);
        expect(heard).toEqual([{ relic: "axe" }]);
        // It was wrong, and no frame drew it: the bow is heard by no one.
        const second = yield* Timeline.capture(app);
        yield* app.enqueue(Grant, { relic: "bow" });
        yield* app.tick(1);
        yield* Timeline.rewind(app, second, { again: true });
        yield* app.enqueue(Grant, { relic: "cap" });
        yield* app.tick(1);
        yield* drawn(app);
        expect(heard).toEqual([{ relic: "axe" }, { relic: "cap" }]);
      })
  );

  it.effect("is handed to the UI after the frame's views are published", () =>
    Effect.gen(function* () {
      const Clock = View.define("vw/Clock", 0);
      const Shown = App.define({
        plugins: [View.plugin],
        systems: [
          View.publish(Clock, function* () {
            return (yield* Time).tick;
          }),
        ],
        handlers: Granting.handlers,
      });
      const kept = keeper<typeof Grant>();
      const app = yield* App.make(Shown).pipe(
        Effect.provide(View.mount(Shown, kept.mount))
      );
      const ui = kept.ui();
      // What the clock showed when each relic was handed.
      const shown: string[] = [];
      yield* Effect.forkChild(
        Stream.runForEach(ui.events(Granted), ({ relic }) =>
          Effect.sync(() => {
            shown.push(`${relic} at ${ui.get(Clock)}`);
          })
        ),
        { startImmediately: true }
      );
      yield* Effect.forkChild(Stream.runDrain(ui.changes(Clock)), {
        startImmediately: true,
      });
      yield* app.enqueue(Grant, { relic: "axe" });
      yield* app.tick(1);
      yield* drawn(app);
      expect(shown).toEqual(["axe at 1"]);
    })
  );

  it("is typed by its event", () => {
    const check = (ui: View.Bridge) => {
      expectTypeOf(ui.events(Granted)).toEqualTypeOf<
        Stream.Stream<{ readonly relic: string }>
      >();
      expectTypeOf(ui.events(Event.define("vw/Ended"))).toEqualTypeOf<
        Stream.Stream<void>
      >();
    };
    expectTypeOf(check).toBeFunction();
  });
});

describe("the bridge", () => {
  it.effect(
    "leaves the game as it found it: with a UI or with none, the game is the same game",
    () =>
      Effect.gen(function* () {
        const Watched = App.define({ plugins: [Game, begun({ coins: [3] })] });
        const kept = keeper();
        const seen = App.make(Watched, {
          seed: 4,
          hashEvery: 1,
          verifyFrames: true,
        }).pipe(Effect.provide(View.mount(Watched, kept.mount)));
        const watched = yield* seen;
        const ui = kept.ui();
        listen(ui, Hud);
        const alone = yield* play(undefined, { seed: 4, coins: [3] });
        for (const app of [watched, alone]) {
          yield* app.dispatch(Start, {});
        }
        for (let i = 0; i < 30; i++) {
          yield* watched.input();
          yield* watched.tick(1);
          yield* watched.frame(0.5);
          yield* alone.tick(1);
          expect(yield* hashOf(watched)).toBe(yield* hashOf(alone));
        }
        expect(watched.actionLog).toEqual(alone.actionLog);
        const saves = [
          yield* Effect.exit(Save.make(watched)),
          yield* Effect.exit(Save.make(alone)),
        ].map((save) => (Exit.isSuccess(save) ? save.value : undefined));
        expect(saves[0]).toBeDefined();
        expect(saves[0]).toEqual(saves[1]);
        expect(ui.get(Hud)).toEqual({ gold: 90, coins: 1 });
      })
  );

  it.effect(
    "is handed to a UI only from a game that handles every action the UI sends, and with no actions only reads",
    () =>
      Effect.gen(function* () {
        // The UI names what it sends; the game may handle more.
        // oxlint-disable-next-line arcadekit/no-run-in-tests -- View.mount hands the UI its bridge outside any Effect.
        const runSync = Effect.runSyncWith(yield* Effect.context());
        const mountMenu = (
          menu: View.Bridge<typeof Start | typeof Ping>
        ): void => {
          runSync(menu.send(Ping));
        };
        pings = 0;
        const app = yield* App.make(Played).pipe(
          Effect.provide(View.mount(Played, mountMenu))
        );
        yield* app.input();
        yield* app.tick(1);
        expect(pings).toBe(1);
        const mountShop = (shop: View.Bridge<typeof Buy | typeof Unknown>) => {
          shop.get(Menu);
        };
        // @ts-expect-error the game has no handler for vw/Unknown
        View.mount(Played, mountShop);
        // A bridge with no actions reads the views, and sends nothing.
        const reads: View.Bridge = (yield* playWithUi()).ui;
        expect(reads.get(Menu)).toEqual({ phase: "title" });
        // @ts-expect-error it sends nothing
        void reads.send(Start, {});
      })
  );

  it.effect(
    "is handed to the UI when the app is made, and taken back when the app is closed",
    () =>
      Effect.gen(function* () {
        const said: string[] = [];
        const made = App.make(Played).pipe(
          Effect.provide(
            View.mount(Played, (ui) => {
              said.push(`mounted at ${JSON.stringify(ui.get(Menu))}`);
              return () => {
                said.push("unmounted");
              };
            })
          )
        );
        expect(said).toEqual([]);
        // Each app made gets a bridge of its own.
        const first = yield* made;
        const second = yield* made;
        expect(said).toEqual([
          'mounted at {"phase":"title"}',
          'mounted at {"phase":"title"}',
        ]);
        yield* first.close;
        expect(said.length).toBe(3);
        expect(said.at(-1)).toBe("unmounted");
        yield* second.close;
        expect(said.length).toBe(4);
      })
  );

  it("is handed out only by a game with View.plugin: a game without it does not compile", () => {
    const Alone = App.define({
      handlers: [Action.handler(Start, function* () {})],
    });
    // @ts-expect-error View.plugin is not among the game's plugins
    View.mount(Alone, () => {});
    // Listed through one of the game's plugins, as Played lists it.
    expectTypeOf(View.mount(Played, () => {})).toExtend<Layer.Layer<never>>();
  });

  it("is what a plugin's systems need: a game that publishes and leaves out View.plugin does not compile", () => {
    // View.Port is still needed: View.plugin provides it.
    expectTypeOf(App.make(App.define({ systems: [ShowHud] }))).not.toExtend<
      Effect.Effect<unknown, never>
    >();
    expectTypeOf(
      App.make(App.define({ plugins: [View.plugin], systems: [ShowHud] }))
    ).toExtend<Effect.Effect<unknown, never>>();
  });
});
