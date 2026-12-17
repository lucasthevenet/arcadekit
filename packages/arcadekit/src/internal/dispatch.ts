import type * as Scene from "../Scene.js"

/** Local dispatch owns slot zero. Raw batches and replays always carry explicit provenance. */
export function local<D extends Scene.Spec>(scene: { readonly spec: D }) {
  const allowed = new Set(scene.spec.actions?.filter(a => a.source === "player").map(a => a.tag))
  return (action: Scene.Intent<D>, playerOnly = false): Scene.Dispatch<D> => {
    if (allowed.has(action._tag)) return { action, player: { slot: 0 } } as Scene.Dispatch<D>
    if (playerOnly) throw new TypeError("Not a player action")
    return action as Scene.Dispatch<D>
  }
}
