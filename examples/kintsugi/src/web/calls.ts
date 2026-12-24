import { type DuelState, type Impact, type Look, phaseTicks } from "../fight/model.ts"
import { entries, nameOf, numerals, ordinals } from "./catalogue.ts"
import { brushed, type H } from "./ink.ts"

/** Ticks a word stays beside the fighter it praises. */
const spoken = 52

/** What an impact is called, and nothing for the ones that speak for themselves. */
function wordFor({ kind, note }: Impact): string | undefined {
  if (note === "counter") return "Counter"
  if (note === "punish") return "Punish"
  if (note === "tech") return "Broke free"
  if (note === "armour") return "Shrugged off"
  return kind === "parry" ? "Parry" : kind === "throw" ? "Thrown" : kind === "mend" ? "Mended" : undefined
}

/** The newest word for a seat. Armour praises whoever took the blow, and everything else whoever dealt it. */
export function callout(h: H, m: DuelState, seat: Look) {
  const said = m.impacts.findLast(impact => {
    if (m.tick - impact.tick > spoken || !wordFor(impact)) return false
    return impact.note === "tech" || (impact.note === "armour" ? impact.by !== seat : impact.by === seat)
  })
  if (!said) return null
  const golden = said.kind === "parry" || said.kind === "mend"
  return h.div.key("word" + seat + said.id).class("word", seat === 0 ? "west" : "east", golden && "golden").children(
    h.span(wordFor(said)!)
  )
}

interface Call {
  readonly key: string
  readonly kanji: string
  readonly text: string
  readonly line?: string
  readonly tone: "vermilion" | "ink" | "gold"
  /** Ticks before it is gone. */
  readonly left: number
}

/** What is written across the sky now, if anything. The first tick of a phase starts each stroke. */
export function callOf(m: DuelState, training: boolean): Call | undefined {
  const { phase, phaseTick, round, winner } = m
  switch (phase) {
    case "ready":
      if (training) return undefined
      return {
        key: "round" + round, kanji: numerals[round - 1] ?? "", text: `Round ${ordinals[round - 1] ?? round}`,
        tone: "ink", left: phaseTicks.ready - phaseTick
      }
    case "fight":
      return phaseTick >= 46 ? undefined
        : { key: "fight" + round, kanji: "始め", text: "Fight", tone: "vermilion", left: 46 - phaseTick }
    case "broken": {
      if (phaseTick >= 150) return undefined
      const line = winner === -1 ? "Neither stands" : `${nameOf(m.fighters[winner].look)} takes the round`
      return m.clock === 0
        ? { key: "time" + round, kanji: "", text: "Time", line, tone: "ink", left: 150 - phaseTick }
        : { key: "broken" + round, kanji: "破", text: "Broken", line, tone: "vermilion", left: 150 - phaseTick }
    }
    case "whole":
      return phaseTick < 50 || phaseTick >= 180 ? undefined
        : {
          key: "whole" + round, kanji: "継ぐ", text: "Mended", line: "Stronger where it broke",
          tone: "gold", left: 180 - phaseTick
        }
    case "enter":
    case "over":
      return undefined
    default:
      return phase satisfies never
  }
}

export function announcement(h: H, m: DuelState, training: boolean) {
  const call = callOf(m, training)
  if (!call) return null
  const { key, kanji, left, line, text, tone } = call
  return h.div.key(key).class("call", tone, left < 10 && "leaving").children(
    h.span.class("stroke"), kanji ? brushed(h, kanji) : null, h.strong(text), line ? h.em(line) : null
  )
}

/** The first look at each fighter, as a caption beside them. */
export function caption(h: H, m: DuelState) {
  if (m.phase !== "enter") return null
  const seat = m.phaseTick < 80 ? 0 : m.phaseTick < 160 ? 1 : undefined
  if (seat === undefined) return null
  const { epithet, kanji, name } = entries[m.fighters[seat].look]
  return h.div.key("caption" + seat).class("caption", seat === 0 ? "west" : "east").children(
    brushed(h, kanji), h.strong(name), h.em(epithet)
  )
}

/** The same news for people who listen. It changes with the round and not with every blow. */
export function spokenNews(m: DuelState): string {
  const call = callOf(m, false)
  if (call) return call.line ? `${call.text}. ${call.line}.` : `${call.text}.`
  const seat = m.fighters.findIndex(f => f.health > 0 && f.health < 250)
  return m.phase === "fight" && seat >= 0 ? `${nameOf(m.fighters[seat]!.look)} is close to breaking.` : ""
}
