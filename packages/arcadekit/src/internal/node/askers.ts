/** Who asks how players steer, in a game with `authority: "server"` that `shares` it. */
import type { Placed } from "../kernel/players.js"
import { isWorld } from "./look.js"
import type { Live } from "./tree.js"

export class Askers {
  /** For each player the nodes that asked, now or earlier, and for each action that was asked for in this tick whether it was heard. */
  private readonly all = new Map<string, { readonly by: Set<Live>; readonly heard: Map<string, boolean> }>()

  constructor(private readonly shares: ReadonlySet<string>) {}

  /** A tick begins, with these players in the match. What was heard in the last one is over, and who left is forgotten. */
  begin(players: readonly Placed[]) {
    for (const [player, { heard }] of this.all) {
      heard.clear()
      if (!players.some(({ id }) => id === player)) this.all.delete(player)
    }
  }

  /** A node asks where an action of a player stands. Only an action that the game shares counts. */
  ask(node: Live, player: string, action: string, hears: boolean) {
    if (!this.shares.has(action)) return
    const asked = this.all.get(player) ?? { by: new Set(), heard: new Map() }
    this.all.set(player, asked)
    asked.by.add(node)
    asked.heard.set(action, hears || asked.heard.get(action) === true)
  }

  /**
   * Which nodes ask how a player steers. It is nothing when some of them are not the player's own, because then nobody can
   * tell whom else that moves. A world is different: all that its systems do is in the world.
   */
  of(player: string): { readonly by: readonly number[]; readonly heard: ReadonlyMap<string, boolean> } | undefined {
    const asked = this.all.get(player)
    if (!asked) return undefined
    const whose = (node: Live | undefined): string | undefined => node && (node.owner?.id ?? whose(node.parent))
    for (const node of asked.by) if (node.freed) asked.by.delete(node)
    const by = [...asked.by]
    return by.length > 0 && by.every(node => isWorld(node) || whose(node) === player)
      ? { by: by.map(({ id }) => id), heard: asked.heard } : undefined
  }
}
