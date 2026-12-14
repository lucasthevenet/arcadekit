import type * as Scene from "./Scene.js"

/** The runtime dispatches only after matching both the declaring scene and the event tag. */
export interface Route<Source extends Scene.Any, Target extends Scene.Any> {
  readonly source: Source
  readonly tag: string
  readonly decide: (event: never, state: never) => Scene.Transition<Target> | undefined
}

/** Return undefined to let another event select the transition for this tick. */
export function on<
  S extends Scene.Any,
  F extends Scene.Events<S["spec"]>,
  T extends Scene.Any = never
>(
  source: S,
  event: F,
  decide: (event: F["Type"], state: Scene.State<S["spec"]>) => Scene.Transition<T> | undefined
): Route<S, T> {
  const events = [...source.spec.events ?? [], ...source.spec.actions?.flatMap(action => action.events) ?? []]
  if (!events.includes(event)) throw new TypeError(`Unknown route event ${source.spec.name}.${event.tag}`)
  return Object.freeze({ source, tag: event.tag, decide })
}
