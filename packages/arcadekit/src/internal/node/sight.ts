/** Whether a node of a page is in the picture. A surface marks what it shows, and a tick only compares two numbers. */
import { exact, type Time } from "./time.js"
import type { Beat, Live, Run } from "./tree.js"

/** The nearest node, from this one up, that says how far it reaches. */
function holderOf(node: Live): Live | undefined {
  let at: Live | undefined = node
  while (at && !at.drawings.some(({ _tag }) => _tag === "Reach")) at = at.parent
  return at
}

/** Whether some of what is around a node was in the last picture. What nothing is known of counts as seen. */
export function sightOf(node: Live): () => boolean {
  const { tree } = node
  let holder: Live | null | undefined
  return () => {
    const { drawn } = tree
    if (!tree.reaches || drawn === undefined) return true
    if (holder === undefined) {
      const found = holderOf(node) ?? null
      if (tree.making > 0) return true
      holder = found
    }
    return holder === null || holder.seen >= drawn || node.seen >= drawn
  }
}

/** How many ticks something rests for at most when others follow it. After an hour out of sight there would be thousands of them. */
const Longest = 60

/**
 * The time of something that is only there to be seen. It rests while its node is out of sight, and goes on to now at once
 * when somebody asks.
 */
export class Resting {
  /** Whether it rested in its last turn. While it does not, nobody has to work out how late it is. */
  private asleep = false
  /** The moment of its node that it stands at, while it is asleep. */
  private at = 0
  /** How long each tick was in which it rested. */
  rate = 1
  /** The tick in which it has had its turn. */
  private turn: Beat | undefined
  /**
   * `busy` says why it has to go on although nobody sees it. `follows` says whether something else comes after it. When
   * that is depends on how long each tick was, so it rests only while they are equal, and not for long.
   */
  constructor(private readonly node: Live, private readonly time: Time, inSight: () => boolean, busy: () => boolean, follows: () => boolean, run: Run) {
    node.process(run, undefined, () => {
      this.turn = node.tree.beat
      if (inSight() || busy()) return false
      if (this.asleep && follows() && (time.rate !== this.rate || this.behind >= Longest)) return false
      if (!this.asleep) this.at = exact(time.now - time.pace)
      this.rate = time.rate
      return this.asleep = true
    })
  }
  /** The moment that it can go on to. Before its turn in a tick, that tick does not count. */
  private get until(): number {
    const { time, turn, node: { tree: { beat } } } = this
    return exact(time.now - (beat && turn !== beat ? time.pace : 0))
  }
  /** How many ticks it has to go on for whoever asks now. */
  get behind(): number {
    return this.asleep ? Math.max(0, exact(this.until - this.at)) : 0
  }
  /** Say that it goes on, and by how many ticks. In its turn that wakes it up. */
  go(): number {
    if (!this.asleep) return this.time.pace
    const { behind, until, turn, node: { tree: { beat } } } = this
    this.at = until
    if (beat && turn === beat) this.asleep = false
    return behind
  }
}
