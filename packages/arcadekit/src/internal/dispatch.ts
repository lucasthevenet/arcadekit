import type * as Scene from "../Scene.js"

/** Local dispatch owns slot zero. Raw batches and replays always carry explicit provenance. */
export function local<D extends Scene.Spec>(scene: { readonly spec: D }) {
  const game = new Set(scene.spec.messages?.filter(a => a.source === undefined).map(a => a.tag))
  const engine = new Set(scene.spec.messages?.filter(a => a.source === "engine").map(a => a.tag))
  const allowed = new Set(scene.spec.messages?.filter(a => a.source === "player").map(a => a.tag))
  return (message: Scene.Intent<D>, playerOnly = false, slot = 0): Scene.Dispatch<D> => {
    if (engine.has(message._tag)) throw new TypeError("Cannot submit an engine message")
    if (allowed.has(message._tag)) return { message, player: { slot } } as Scene.Dispatch<D>
    if (playerOnly) throw new TypeError("Not a player message")
    if (!game.has(message._tag)) throw new TypeError("Unknown game message " + message._tag)
    return message as Scene.Dispatch<D>
  }
}
