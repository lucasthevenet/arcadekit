import type { DuelProps, Look } from "../fight/model.ts"

/** The match a room name asks for. A transport is told nothing else, so the name carries the fighters. */
export const roomOf = (attempt: number, looks: readonly [Look, Look]) => `lab-${attempt}-${looks[0]}${looks[1]}`
export const linkProps = (looks: readonly [Look, Look]): DuelProps => ({ looks, cpu: [null, null], training: false, quick: true })
/** The fighters a room name carries. */
export const looksOf = (room: string) => [room.at(-2) === "1" ? 1 : 0, room.at(-1) === "0" ? 0 : 1] as const
