/** Whether the player is at the page. A game cannot ask, because its machines would not agree. */
import * as Effect from "effect/Effect"
import { Channel, type Run } from "../node/tree.js"

/** Where a page is for its player: it has the focus, it is only seen, or neither. What is hidden never has the focus. */
export type Presence = "focused" | "visible" | "hidden"
const rank: Readonly<Record<Presence, number>> = { hidden: 0, visible: 1, focused: 2 }

/**
 * How many beats a page gets when it is hidden, because it gets no more until it is back. In the first one its nodes hear
 * of it, and in the second one its matches ask what those nodes made of it, such as whether to stand still.
 */
export const lastBeats = 2

export class Attention {
  readonly away = new Channel<void>()
  /** Where the page was when this beat began. All of a beat sees the same. */
  now: Presence
  private latest: Presence
  private left = false
  constructor(private readonly ask: () => Presence = () => "focused") {
    this.now = this.latest = ask()
  }
  /** Look at the page. A host does so when something may have changed, because a beat may come too late to see it. */
  notice() {
    const before = this.latest
    this.latest = this.ask()
    if (rank[this.latest] < rank[before]) this.left = true
  }
  /** A beat begins. Tell who listens when the player has turned away since the last one, also if they are back. */
  begin(): Run {
    this.notice()
    this.now = this.latest
    if (!this.left) return Effect.void
    this.left = false
    return this.away.tell(undefined)
  }
}
