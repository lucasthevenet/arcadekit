/** The buttons that bots held down in the last ticks, on a page that is not told of them. */

/** For how many ticks at least the buttons are remembered. That has to be more than a page runs ahead of its room. */
const remembered = 600

export class Downs {
  /** By the bot, as `botOf` in the tree names it, and then by tick. */
  private readonly all = new Map<string, Map<number, readonly string[]>>()

  at(bot: string, tick: number): readonly string[] | undefined {
    return this.all.get(bot)?.get(tick)
  }

  keep(bot: string, tick: number, down: readonly string[]) {
    const held = this.all.get(bot) ?? new Map<number, readonly string[]>()
    this.all.set(bot, held.set(tick, down))
  }

  /** To be called after each tick. Once in `remembered` ticks it forgets what is older than that. */
  forget(tick: number) {
    if (tick % remembered !== 0) return
    for (const [bot, held] of this.all) {
      for (const at of held.keys()) if (at < tick - remembered) held.delete(at)
      if (held.size === 0) this.all.delete(bot)
    }
  }
}
