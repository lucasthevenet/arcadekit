import { sameScene } from "../internal/settings.js"
import { Cause, Context, Data, Deferred, Effect, Schema, Stream, type Scope } from "effect"
import { Mount, type View } from "effect/ui"
import type { Html } from "effect/ui/html"
import type * as Scene from "../Scene.js"
import type * as Session from "../Session.js"
import * as Input from "../Input.js"
import { instanceInputs } from "../internal/inputs.js"
import type { Sample } from "../internal/trace.js"
import * as Presentation from "../ui/Presentation.js"
import { attach } from "./devices.js"
import { interpolate } from "./drawing.js"
import type { Timing } from "./loop.js"
import * as Renderer from "./Renderer.js"

/** Failures from acquiring, painting or controlling an embedded renderer. */
export class ViewportError extends Data.TaggedError("ViewportError")<{
  readonly scene: string
  readonly cause: unknown
}> {}

export interface Surface<D extends Scene.Spec> {
  readonly canvas: HTMLCanvasElement
  readonly send: (message: Scene.Intent<D>) => void
  readonly resize: (size: Renderer.Size) => void
}

export interface Options<D extends Scene.Spec, R = never> {
  readonly profiles?: Input.Profiles<Scene.InputLayout<D>, Scene.Intent<D>>
  readonly label?: string
  /** Distinguish repeated placements of a renderer among the same siblings. */
  readonly key?: string
  /** Disable input for a second camera using an interactive renderer. */
  readonly input?: boolean
  readonly onMount?: (surface: Surface<D>) => Effect.Effect<void, never, Scope.Scope | R>
}

interface Entry {
  readonly id: number
  readonly canvas: HTMLCanvasElement
  readonly size: Renderer.Size
  readonly name: string
  readonly controls: {
    readonly sample: Effect.Effect<readonly { readonly input: unknown; readonly commands: readonly unknown[] }[], Session.Closed | Session.InputFull>
    readonly suspend: (paused: boolean) => void
  } | undefined
  readonly draw: (state: unknown, prior: unknown, timing: Timing, time: number) => void
}

export class Surfaces extends Context.Service<Surfaces, {
  readonly add: (entry: Entry) => Effect.Effect<void, never, Scope.Scope>
  readonly reset: () => void
  readonly capacity: number
  readonly fail: (error: ViewportError) => void
}>()("arcadekit/browser/Surfaces") {}

export function surfaces(reset: () => void, capacity = 256) {
  const entries = new Set<Entry>()
  const failure = Deferred.makeUnsafe<never, ViewportError>()
  let paused = false
  const suspended = new WeakSet<Entry>()
  function suspend(entry: Entry, value: boolean) {
    if (suspended.has(entry) === value) return
    if (value) suspended.add(entry)
    else suspended.delete(entry)
    entry.controls?.suspend(value)
  }
  const fail = (error: ViewportError) => { Deferred.doneUnsafe(failure, Effect.fail(error)) }
  const service = Surfaces.of({
    reset, capacity, fail,
    add: entry => Effect.acquireRelease(Effect.sync(() => {
      if (entry.controls && Array.from(entries).some(e => e.id === entry.id && e.controls)) {
        throw new TypeError("Only one viewport can own input for " + entry.name + ". Set input to false on the secondary view.")
      }
      if (paused) suspend(entry, true)
      entries.add(entry)
    }), () => Effect.sync(() => { entries.delete(entry) }))
  })
  return {
    service,
    failure: Deferred.await(failure),
    primary() {
      const entry = entries.values().next().value
      if (!entry) throw new Error("No canvas is currently mounted")
      return entry
    },
    suspend(value: boolean) {
      paused = value
      for (const entry of entries) suspend(entry, value)
    },
    sample: (frames: Frames, tree: boolean) => Effect.gen(function*() {
      const inputs = new Map<number, unknown>()
      for (const entry of entries) {
        if (!entry.controls) continue
        suspend(entry, paused || frames.status(entry.id) !== "active")
        if (suspended.has(entry)) continue
        const samples = yield* entry.controls.sample
        for (const [slot, sample] of samples.entries()) for (const message of sample.commands) {
          yield* frames.dispatch(entry.id, message, slot).pipe(
            Effect.catchTag("Inactive", () => Effect.void),
            Effect.catchTag("InvalidMessage", Effect.die)
          )
        }
        const input = samples.map(({ input }) => ({ input, commands: [] }))
        if (!tree) return input
        inputs.set(entry.id, input)
      }
      return tree ? { [instanceInputs]: inputs } : {}
    }),
    draw: (frames: Frames, timing: Timing, time: number, preview?: Sample) => {
      for (const entry of entries) {
        const state = frames.current(entry.id)
        if (!state || frames.status(entry.id) === "sleeping") continue
        const historical = preview?.scenes.find(s => s.id === entry.id)?.state
        try {
          entry.draw(historical ?? state, historical ?? (frames.status(entry.id) === "paused" ? state : frames.previous(entry.id) ?? state), timing, time)
        } catch (cause) {
          fail(new ViewportError({ scene: entry.name, cause }))
          return
        }
      }
    }
  }
}

type Frames = Effect.Success<ReturnType<typeof Presentation.attach>>

// The same instance can switch backends. Replacing its canvas also releases the old graphics context.
const ids = new WeakMap<object, number>()
let serial = 0
function identity(renderer: object) {
  let key = ids.get(renderer)
  if (key === undefined) ids.set(renderer, key = ++serial)
  return key
}

export type Place<D extends Scene.Spec, M> = <R, A = never>(
  renderer: Renderer.Viewport<D, R, unknown>, options?: Options<D, A>
) => View.Content<M, Surfaces | Presentation.Frames | R | A>

export function viewport<D extends Scene.Spec, M>(
  h: View.WithTags<M, Presentation.Snapshot, Html.Elements>, snapshot: Presentation.Snapshot
): Place<D, M> {
  return (renderer, options = {}) => {
    if (!sameScene(renderer.scene, snapshot.logic)) throw new TypeError("The viewport belongs to another scene")
    const { id } = snapshot
    const name = snapshot.logic.spec.name
    const interactive = options.input ?? !!(renderer.profiles || options.profiles)
    const key = "viewport/" + id + "/" + identity(renderer) + "/" + interactive + "/" + (options.key ?? "")
    const open = Mount.make(key, { args: { profiles: Schema.Unknown } }, (canvas: HTMLCanvasElement, args, changes) => Effect.gen(function*() {
      const registry = yield* Surfaces
      const frames = yield* Presentation.Frames
      yield* Effect.scoped(Effect.gen(function*() {
        const device = yield* renderer.open(canvas)
        const state = () => frames.read(id) as Scene.State<D>
        let selected = args.profiles as Options<D>["profiles"]
        const profiles = () => selected ?? (typeof renderer.profiles === "function" ? renderer.profiles(state()) : renderer.profiles ?? [])
        const controls = interactive ? yield* attach<Scene.InputLayout<D>, Scene.Intent<D>>(
          canvas, (renderer.scene.spec.input ?? Input.empty) as Scene.InputLayout<D>, profiles(), registry.capacity, registry.reset, state().players.length
        ) : undefined
        if (controls) yield* Effect.forkScoped(Stream.runForEach(changes, next => Effect.sync(() => {
          selected = next.profiles as Options<D>["profiles"]
          controls.select(profiles())
        })), { startImmediately: true })
        let size = renderer.size
        yield* registry.add({
          id, canvas, name, controls: controls && {
            suspend: controls.suspend,
            sample: Effect.suspend(() => {
              controls.select(profiles())
              return controls.sample
            })
          },
          get size() { return size },
          draw: (state, prior, timing, time) => device.draw(id, interpolate(
            state as Scene.State<D>, prior as Scene.State<D>, timing, size
          ), time)
        })
        if (options.onMount) yield* options.onMount({
          canvas, send: message => frames.send(id, message),
          resize: next => { Renderer.checkSize(next); device.resize(next); size = next }
        })
        yield* Effect.never
      })).pipe(Effect.catchCause(cause => Effect.sync(() => {
        if (!Cause.hasInterruptsOnly(cause)) registry.fail(new ViewportError({ scene: name, cause: Cause.squash(cause) }))
      })))
      return yield* Effect.never
    }))
    return h.canvas.key(key).attrs({
      "aria-label": options.label ?? name,
      "data-instance": String(id)
    }).onMount(open({ profiles: options.profiles }))
  }
}
