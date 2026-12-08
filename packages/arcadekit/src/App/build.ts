/**
 * Builds an app from a game and how one run of it starts. It makes the app's
 * world and the stores the world holds for it, loads the save the run
 * continues from, and makes the app's services, runner, inbox and loop.
 * `App.make` and `App.steer` make their apps here.
 */
import { Context, Effect, Exit, Layer, Metric, Option, Scope } from "effect";
import { SecureRandom } from "effect/crypto";
import * as Scheduler from "effect/Scheduler";

import * as Action from "../Action.ts";
import type {
  AllHandlers,
  App,
  External,
  Game,
  Handlers,
  Plugins,
  Reins,
  StartOptions,
  SteerOptions,
  Systems,
  TickError,
} from "../App.ts";
import { Display, followers, following, whenShown } from "../DriverDisplay.ts";
import { CommandBuffer } from "../Ecs/commands.ts";
import type { Spawned } from "../Ecs/Spawned.ts";
import { World as EcsWorld } from "../Ecs/World.ts";
import * as Input from "../Input.ts";
import { Local, Undrawn } from "../InputControls.ts";
import * as Plugin from "../Plugin.ts";
import { flatten } from "../PluginOrder.ts";
import { Log } from "../ReplayLog.ts";
import * as Save from "../Save.ts";
import { described } from "../SaveConform.ts";
import { into, storesOf, takeSave, versionsOf } from "../SaveWorld.ts";
import { Seed } from "../Seed.ts";
import { Time, World } from "../Services.ts";
import type { TimeState } from "../Services.ts";
import { reading } from "../ServicesHanded.ts";
import { prepare } from "../StateWorld.ts";
import { Outlet } from "../ViewServices.ts";
import * as Inbox from "./Inbox.ts";
import * as Loop from "./Loop.ts";
import { Watching, hold, moved } from "./Parts.ts";
import type { Parts } from "./Parts.ts";
import * as Runner from "./Runner.ts";
import * as Schedule from "./Schedule.ts";
import * as Stage from "./stage.ts";
import { TickDispatcher, TickScheduler } from "./TickScheduler.ts";

/**
 * An app as it is built, with its reins. `App.make` returns its `app`, and
 * `App.steer` the whole of it.
 *
 * @category Models
 */
export interface Built<E = never, HU = never> extends Reins<E, HU> {
  readonly app: App<E, HU>;
}

/**
 * Makes the app of a game, from a seed or from a save, with its reins, as
 * `App.make` and `App.steer` make theirs. The app has a scope of its own,
 * which its `close` closes. When the making fails, that scope is closed at
 * once. It fails with what a plugin's setup fails with, and with
 * `Save.LoadRefused` only when it is given a save. A save is loaded as it is,
 * and a seed given with `Seed.withSeed` is ignored. With no save and no seed,
 * a fresh seed is drawn. A maker that must not start a new game from a seed
 * drawn at random reads `Seed` itself, as `Test.make` does.
 *
 * Given `steer`, the app is steered from the moment it is made: only its
 * reins run a tick, and an action from outside goes where `steer` says, as
 * `App.SteerOptions` describes. Without it, nothing steers the app, and no
 * one in particular plays it.
 *
 * @category Constructors
 */
export const build = <
  S extends Systems,
  H extends Handlers,
  P extends Plugins,
  SV extends Save.Save | undefined = undefined,
>(
  game: Game<S, H, P>,
  start: StartOptions<SV>,
  steer: Pick<SteerOptions, "issued" | "me"> | undefined
): Effect.Effect<
  Built<TickError<S, P>, AllHandlers<H, P>>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  External<S, H, P>
> =>
  Effect.suspend(() => {
    const scope = Scope.makeUnsafe();
    return Effect.onError(assemble(game, start, steer, scope), (cause) =>
      Scope.close(scope, Exit.failCause(cause))
    );
  });

const warnFitted = (changes: readonly Save.Change[]): Effect.Effect<void> =>
  changes.length === 0 ? Effect.void : Effect.logWarning(described(changes));

const secureRandom = Effect.map(
  Effect.serviceOption(SecureRandom.SecureRandom),
  Option.getOrElse(() =>
    SecureRandom.make((size) => SecureRandom.randomBytesUnsafe(size))
  )
);

const hex = (bytes: Uint8Array): string => {
  let text = "";
  for (const byte of bytes) {
    text += byte.toString(16).padStart(2, "0");
  }
  return text;
};

/** The token a save id begins with: 8 bytes from `SecureRandom`, as hex. */
const saveToken: Effect.Effect<string> = Effect.flatMap(
  secureRandom,
  (random) => Effect.map(random.randomBytes(8), hex)
);

/**
 * The seed a new game starts from. A save carries its own sequence, so the
 * seed is ignored. With neither, a fresh one is drawn.
 */
const resolveSeed = (hasSave: boolean): Effect.Effect<number | undefined> =>
  Effect.gen(function* () {
    if (hasSave) {
      return undefined;
    }
    const given = yield* Seed;
    if (Option.isSome(given)) {
      return given.value;
    }
    const random = yield* secureRandom;
    return yield* random.intBetween(0, Number.MAX_SAFE_INTEGER);
  });

/** Puts an app together in `scope`, which is the app's. */
const assemble = <
  S extends Systems,
  H extends Handlers,
  P extends Plugins,
  SV extends Save.Save | undefined = undefined,
>(
  game: Game<S, H, P>,
  start: StartOptions<SV>,
  steer: Pick<SteerOptions, "issued" | "me"> | undefined,
  scope: Scope.Closeable
): Effect.Effect<
  Built<TickError<S, P>, AllHandlers<H, P>>,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  External<S, H, P>
> =>
  Effect.gen(function* () {
    const { save: given } = start;
    // A save carries the sequence. With none, the seed was given, or drawn.
    // The frame stage's own generator is no part of a save, and starts at 0
    // when the game is loaded.
    const gameSeed = yield* resolveSeed(given !== undefined);
    const me = steer?.me;
    const seed = gameSeed ?? 0;
    const world = new EcsWorld(gameSeed === undefined ? undefined : { seed });
    world._checkReads = start.verifyFrames === true;
    const commands = new CommandBuffer<Spawned>(world);
    const { events, intake } = storesOf(world);
    const dispatcher = new TickDispatcher();
    const scheduler = new TickScheduler(dispatcher);

    // Dependencies first, each plugin once, then the app's own systems.
    const plugins = flatten(game.plugins);
    const versions = versionsOf(game);
    let save: Save.Save | undefined;
    if (given !== undefined) {
      // Before anything else can touch the world: a load fills an empty one.
      const loaded = into(world, events, given, game);
      if (Exit.isFailure(loaded)) {
        return yield* loaded;
      }
      save = loaded.value.save;
      yield* warnFitted(loaded.value.changes);
    }
    // Loaded with the world, or written by the first tick.
    const time: TimeState = world.singleton(Stage.GameTime);
    const allSystems = [
      ...plugins.flatMap((plugin) => plugin.systems),
      ...game.systems,
    ];
    const allHandlers = [
      ...plugins.flatMap((plugin) => plugin.handlers),
      ...game.handlers,
    ];

    const handlers = Inbox.handlersOf(allHandlers);
    const log = new Log(
      world,
      time,
      start.hashEvery ?? 60,
      save === undefined ? { seed } : { save },
      yield* saveToken,
      given
    );
    world._attach(log);
    // What systems and handlers issue goes through the inbox, made below
    // once the app's services are built.
    const actions: Context.Service.Shape<typeof Action.Actions> = {
      enqueue: (action, ...payload) => {
        inbox.issue(action, payload[0]);
      },
      handles: (action) => inbox.handles(action),
    };
    const builtIns = Stage.tick({
      world,
      time,
      commands,
      events,
      actions,
    });
    // Plugin layers are chained in dependency order, so each one can use the
    // built-in services and whatever the plugins before it provide. Effect
    // builds a layer that appears more than once only once.
    let layer: Layer.Layer<never, unknown, unknown> =
      Layer.succeedContext(builtIns);
    for (const plugin of plugins) {
      if (plugin.layer !== undefined) {
        layer = Layer.provideMerge(plugin.layer, layer);
      }
    }
    // The display of the run that plays the app, which the app's plugins and
    // systems read as `Driver.Display`.
    const shown = following(yield* Display);
    const built = yield* Layer.buildWithScope(layer, scope).pipe(
      Effect.provideService(Local, me),
      Effect.provideService(Display, shown.display)
    );
    // Everything the caller provided (their services, resource overrides) is
    // captured once here and handed to every system and handler, with the
    // app's own scope in place of any the caller had, and the display of the
    // app's run in place of the one the app was made with: a system reads the
    // display its plugins' layers read. For an app made with no display
    // provided, it is one service more in what each system runs with.
    const provided = (yield* Effect.context<External<S, H, P>>()).pipe(
      Context.add(Scope.Scope, scope),
      Context.add(Display, shown.display)
    );
    const runner = new Runner.Runner(
      dispatcher,
      Context.get(Context.merge(provided, built), Metric.FiberRuntimeMetrics),
      () => {
        // Nobody is reading once the game's code has run.
        events.reader = undefined;
        world.reader = undefined;
      }
    );
    // Putting our scheduler in the context makes every fiber started from it
    // (systems, handlers, and anything they fork) use the tick dispatcher.
    const context = Context.merge(provided, built).pipe(
      Context.add(Scheduler.Scheduler, scheduler),
      Context.add(Metric.FiberRuntimeMetrics, runner.metrics)
    ) as Context.Context<unknown>;
    const runFork = Effect.runForkWith(context);
    // In the app's scope, wherever its layer was provided: the devices are
    // heard until the app is closed.
    const listener = yield* Scope.provide(
      Context.get(context, Input.Source).listen,
      scope
    );
    // Shown again, what the devices said while the app's display was hidden
    // is no one's.
    const unwatch = whenShown(shown.display, () => {
      listener.sample();
    });
    yield* Scope.addFinalizer(scope, Effect.sync(unwatch));

    const spans = new Loop.Spans(context);
    const before: Parts["before"] = new Set();
    const inbox = new Inbox.Inbox({
      world,
      commands,
      events,
      intake,
      log,
      runner,
      time,
      handlers,
      before,
      run: (name, handled) => runFork(spans.action(name, handled)),
    });
    const schedule = Schedule.make(allSystems, spans.enabled);
    // What the frame and input stages keep, let go of with the app.
    const locals = new Stage.LocalStore();
    // Which ticks the frame stage has drawn, which a rewind moves back.
    const undrawn = new Undrawn(time.tick);
    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => locals.release())
    );
    // What a UI hears of the game once each frame is drawn: `View.plugin`
    // with a UI there.
    const told = Option.getOrUndefined(
      Context.getOption(context, Outlet)
    )?.tell;
    // What runs between ticks hears the events of every tick, the first
    // among them: they are kept for it from the start. So does the UI.
    if (schedule.frame.length > 0 || told !== undefined) {
      events.expect("frame", time.tick);
    }
    if (schedule.input.length > 0) {
      events.expect("input", time.tick);
    }
    prepare(world, schedule.hooked, save !== undefined);

    const loop = Loop.make({
      world,
      commands,
      events,
      intake,
      log,
      inbox,
      runner,
      time,
      schedule,
      spans,
      context,
      listener,
      actions,
      seed,
      locals,
      me,
      undrawn,
      told,
      verifyFrames: start.verifyFrames === true,
    });
    // What a run ends with is what the game's systems fail with: the loop
    // runs them as systems of any game, and their types are claimed back. A
    // call where it may not be throws, and the Effect dies with it.
    type Ran = Exit.Exit<void, TickError<S, P>>;
    const frame = (
      alpha = 1,
      delta?: number
    ): Effect.Effect<void, TickError<S, P>> =>
      Effect.suspend(() => loop.frame(alpha, delta) as Ran);
    // While the app's display is hidden, its input stage runs nothing,
    // whoever asks for it.
    const input = (): Effect.Effect<void, TickError<S, P>> =>
      Effect.suspend(() =>
        shown.display.hidden() ? Exit.void : (loop.input() as Ran)
      );
    const after: Parts["after"] = new Set();
    const parts: Parts = {
      world,
      commands,
      events,
      dispatcher,
      log,
      after,
      before,
      undrawn,
      locals,
      save: () =>
        Effect.suspend(() => {
          runner.whileIdle(
            (busy) =>
              `Save.make() was called during a ${busy}. A game is saved between ticks.`
          );
          return Exit.map(takeSave(world, commands, versions), (taken) =>
            log.saved(taken)
          );
        }),
      load: (loading) =>
        Effect.suspend((): Effect.Effect<void, Save.LoadRefused> => {
          runner.whileIdle(
            (busy) =>
              `Save.load() was called during a ${busy}. A save is loaded between ticks.`
          );
          if (inbox.diverted !== undefined) {
            throw new Error(
              "Save.load() was called on an app steered with App.steer. Only its reins move the game, and a load would move it behind the back of the code that holds them. Start the game from the save instead: make the app from it with App.steer(game, { save })."
            );
          }
          const loaded = Save.fit(game, loading);
          if (Exit.isFailure(loaded)) {
            return loaded;
          }
          // The save loads: from here on nothing fails, and the app is the
          // one App.make would make from it, with its own layers and stages.
          dispatcher.flush();
          commands.rollback(0);
          world.restore(loaded.value.save.world);
          prepare(world, schedule.hooked, true);
          events.restarted(time.tick);
          undrawn.restarted(time.tick);
          log.restart(loaded.value.save, loading);
          return Effect.tap(then(Exit.void), () =>
            warnFitted(loaded.value.changes)
          );
        }),
      record: (since) =>
        Effect.sync(() => {
          runner.whileIdle(
            (busy) =>
              `Replay.record() was called during a ${busy}. A game is recorded between ticks.`
          );
          return log.record(since);
        }),
      hashCheck: () =>
        Effect.sync(() => {
          runner.whileIdle(
            (busy) =>
              `Replay.hashCheck() was called during a ${busy}. A hash check is taken between ticks, where a replay can compare it.`
          );
          return log.hashCheck();
        }),
    };
    /** What ran, then what code outside the game has the app do once it has. */
    const then = <A, E>(ran: Exit.Exit<A, E>): Effect.Effect<A, E> => {
      if (Exit.isFailure(ran)) {
        return ran;
      }
      const left = moved(parts);
      return left === undefined ? ran : Effect.as(left, ran.value);
    };
    const tick = (delta: number): Effect.Effect<void, TickError<S, P>> =>
      Effect.suspend(() => {
        if (inbox.diverted !== undefined) {
          throw new Error(
            "App.tick was called on an app steered with App.steer. Only its reins run a tick, and this one would move the game behind the back of the code that holds them. Step the app through that code: call reins.tick, or the tick of what holds the reins, such as a session, or give that to the driver."
          );
        }
        return then(loop.tick(delta) as Ran);
      });

    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => dispatcher.flush())
    );

    const read = Context.make(World, reading(world)).pipe(
      Context.add(Time, time)
    );
    const app: App<TickError<S, P>, AllHandlers<H, P>> = {
      time,
      read: (effect) =>
        Effect.suspend(() => {
          runner.whileIdle(
            (busy) =>
              `app.read() was run during a ${busy}. A game is read from outside it between ticks.`
          );
          // `Readable` holds the requirements to what `read` provides.
          return Effect.provideContext(
            effect as Effect.Effect<
              Effect.Success<typeof effect>,
              Effect.Error<typeof effect>,
              World | Time
            >,
            read
          );
        }),
      plugins: plugins.map((plugin) => plugin.name),
      systemOrder: schedule.tick.map((turn) => turn.system.name),
      get phase() {
        return runner.phase;
      },
      frameOrder: schedule.frame.map((turn) => turn.system.name),
      inputOrder: schedule.input.map((turn) => turn.system.name),
      actionLog: log.entries,
      get settled() {
        return loop.settled();
      },
      inspect: () =>
        Effect.sync(() => {
          runner.whileIdle(
            (busy) =>
              `inspect() was called from inside a ${busy}. A game is inspected between ticks.`
          );
          return {
            tick: time.tick,
            ...world.contents(),
            systems: schedule.all.map(({ ms, ran, system }) => ({
              name: system.name,
              stage: system.stage,
              ran,
              ms,
            })),
            events: events.lastTick(),
          };
        }),
      close: Scope.close(scope, Exit.void),
      tick,
      frame,
      input,
      dispatch: (action, ...payload) =>
        // What the action's handler returns or fails with.
        Effect.suspend(() =>
          then(inbox.dispatch(action, payload[0]) as Exit.Exit<never, never>)
        ),
      enqueue: (action, ...payload) =>
        Effect.suspend(() => inbox.enqueue(action, payload[0])),
      dispatchByName: (name, payload, from) =>
        // What the action's handler fails with, or why it was not applied.
        Effect.suspend(() =>
          then(
            inbox.dispatchByName(name, payload, from) as Exit.Exit<
              unknown,
              never
            >
          )
        ),
      enqueueByName: (name, payload, from) =>
        Effect.suspend(() => inbox.enqueueByName(name, payload, from)),
    };
    hold(app, parts);
    followers.set(app, shown.follow);

    // Each plugin's setup runs once, in the same order, with everything in
    // place. Not when loading: the save holds what setup made.
    for (const { name, setup } of save === undefined ? plugins : []) {
      if (setup !== undefined) {
        const ran = loop.setup(name, setup);
        if (Exit.isFailure(ran)) {
          return yield* ran as Exit.Exit<never, Plugin.ErrorOf<P[number]>>;
        }
      }
    }
    commands.apply();
    // What the setups emitted is of the tick to come.
    events.told(time.tick + 1);
    if (steer !== undefined) {
      // From here on, what comes from outside goes where the steering says,
      // and only the reins run a tick.
      inbox.diverted =
        steer.issued ??
        ((name, payload) => {
          inbox.deliver(name, payload, me);
        });
    }
    const made: Built<TickError<S, P>, AllHandlers<H, P>> = {
      app,
      deliver: (name, payload, from) => {
        inbox.deliver(name, payload, from);
      },
      tick: (delta) =>
        Effect.flatMap(
          Watching,
          (watching) =>
            loop.tick(
              delta,
              watching === undefined
                ? undefined
                : (system) => {
                    watching(system, world._fullHash());
                  }
            ) as Ran
        ),
      close: app.close,
    };
    return made;
  }) as Effect.Effect<
    Built<TickError<S, P>, AllHandlers<H, P>>,
    | Plugin.ErrorOf<P[number]>
    | (SV extends Save.Save ? Save.LoadRefused : never),
    External<S, H, P>
  >;
