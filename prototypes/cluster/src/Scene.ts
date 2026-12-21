import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { identity } from "effect/Function"
import * as Layer from "effect/Layer"
import * as PubSub from "effect/PubSub"
import type * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import type * as Rpc from "effect/rpc/Rpc"
import * as RpcGroup from "effect/rpc/RpcGroup"
import { Activation, type Address } from "./activation.ts"
import { Simulation, type SceneUnavailable } from "./Simulation.ts"

export { Activation, type Address } from "./activation.ts"

export interface Request<R extends Rpc.Any> {
  readonly address: Address
  readonly tick: number
  readonly payload: Rpc.Payload<R>
}

/** One handler per request tag. Failing the Effect fails the request with its declared error. */
export type HandlersFrom<Rpcs extends Rpc.Any> = {
  readonly [R in Rpcs as R["_tag"]]: (request: Request<R>) => Rpc.ResultFrom<R, any>
}

export type Client<Rpcs extends Rpc.Any> = {
  readonly [R in Rpcs as R["_tag"]]: (payload: Rpc.PayloadConstructor<R>) =>
    Rpc.Success<R> extends Stream.Stream<infer A, infer E, infer _>
      ? Stream.Stream<A, E | Rpc.Error<R> | SceneUnavailable>
      : Effect.Effect<Rpc.Success<R>, Rpc.Error<R> | SceneUnavailable>
}

export interface Options {
  /** Drop an instance after this many ticks without a request, unless `keepAlive` holds it. */
  readonly maxIdleTicks?: number
}

export interface Scene<Type extends string, Rpcs extends Rpc.Any> {
  readonly type: Type
  /** Everything other code can know about this scene. State stays private to the handlers. */
  readonly protocol: RpcGroup.RpcGroup<Rpcs>
  readonly annotate: <I, S>(key: Context.Key<I, S>, value: S) => Scene<Type, Rpcs>
  readonly client: Effect.Effect<(id: string) => Client<Rpcs>, never, Simulation>
  readonly of: <H extends HandlersFrom<Rpcs>>(handlers: H) => H
  readonly toLayer: <H extends HandlersFrom<Rpcs>, RX = never>(
    build: H | Effect.Effect<H, never, RX>, options?: Options
  ) => Layer.Layer<never, never, Simulation
    | Exclude<RX, Scope.Scope | Activation> | Exclude<RpcGroup.HandlersServices<Rpcs, H>, Activation>>
}

/** Name a scene and list the requests it accepts. Mirrors `Entity.make`. */
export const make = <const Type extends string, const Rpcs extends readonly Rpc.Any[]>(
  type: Type, protocol: Rpcs
): Scene<Type, Rpcs[number]> => fromRpcGroup(type, RpcGroup.make(...protocol))

export const fromRpcGroup = <const Type extends string, Rpcs extends Rpc.Any>(
  type: Type, protocol: RpcGroup.RpcGroup<Rpcs>
): Scene<Type, Rpcs> => {
  const self: Scene<Type, Rpcs> = {
    type, protocol, of: identity,
    annotate: (key, value) => fromRpcGroup(type, protocol.annotate(key, value)),
    client: Effect.map(Simulation, simulation => id => simulation.client(self, id)),
    toLayer: (build, options) => Layer.effectDiscard(Effect.flatMap(Simulation, simulation =>
      simulation.register(self, Effect.isEffect(build) ? build : Effect.succeed(build), options ?? {}))) as never
  }
  return self
}

/** The id this instance was addressed with. */
export const address: Effect.Effect<Address, never, Activation> = Effect.map(Activation, scene => scene.address)

const hook = (name: "onTick" | "onRoster") => <R>(run: Effect.Effect<void, never, R>) =>
  Effect.contextWith((context: Context.Context<R | Activation>) =>
    Effect.sync(() => Context.get(context, Activation)[name](Effect.provideContext(run, context as Context.Context<R>))))

/** Run once per tick after this tick's requests. Cluster entities have no clock, so this has no counterpart. */
export const onTick = hook("onTick")

/** Run before requests on the first tick with a new roster. */
export const onRoster = hook("onRoster")

/** Hold this instance past its idle limit, or release it. */
export const keepAlive = (enabled: boolean): Effect.Effect<void, never, Activation> =>
  Effect.map(Activation, scene => scene.keepAlive(enabled))

/** A feed for a streaming request. Emissions leave the scene once their tick is confirmed. */
export const feed = <A>(): Effect.Effect<{
  readonly emit: (value: A) => Effect.Effect<void>
  readonly stream: Stream.Stream<A>
}, never, Activation> => Effect.gen(function*() {
  const scene = yield* Activation
  const hub = yield* PubSub.unbounded<A>()
  return {
    emit: value => Effect.sync(() => scene.publish(() => PubSub.publishUnsafe(hub, value))),
    stream: Stream.fromPubSub(hub)
  }
})
