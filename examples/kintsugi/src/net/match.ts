import type { DuelProps, Look } from "../fight/model.ts"

/** Ticks a machine may play ahead of what the referee has confirmed. Both ends must agree on it. */
export const foresight = 22
/**
 * Ticks each way that the pretend network can take. The hands of a player travel to the referee and its answer travels
 * back, with two ticks to spare at either end. On a longer way they would reach the referee too late to count.
 */
export const longestDelay = foresight / 2 - 2

/** Seconds that a player may stop the match for both, all pauses taken together. The referee counts them. */
export const patience = 60

/** The duel of the lab: two players, no entrance. */
export const linkProps = (looks: readonly [Look, Look]): DuelProps => ({ looks, cpu: [null, null], training: false, quick: true })
