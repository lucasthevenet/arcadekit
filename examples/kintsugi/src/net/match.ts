import type { DuelProps, Look } from "../fight/model.ts"

/** The duel of the lab: two players, no entrance. */
export const linkProps = (looks: readonly [Look, Look]): DuelProps => ({ looks, cpu: [null, null], training: false, quick: true })
