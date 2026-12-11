/**
 * A game is the scenes one player moves through, and the policies that
 * move them. The class lists them. `layer` is where their behaviour is
 * provided, as a domain model takes its handlers.
 *
 *   export class Grimbonk extends Game.Tag("Grimbonk", {
 *     scenes: [Title, Solo, Party, Match, Coop],
 *     home: Title,
 *     policies: [PlaySolo, OpenParty, InviteFriends, StartMatch],
 *   }) {}
 *   export const GrimbonkLive = Grimbonk.layer(CoopLive, PlaySoloLive, ...)
 *
 * A policy is "whenever this happens in that scene, play this one". It
 * awaits the scene it starts. The game runs in one process, so there is
 * no delivery to retry and no idempotency key. A policy that covers a
 * scene sets that scene aside and brings it back when the covering scene
 * ends. A policy that doesn't stops the scene it leaves.
 *
 * The policy never receives the run. Opening a room is an action the
 * scene's world emits, and the next scene's Layer does the joining.
 */
import type * as Action from "arcadekit/Action";
import * as Driver from "arcadekit/Driver";
import type { Event as GameEvent } from "arcadekit/Event";
import * as Seed from "arcadekit/Seed";
import type * as View from "arcadekit/View";
import {
  Cause,
  Context,
  Data,
  Effect,
  Fiber,
  Layer,
  Option,
  Queue,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";

import * as Link from "./Link.ts";
import * as Look from "./Look.ts";
import * as Protocol from "./Protocol.ts";
import type * as Scene from "./Scene.ts";

/** Which scene is on screen, and which are set aside under it. */
export interface Status {
  readonly scene: string;
  readonly covered: readonly string[];
}

/** A scene that failed with one of its rejections. The player stays put. */
export interface Rejection {
  readonly scene: string;
  readonly reason: unknown;
}

/** A scene that ended on its `ends` event. */
export interface Result {
  readonly scene: string;
  readonly value: unknown;
}

/**
 * The scene that is showing does not speak this action. An action in no
 * protocol of the game is internal, and does not type-check here at all.
 */
export class NotSpoken extends Data.TaggedError("FlowNotSpoken")<{
  readonly scene: string;
  readonly action: string;
}> {}

/** What the host holds: which scene shows, and the published slice. */
export interface Handle<Sends, Views> {
  readonly shown: SubscriptionRef.SubscriptionRef<Status>;
  readonly rejections: SubscriptionRef.SubscriptionRef<readonly Rejection[]>;
  readonly results: SubscriptionRef.SubscriptionRef<readonly Result[]>;
  readonly send: <A extends Sends>(
    action: A,
    ...payload: Action.PayloadArgument<
      A extends Action.Action<string, infer P, infer _E> ? P : never
    >
  ) => Effect.Effect<void, NotSpoken | Action.InvalidPayload>;
  readonly changes: <V extends Views>(
    view: V
  ) => Stream.Stream<V extends View.View<infer A> ? A : never>;
}

/** What a policy's Layer provides: the next scene's arguments. */
export interface Step<Payload, Args> {
  readonly args: (payload: Payload) => Args;
}

/**
 * The class `Game.Policy` returns.
 */
export interface PolicyClass<
  Id extends string,
  Payload,
  Args,
  Shape,
> extends Context.ServiceClass<Shape, Id, Shape> {
  readonly from: Scene.Ref;
  readonly on: readonly GameEvent<unknown>[];
  readonly play: Scene.Ref;
  readonly cover: boolean;
  toLayer<R>(
    make: Effect.Effect<(payload: Payload) => Args, never, R>
  ): Layer.Layer<Shape, never, R>;
}

/** A policy as the game stores it. */
export interface PolicyRef {
  readonly key: string;
  readonly from: { readonly id: string };
  readonly on: readonly { readonly name: string }[];
  readonly play: Scene.Ref;
  readonly cover: boolean;
}

type PayloadOf<Events> = Events extends readonly (infer E)[]
  ? E extends GameEvent<infer P>
    ? P
    : never
  : never;

type PlayArgs<Play> = Play extends { readonly argsType: infer A } ? A : unknown;

/**
 * Declares a policy: whenever one of `on` happens in `from`, play `play`.
 * With `cover`, `from` is set aside and brought back when `play` ends.
 * Without it, `from` stops, and a rejection from `play` leaves it running.
 */
export const Policy = <
  const Id extends string,
  const From extends { readonly id: string },
  const On extends readonly GameEvent<unknown>[],
  const Play extends Scene.Ref,
>(
  id: Id,
  definition: {
    readonly from: From;
    readonly on: On;
    readonly play: Play;
    readonly cover?: boolean;
  }
): PolicyClass<
  Id,
  PayloadOf<On>,
  PlayArgs<Play>,
  Step<PayloadOf<On>, PlayArgs<Play>>
> => {
  type Payload = PayloadOf<On>;
  type Args = PlayArgs<Play>;
  type Shape = Step<Payload, Args>;

  class PolicyTag extends Context.Service<PolicyTag, Shape>()(
    `flow/policy/${id}`
  ) {
    static readonly from = definition.from;
    static readonly on = definition.on;
    static readonly play = definition.play;
    static readonly cover = definition.cover ?? false;

    static toLayer<R>(
      make: Effect.Effect<(payload: Payload) => Args, never, R>
    ) {
      return Layer.effect(
        this,
        Effect.map(make, (args) => ({ args }) as Shape)
      );
    }
  }

  return PolicyTag as unknown as PolicyClass<Id, Payload, Args, Shape>;
};

/** The actions every scene's protocols list. */
type SendsOf<Scenes> = Protocol.Sends<ProtocolsOf<Scenes>>;

/** The views every scene's protocols list. */
type ViewsOf<Scenes> = Protocol.Views<ProtocolsOf<Scenes>>;

type ProtocolsOf<Scenes> = Scenes extends readonly (infer One)[]
  ? One extends { readonly protocols: readonly (infer P)[] }
    ? P
    : never
  : never;

interface Run {
  readonly stop: Effect.Effect<void>;
  readonly setAside: Effect.Effect<void>;
  readonly bringBack: Effect.Effect<void>;
  readonly ui: Ui | undefined;
}

interface Ui {
  readonly events: (event: GameEvent<unknown>) => Stream.Stream<unknown>;
  readonly changes: (view: View.View<unknown>) => Stream.Stream<unknown>;
  readonly send: (
    action: Action.Any,
    ...payload: readonly [unknown?]
  ) => Effect.Effect<void, Action.InvalidPayload>;
}

interface Command {
  readonly policy: PolicyRef;
  readonly payload: unknown;
}

const uiOf = (run: { readonly ui: unknown }): Ui | undefined => {
  const ui = run.ui;
  if (ui === undefined || ui === null || typeof ui !== "object") {
    return undefined;
  }
  return ui as Ui;
};

const missing = (scene: Scene.Ref) =>
  Effect.die(
    new Error(
      `Scene "${scene.id}" has no Layer. It declares a rejection, so pass ${scene.id}.toLayer(...) to the game's layer.`
    )
  );

type RequiredOf<L> =
  L extends Layer.Layer<infer _A, infer _E, infer R> ? R : never;

/**
 * A linked scene's failure, as the game's loop sees it. The scene's own
 * rejection is the `reason`. Naming it keeps `unknown` out of the error
 * channel: a scene's service is invariant, so the loop cannot name every
 * scene's rejection as one type.
 */
export class Rejected extends Data.TaggedError("FlowRejected")<{
  readonly reason: unknown;
}> {}

const openOf = (scene: Scene.Ref) =>
  scene as unknown as Context.Key<
    Scene.Open<unknown, Rejected>,
    Scene.Open<unknown, Rejected>
  >;

const stepOf = (policy: PolicyRef) =>
  policy as unknown as Context.Key<
    Step<unknown, unknown>,
    Step<unknown, unknown>
  >;

const protocolsOf = (scene: Scene.Ref) =>
  scene.protocols as readonly Protocol.Protocol<
    string,
    Record<string, Protocol.Entry>
  >[];

/**
 * The class `Game.Tag` returns. `layer` provides every scene and policy
 * it is given, and the default Layer of each scene that has one.
 */
export interface Class<
  Id extends string,
  Scenes,
  Shape,
> extends Context.ServiceClass<Shape, Id, Shape> {
  readonly scenes: Scenes;
  readonly home: Scene.Ref;
  readonly policies: readonly PolicyRef[];
  layer<const Layers extends readonly object[]>(
    ...layers: Layers
  ): Layer.Layer<unknown, never, RequiredOf<Layers[number]>>;
  /**
   * Plays the game in the caller's scope. A layer's own scope closes when
   * its build returns, and the runs would die with it.
   */
  run(): Effect.Effect<Shape, Rejected, Scope.Scope>;
}

/**
 * Declares a game: the scenes, the one it starts on, and the policies.
 */
export const Tag = <
  const Id extends string,
  const Scenes extends readonly Scene.Ref[],
  const Home extends Scene.Ref,
  const Policies extends readonly PolicyRef[],
>(
  id: Id,
  definition: {
    readonly scenes: Scenes;
    readonly home: Home;
    readonly policies: Policies;
  }
): Class<Id, Scenes, Handle<SendsOf<Scenes>, ViewsOf<Scenes>>> => {
  type Shape = Handle<SendsOf<Scenes>, ViewsOf<Scenes>>;
  const names = new Map(
    definition.scenes.map((scene) => [scene.id, scene] as const)
  );

  class GameTag extends Context.Service<GameTag, Shape>()(`flow/game/${id}`) {
    static readonly scenes = definition.scenes;
    static readonly home = definition.home;
    static readonly policies = definition.policies;

    static layer<const Layers extends readonly object[]>(
      ...layers: Layers
    ): Layer.Layer<unknown, never, RequiredOf<Layers[number]>> {
      const defaults = definition.scenes.flatMap((scene) => {
        const layer = (
          scene as { readonly layer?: Layer.Layer<unknown> | undefined }
        ).layer;
        return layer === undefined ? [] : [layer];
      });
      const provided = [...defaults, ...layers];
      const merged =
        provided.length === 0
          ? Layer.empty
          : Layer.mergeAll(
              ...(provided as unknown as [
                Layer.Layer<unknown>,
                ...Layer.Layer<unknown>[],
              ])
            );
      return merged as unknown as Layer.Layer<
        unknown,
        never,
        RequiredOf<Layers[number]>
      >;
    }

    /** Plays in whatever scope the caller forks into. */
    static run() {
      return boot;
    }
  }

  const boot = Effect.gen(function* () {
    const shown = yield* SubscriptionRef.make<Status>({
      scene: definition.home.id,
      covered: [],
    });
    const rejections = yield* SubscriptionRef.make<readonly Rejection[]>([]);
    const results = yield* SubscriptionRef.make<readonly Result[]>([]);
    const commands = yield* Queue.unbounded<Command>();
    const runs = new Map<string, Run>();
    let ears: Fiber.Fiber<void>[] = [];
    let current = definition.home.id;

    const speak = (scene: Scene.Ref) =>
      Protocol.actionNames(protocolsOf(scene));

    const launch = (scene: Scene.Ref, args: unknown) =>
      Effect.gen(function* () {
        const open = yield* Effect.serviceOption(openOf(scene));
        if (Option.isNone(open)) {
          return yield* missing(scene);
        }
        const target = open.value.open(args);
        const looks = yield* Look.Looks;
        const started = Link.isAlone(target)
          ? yield* Driver.start(Look.wearing(scene.world, looks), {
              hz: 60,
            }).pipe(Seed.withSeed(1))
          : yield* Driver.start(target);
        const run: Run = {
          stop: started.stop,
          setAside: started.setAside,
          bringBack: started.bringBack,
          ui: uiOf(started),
        };
        runs.set(scene.id, run);
        return run;
      });

    const listen = (scene: Scene.Ref, run: Run) =>
      Effect.gen(function* () {
        const policies = definition.policies.filter(
          (policy) => policy.from === scene
        );
        if (policies.length === 0 || run.ui === undefined) {
          return;
        }
        const ui = run.ui;
        for (const policy of policies) {
          const step = yield* Effect.serviceOption(stepOf(policy));
          if (Option.isNone(step)) {
            return yield* Effect.die(
              new Error(
                `Policy "${policy.key}" has no Layer. Pass its toLayer to the game's layer.`
              )
            );
          }
          for (const event of policy.on) {
            const ear = yield* Stream.runForEach(
              ui.events(event as GameEvent<unknown>),
              (payload) => Queue.offer(commands, { policy, payload })
            ).pipe(Effect.forkScoped);
            ears = [...ears, ear];
          }
        }
      });

    const silence = Effect.gen(function* () {
      yield* Fiber.interruptAll(ears);
      ears = [];
    });

    const remember = (scene: string, covered: readonly string[]) =>
      Effect.gen(function* () {
        current = scene;
        yield* SubscriptionRef.set(shown, { scene, covered });
      });

    const reject = (scene: string, reason: unknown) =>
      SubscriptionRef.update(rejections, (list) => [
        ...list,
        { scene, reason },
      ]);

    const succeed = (scene: string, value: unknown) =>
      SubscriptionRef.update(results, (list) => [...list, { scene, value }]);

    const untilEnd = (scene: Scene.Ref, run: Run) =>
      Effect.gen(function* () {
        if (scene.ends === undefined || run.ui === undefined) {
          return yield* Effect.never;
        }
        const head = yield* run.ui
          .events(scene.ends as GameEvent<unknown>)
          .pipe(Stream.take(1), Stream.runHead);
        if (Option.isNone(head)) {
          return yield* Effect.die(
            new Error(`Scene "${scene.id}" ended without ${scene.ends.name}.`)
          );
        }
        return head.value;
      });

    const transition = (command: Command) =>
      Effect.gen(function* () {
        const { policy, payload } = command;
        if (policy.from.id !== current) {
          return;
        }
        const step = yield* stepOf(policy);
        const args = step.args(payload);
        const started = yield* Effect.exit(launch(policy.play, args));
        if (started._tag === "Failure") {
          return yield* reject(policy.play.id, Cause.squash(started.cause));
        }
        const next = started.value;
        if (policy.cover) {
          const from = runs.get(policy.from.id);
          if (from !== undefined) {
            yield* from.setAside;
          }
          yield* remember(policy.play.id, [policy.from.id]);
          const value = yield* untilEnd(policy.play, next);
          yield* succeed(policy.play.id, value);
          yield* next.stop;
          runs.delete(policy.play.id);
          if (from !== undefined) {
            yield* from.bringBack;
          }
          yield* remember(policy.from.id, []);
          return;
        }
        yield* silence;
        const previous = runs.get(current);
        if (previous !== undefined) {
          yield* previous.stop;
          runs.delete(current);
        }
        yield* listen(policy.play, next);
        yield* remember(policy.play.id, []);
      });

    yield* Effect.forkScoped(
      Effect.forever(
        Effect.flatMap(Queue.take(commands), (command) =>
          transition(command).pipe(
            Effect.catchCause((cause) => reject(current, cause))
          )
        )
      )
    );

    const home = yield* launch(definition.home, undefined);
    yield* listen(definition.home, home);
    yield* Effect.yieldNow;

    const handle: Shape = {
      shown,
      rejections,
      results,
      send: (action, ...payload) =>
        Effect.gen(function* () {
          const scene = names.get(current);
          const run = runs.get(current);
          if (
            scene === undefined ||
            run?.ui === undefined ||
            !speak(scene).has(action.name)
          ) {
            return yield* new NotSpoken({
              scene: current,
              action: action.name,
            });
          }
          const [value] = payload;
          return yield* payload.length === 0
            ? run.ui.send(action)
            : run.ui.send(action, value);
        }),
      changes: (view) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const scene = names.get(current);
            const run = runs.get(current);
            if (scene === undefined || run?.ui === undefined) {
              return Stream.empty;
            }
            const listed = protocolsOf(scene).some((protocol) =>
              Object.values(protocol.entries).includes(view as Protocol.Entry)
            );
            return listed
              ? (run.ui.changes(
                  view as View.View<unknown>
                ) as Stream.Stream<never>)
              : Stream.empty;
          })
        ),
    };
    return handle;
  });

  return GameTag as unknown as Class<Id, Scenes, Shape>;
};
