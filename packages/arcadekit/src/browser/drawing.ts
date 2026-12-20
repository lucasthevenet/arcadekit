import type * as Scene from "../Scene.js"
import type * as Tick from "../Tick.js"
import type * as Renderer from "./Renderer.js"

type Timing = ReturnType<ReturnType<typeof Tick.driver>["advance"]>

export function interpolate<D extends Scene.Spec>(
  state: Scene.State<D>, previous: Scene.State<D>, timing: Timing, size: Renderer.Size
): Renderer.Frame<D> {
  const { alpha, dropped, backlog } = timing
  return {
    ...state, slots: state.players.map(p => p.slot), size, alpha, dropped, backlog,
    lerp: read => {
      const start = read(previous.model)
      return start + alpha * (read(state.model) - start)
    }
  }
}

/** Build a helper without modifying the shared adapter or exposing a second copy of the model. */
export function helper<D extends Scene.Spec, H, C>(draw: H, frame: Renderer.Frame<D>, assets: unknown, children: C) {
  const { model: _, ...state } = frame
  const selected = frame.children ? new Proxy(frame.children, {
    get: (target, key) => Object.hasOwn(target, key) ? Reflect.get(target, key) : Reflect.get(children as object, key)
  }) : children
  return Object.assign(Object.create(draw ?? null), state, { children: selected }, assets === undefined ? {} : { assets }) as
    Renderer.Helper<D, H> & { readonly children: C }
}

export function items<N>(output: Renderer.Content<N>): readonly N[] {
  if (output === null) return []
  if (!Array.isArray(output)) return [output as N]
  return output.includes(null) ? output.filter(item => item !== null) : output
}

export function batch<D extends Scene.Spec, H, N>(
  id: number, panel: Renderer.Panel<D, H, N>, draw: H, frame: Renderer.Frame<D>, assets: unknown
): Renderer.Batch<N> {
  const output = panel.view(helper(draw, frame, assets, {}), frame.model)
  return { id, nodes: items<N>(output) }
}
