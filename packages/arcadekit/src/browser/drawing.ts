import type * as Scene from "../Scene.js"
import type * as Tick from "../Tick.js"
import type * as Renderer from "./Renderer.js"

type Timing = ReturnType<ReturnType<typeof Tick.driver>["advance"]>

export function interpolate<D extends Scene.Spec>(
  state: Scene.State<D>, previous: Scene.State<D>, timing: Timing, size: Renderer.Size
): Renderer.Frame<D> {
  const { alpha, dropped, backlog } = timing
  return {
    ...state, size, alpha, dropped, backlog,
    lerp: read => {
      const start = read(previous.model)
      return start + alpha * (read(state.model) - start)
    }
  }
}

export function batch<D extends Scene.Spec, H, N>(
  id: number, panel: Renderer.Panel<D, H, N>, draw: H, frame: Renderer.Frame<D>, assets: unknown
): Renderer.Batch<N> {
  const output = panel.view(draw, assets ? Object.assign(frame, { assets }) : frame)
  return { id, nodes: Array.isArray(output) ? output : [output as N] }
}
