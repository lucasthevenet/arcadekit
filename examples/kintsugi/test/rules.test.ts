import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Bit } from "../src/fight/controls.ts"
import {
  arena, bar, maxCombo, maxGold, maxHealth, phaseTicks, roundTicks, type DuelProps, type Fighter
} from "../src/fight/model.ts"
import { moves, moveTicks, throwing, wakeTicks } from "../src/fight/moves.ts"
import { advance, begin } from "../src/fight/rules.ts"
import { dice, enter, hall, type Hall, plain } from "./dojo.ts"

const sagi = moves[0]
const fight = (name: string, play: (h: Hall) => void, props?: Partial<DuelProps>) =>
  it.effect(name, () => Effect.gen(function*() {
    play(hall(yield* enter(props)))
  }))
/** Seat 0 is hit by a jab-cross-kick. */
const bruise = (h: Hall) => {
  h.tap(1, "Light")
  h.until(() => h.fighter(1).contact === "hit")
  h.tap(1, "Light")
  h.until(() => h.fighter(1).action === "cross" && h.fighter(1).contact === "hit")
  h.tap(1, "Light")
  h.until(() => h.fighter(1).action === "kick" && h.fighter(1).contact === "hit")
}
const calm = (h: Hall) => h.until(() => h.fighter(0).action === "idle" && h.fighter(1).action === "idle")

describe("attacks", () => {
  fight("chain jab, cross and kick into one combo", h => {
    h.meet()
    bruise(h)
    const { combo, comboDamage, health, wounds, calm } = h.fighter(0)
    expect(combo).toBe(3)
    expect(calm).toBe(0)
    expect(health).toBe(maxHealth - comboDamage)
    expect(comboDamage).toBeGreaterThan(sagi.jab.damage + sagi.cross.damage)
    expect(wounds.map(wound => wound.size)).toEqual([1, 1, 2])
  })

  fight("land a whole string without falling behind", h => {
    h.meet()
    bruise(h)
    h.move(1, -1)
    h.tap(1, "Special")
    h.until(() => h.fighter(0).combo === 6)
    h.move(1, 0)
    const { health } = h.fighter(0)
    // Both go on as quickly as they can, so whoever is free later is the only one to be hit.
    h.until(() => {
      for (const seat of [0, 1] as const) h.hold(seat, "Light", h.state().tick % 2 === 0)
      return h.fighter(1).health < maxHealth || h.fighter(0).health < health
    })
    expect(h.fighter(0).health).toBeLessThan(health)
  })

  fight("remember a button pressed during hitstop", h => {
    h.meet()
    h.tap(0, "Light")
    h.until(() => h.state().freeze > 0)
    h.tap(0, "Heavy")
    expect(h.state().freeze).toBeGreaterThan(1)
    h.until(() => h.state().freeze === 0)
    h.story.tick()
    expect(h.fighter(0).action).toBe("palm")
  })

  fight("forget a button that was pressed too early", h => {
    h.tap(0, "Heavy")
    h.story.tick(5)
    h.tap(0, "Light")
    h.story.tick(moveTicks(sagi.palm))
    expect(h.fighter(0).action).toBe("idle")
  })

  fight("hurt more when they interrupt an attack", h => {
    h.meet()
    h.tap(1, "Heavy")
    h.tap(0, "Light")
    h.until(() => h.fighter(1).health < maxHealth)
    expect(maxHealth - h.fighter(1).health).toBe(Math.round(sagi.jab.damage * 1.2))
    expect(h.heard("hit").at(-1)).toMatchObject({ note: "counter", by: 0, toward: 1 })
  })

  fight("report the point of contact on the near side of the body", h => {
    h.meet()
    h.tap(0, "Light")
    h.until(() => h.heard("hit").length > 0)
    const [mark] = h.heard("hit")
    expect(mark!.y).toBeCloseTo(sagi.jab.box.y, 1)
    expect(mark!.x).toBeLessThan(h.fighter(1).x)
    expect(mark!.x).toBeGreaterThan(h.fighter(0).x)
  })

  fight("lift with the launcher, and let the fighter follow", h => {
    h.meet()
    h.hold(0, "Down")
    h.tap(0, "Heavy")
    h.hold(0, "Down", false)
    h.until(() => h.fighter(1).action === "launched")
    h.hold(0, "Up")
    h.until(() => h.fighter(0).action === "jump")
    h.hold(0, "Up", false)
    h.until(() => h.fighter(0).y > 0.3)
    h.tap(0, "Light")
    h.until(() => h.fighter(1).combo === 2)
    h.tap(0, "Heavy")
    h.until(() => h.fighter(1).combo === 3)
    h.until(() => h.fighter(1).action === "down")
    h.until(() => h.fighter(1).action === "wake")
    h.until(() => h.fighter(1).action === "idle")
    expect(h.fighter(1)).toMatchObject({ combo: 0, y: 0 })
  })

  fight("take three bars for an Art and make the most of a touch", h => {
    h.until(() => h.fighter(0).gold === maxGold)
    h.meet()
    h.hold(0, "Art")
    h.story.tick()
    expect(h.fighter(0).action).toBe("art")
    expect(h.fighter(0).gold).toBeLessThan(10)
    expect(h.heard("art")).toHaveLength(1)
    h.until(() => h.fighter(1).action === "launched")
    expect(h.fighter(1).combo).toBe(sagi.art.repeat!.times + 1)
    expect(h.fighter(1).comboDamage).toBeGreaterThan(200)
  }, { training: true })
})

describe("defence", () => {
  const strike = (h: Hall, crouch: boolean, attack: () => void) => {
    h.meet()
    h.move(1, 1)
    h.hold(1, "Down", crouch)
    attack()
    h.until(() => h.fighter(0).contact !== "none")
    return h.fighter(1)
  }
  const low = (h: Hall) => () => {
    h.hold(0, "Down")
    h.tap(0, "Light")
  }
  const overhead = (h: Hall) => () => {
    h.move(0, 1)
    h.tap(0, "Heavy")
    h.move(0, 0)
  }
  fight("holding away stops a jab", h => {
    expect(strike(h, false, () => h.tap(0, "Light"))).toMatchObject({ action: "block", health: maxHealth, wounds: [] })
  })
  fight("a low goes under a standing guard", h => {
    expect(strike(h, false, low(h)).health).toBeLessThan(maxHealth)
  })
  fight("a crouching guard stops a low", h => {
    expect(strike(h, true, low(h))).toMatchObject({ action: "crouchBlock", health: maxHealth })
  })
  fight("an overhead goes over a crouching guard", h => {
    expect(strike(h, true, overhead(h)).health).toBeLessThan(maxHealth)
  })
  fight("a standing guard stops an overhead", h => {
    expect(strike(h, false, overhead(h))).toMatchObject({ action: "block", health: maxHealth })
  })

  fight("Mend at the last moment turns the blow around", h => {
    h.meet()
    h.tap(0, "Heavy")
    h.story.tick(sagi.palm.startup - 5)
    h.tap(1, "Mend")
    h.until(() => h.heard("parry").length > 0)
    expect(h.fighter(0).action).toBe("stagger")
    expect(h.fighter(1)).toMatchObject({ action: "parry", health: maxHealth, gold: bar + 25 })
    // Free at once: a jab out of the parry lands long before the attacker has recovered.
    h.until(() => h.state().freeze === 0)
    h.tap(1, "Light")
    expect(h.fighter(1).action).toBe("jab")
    h.until(() => h.fighter(0).combo === 1)
  })

  fight("Mend too early leaves the guard open", h => {
    h.meet()
    h.tap(1, "Mend")
    h.story.tick(4)
    h.tap(0, "Heavy")
    h.until(() => h.fighter(0).contact !== "none")
    expect(h.fighter(1).health).toBeLessThan(maxHealth)
    expect(h.heard("heavy").at(-1)!.note).toBe("counter")
  })
})

describe("mending", () => {
  fight("turns a bar of gold into health, scars and a seam", h => {
    h.meet()
    bruise(h)
    calm(h)
    const hurt = h.fighter(0)
    expect(hurt.fracture).toBe(Math.floor((maxHealth - hurt.health) * 0.35))
    h.hold(0, "Mend")
    h.until(() => h.heard("mend").length > 0)
    const whole = h.fighter(0)
    expect(whole).toMatchObject({ health: hurt.health + hurt.fracture, fracture: 0, seams: 1, gold: hurt.gold - bar })
    expect(whole.wounds.every(wound => wound.mended > wound.at)).toBe(true)
  })
  fight("keeps what was poured when it stops halfway, but gives no seam", h => {
    h.meet()
    bruise(h)
    calm(h)
    const hurt = h.fighter(0)
    h.hold(0, "Mend")
    h.until(() => h.fighter(0).health > hurt.health + hurt.fracture / 3)
    h.hold(0, "Mend", false)
    h.story.tick()
    const { health, fracture, gold, seams } = h.fighter(0)
    expect(health + fracture).toBe(hurt.health + hurt.fracture)
    expect(gold).toBeGreaterThan(hurt.gold - bar)
    expect(seams).toBe(0)
  })
  fight("does nothing for a fighter who is not broken", h => {
    h.hold(0, "Mend")
    h.story.tick(70)
    expect(h.fighter(0)).toMatchObject({ gold: bar, seams: 0 })
  })
})

describe("throws", () => {
  const seize = (h: Hall) => {
    h.meet()
    h.move(1, 1)
    h.tap(0, "Grab")
    h.until(() => h.fighter(1).action === "held")
  }
  fight("beat a guard", h => {
    seize(h)
    h.until(() => h.fighter(1).action === "launched")
    expect(h.fighter(1).health).toBe(maxHealth - sagi.grab.damage)
    h.until(() => h.fighter(1).action === "down")
  })
  fight("come undone when Grab is pressed in time", h => {
    seize(h)
    h.until(() => h.fighter(1).frame === throwing.tech - 1)
    h.tap(1, "Grab")
    expect(h.heard("clash").at(-1)!.note).toBe("tech")
    expect([h.fighter(0).action, h.fighter(1).action]).toEqual(["backdash", "backdash"])
    h.story.tick(60)
    expect(h.fighter(1).health).toBe(maxHealth)
  })
  fight("hold when Grab is pressed too late", h => {
    seize(h)
    h.until(() => h.fighter(1).frame === throwing.tech)
    h.tap(1, "Grab")
    h.until(() => h.fighter(1).health < maxHealth)
  })
  fight("can go over the shoulder", h => {
    seize(h)
    h.move(0, -1)
    h.until(() => h.fighter(1).action === "down")
    expect(h.fighter(1).x).toBeLessThan(h.fighter(0).x)
  })
  fight("miss somebody who jumps", h => {
    h.meet()
    h.hold(1, "Up")
    h.tap(0, "Grab")
    h.story.tick(12)
    expect(h.fighter(1).action).toBe("jump")
    expect(h.fighter(0).contact).toBe("none")
  })
})

describe("the arena", () => {
  const corner = (h: Hall) => {
    h.move(1, 1)
    h.move(0, 1)
    h.until(() => h.fighter(1).x === arena.half && h.gap() < 0.75)
    h.move(0, 0)
    h.move(1, 0)
    h.story.tick()
  }
  fight("pushes the attacker back when the opponent is in the corner", h => {
    corner(h)
    const { x } = h.fighter(0)
    h.tap(0, "Heavy")
    h.until(() => h.fighter(0).contact === "hit")
    const forward = h.fighter(0).x
    h.story.tick(30)
    expect(h.fighter(1).x).toBe(arena.half)
    expect(forward).toBeGreaterThan(x - 1e-9)
    expect(h.fighter(0).x).toBeLessThan(forward - 0.2)
  })
  for (const button of ["Light", "Heavy", "Special"] as const) {
    for (const down of [false, true]) {
      for (const look of [0, 1] as const) {
        const keys = `${down ? "Down and " : ""}${button}`
        fight(`no endless combo with ${look ? "Tetsu" : "Sagi"} in the corner: ${keys}`, h => {
          corner(h)
          h.hold(0, "Down", down)
          h.move(0, 1)
          let stuck = 0
          let longest = 0
          for (let i = 0; i < 900; i++) {
            h.hold(0, button, i % 2 === 0)
            h.story.tick()
            const { combo, calm } = h.fighter(1)
            stuck = calm === 0 ? stuck + 1 : 0
            longest = Math.max(longest, stuck)
            expect(combo).toBeLessThanOrEqual(maxCombo)
          }
          expect(longest).toBeLessThan(260)
        }, { looks: [look, 0], training: true })
      }
    }
  }
  fight("never lets them lose sight of each other", h => {
    h.move(0, -1)
    h.move(1, 1)
    h.story.tick(400)
    expect(h.gap()).toBeCloseTo(arena.apart, 5)
  })
  it("is as fair to one seat as to the other, also at the edge of the lake", () => {
    /** Hands that push one way for a while and strike at random. */
    const wild = (roll: () => number) => {
      const ways = [Bit.Left, Bit.Right, Bit.Left | Bit.Down, Bit.Right | Bit.Up, 0] as const
      let way = 0
      return () => {
        if (roll() < 0.05) way = ways[Math.floor(roll() * 5)]!
        return way | (roll() < 0.6 ? Bit.Light << Math.floor(roll() * 7) : 0)
      }
    }
    const swap = (hands: number) =>
      hands & ~(Bit.Left | Bit.Right) | (hands & Bit.Left ? Bit.Right : 0) | (hands & Bit.Right ? Bit.Left : 0)
    const seen = ({ action, frame, gold, health, x }: Fighter, side: 1 | -1) =>
      ({ action, frame, gold, health, x: Number((x * side).toFixed(6)) + 0 })
    for (let seed = 0; seed < 16; seed++) {
      const looks = [seed & 1, seed >> 1 & 1] as DuelProps["looks"]
      const [one, two] = [wild(dice(seed)), wild(dice(seed + 100))]
      const props: DuelProps = { ...plain, looks }
      const mirror: DuelProps = { ...plain, looks: [looks[1], looks[0]] }
      let a = begin(props)
      let b = begin(mirror)
      for (let tick = 0; tick < 3000; tick++) {
        const [p, q] = [one(), two()]
        a = advance(a, props, [p, q], () => 0.5).next
        b = advance(b, mirror, [swap(q), swap(p)], () => 0.5).next
        expect(b.fighters.map(f => seen(f, -1))).toEqual([seen(a.fighters[1], 1), seen(a.fighters[0], 1)])
      }
    }
  })
  fight("two taps of a direction make a dash", h => {
    h.move(0, 1)
    h.story.tick(2)
    h.move(0, 0)
    h.story.tick(2)
    h.move(0, 1)
    h.story.tick()
    expect(h.fighter(0).action).toBe("dash")
  })
  fight("a jump can cross over, and both turn around", h => {
    h.meet(0.9)
    h.move(0, 1)
    h.hold(0, "Up")
    h.story.tick()
    h.hold(0, "Up", false)
    h.until(() => h.fighter(0).action === "land")
    h.move(0, 0)
    h.story.tick(4)
    expect(h.fighter(0).x).toBeGreaterThan(h.fighter(1).x)
    expect([h.fighter(0).facing, h.fighter(1).facing]).toEqual([-1, 1])
  })
})

describe("getting up", () => {
  /** Seat 1 throws seat 0, then runs up and stands over the body. */
  const floor = (h: Hall) => {
    h.meet(0.7)
    h.tap(1, "Grab")
    h.until(() => h.fighter(0).action === "down" && h.fighter(1).action === "idle")
    h.move(1, -1)
    h.tap(1, "Dash")
    h.until(() => h.gap() < 0.75)
    h.move(1, 0)
  }
  fight("never strikes", h => {
    floor(h)
    h.until(() => h.fighter(0).action === "wake")
    let ticks = 0
    h.until(() => {
      if (h.fighter(0).action === "wake") ticks++
      expect(h.fighter(1).health).toBe(maxHealth)
      return h.fighter(0).action !== "wake"
    })
    expect(ticks).toBe(wakeTicks)
    expect(h.fighter(0).contact).toBe("none")
  })
  fight("can turn into the rising attack, which runs its full length", h => {
    floor(h)
    h.until(() => h.fighter(0).action === "wake" && h.fighter(0).frame > wakeTicks - 4)
    h.hold(0, "Down")
    h.tap(0, "Special")
    h.hold(0, "Down", false)
    h.until(() => h.fighter(0).action === "rise")
    const { turn } = h.fighter(0)
    let longest = 0
    h.until(() => {
      if (h.fighter(0).turn === turn) longest = Math.max(longest, h.fighter(0).frame)
      return h.fighter(0).turn !== turn
    })
    expect(longest).toBe(moveTicks(sagi.rise) - 1)
    expect(h.fighter(1).health).toBeLessThan(maxHealth)
  })
})

describe("projectiles", () => {
  fight("leave the hands one at a time", h => {
    h.move(0, -1)
    h.move(1, 1)
    h.until(() => h.gap() > arena.apart - 0.1)
    h.move(0, 0)
    h.move(1, 0)
    let most = 0
    for (let i = 0; i < 240; i++) {
      h.hold(0, "Special", i % 2 === 0)
      h.story.tick()
      most = Math.max(most, h.state().shots.length)
    }
    expect(most).toBe(1)
    expect(h.heard("shot").length).toBeGreaterThan(1)
  })
  fight("meet in the middle and undo each other", h => {
    h.hold(0, "Special")
    h.tap(1, "Special")
    h.until(() => h.heard("clash").length > 0)
    expect(h.state().shots).toEqual([])
    expect(h.heard("clash")[0]!.x).toBeCloseTo(0, 5)
    h.story.tick(60)
    expect([h.fighter(0).health, h.fighter(1).health]).toEqual([maxHealth, maxHealth])
  })
  fight("are swallowed by a parry without hurting the one who threw them", h => {
    h.tap(0, "Special")
    h.until(() => (h.state().shots[0]?.x ?? -9) > h.fighter(1).x - 0.8)
    h.tap(1, "Mend")
    h.until(() => h.heard("parry").length > 0)
    expect(h.state().shots).toEqual([])
    expect(h.fighter(0).action).not.toBe("stagger")
    expect(h.fighter(1)).toMatchObject({ health: maxHealth, gold: bar + 25 })
  })
  fight("die out over the lake", h => {
    h.tap(0, "Special")
    h.until(() => (h.state().shots[0]?.x ?? -9) > h.fighter(1).x - 1.4)
    h.tap(1, "Up")
    h.until(() => h.heard("burst").length > 0)
    expect(h.state().shots).toEqual([])
    expect(h.fighter(1).health).toBe(maxHealth)
  })
})

describe("rounds", () => {
  fight("go to whoever has more health when the time is up", h => {
    h.meet()
    h.tap(1, "Light")
    h.story.tick(roundTicks + 40)
    const rounds = h.story.emitted.filter(message => message.tag === "RoundWon")
    expect(rounds.map(message => message.body)).toMatchObject([{ winner: 1, round: 1 }])
    expect(h.fighter(1).wins).toBe(1)
  })
  fight("wait for a throw that has caught somebody when the time runs out", h => {
    h.meet()
    bruise(h)
    calm(h)
    h.meet()
    h.until(() => h.state().clock === throwing.hold, roundTicks)
    h.tap(0, "Grab")
    h.until(() => h.state().phase === "broken")
    // Seat 0 was behind until the slam.
    expect(h.state()).toMatchObject({ clock: 0, winner: 0 })
    const { health } = h.fighter(1)
    expect(health).toBe(maxHealth - sagi.grab.damage)
    h.story.tick(phaseTicks.broken - 1)
    expect([h.fighter(0).health > 0, h.fighter(1).health]).toEqual([true, health])
  })
  fight("can end in a draw", h => {
    h.story.tick(roundTicks)
    expect(h.state()).toMatchObject({ phase: "broken", winner: -1 })
    expect(h.state().fighters.map(f => f.wins)).toEqual([1, 1])
  })
  fight("follow one another until somebody has won twice", h => {
    const beat = () => h.until(() => {
      const { phase } = h.state()
      if (phase !== "fight") return true
      h.move(0, h.gap() > 1 ? 1 : 0)
      h.hold(0, "Light", h.state().tick % 2 === 0 && h.gap() <= 1.05)
      return false
    }, 5000)
    beat()
    expect(h.state()).toMatchObject({ phase: "broken", winner: 0, round: 1 })
    expect(h.state().freeze).toBeGreaterThan(20)
    expect(h.fighter(1).action).toBe("broken")
    expect(h.heard("break")).toHaveLength(1)
    h.hold(0, "Light", false)
    h.move(0, 0)
    h.story.tick(phaseTicks.broken - 1)
    expect(h.fighter(0).action).toBe("victory")
    h.story.tick()
    expect(h.state()).toMatchObject({ phase: "whole", round: 2 })
    expect(h.fighter(1).action).toBe("whole")
    h.story.tick(phaseTicks.whole)
    expect(h.state().phase).toBe("ready")
    for (const f of h.state().fighters) {
      expect(f).toMatchObject({ health: maxHealth, fracture: 0, action: "idle" })
      expect(f.wounds.every(wound => wound.mended >= 0)).toBe(true)
    }
    expect(h.fighter(1).wounds.length).toBeGreaterThan(0)
    expect(h.gap()).toBeCloseTo(2.6, 9)
    h.story.tick(phaseTicks.ready)
    beat()
    h.story.tick(phaseTicks.broken + 200)
    expect(h.state()).toMatchObject({ phase: "over", winner: 0, round: 2 })
    const won = h.story.emitted.map(message => message.tag).filter(tag => tag.endsWith("Won"))
    expect(won).toEqual(["RoundWon", "RoundWon", "MatchWon"])
  })
  fight("never end in training", h => {
    h.meet()
    for (let i = 0; i < 40; i++) {
      h.tap(0, "Heavy")
      h.story.tick(25)
    }
    expect(h.state()).toMatchObject({ phase: "fight", clock: roundTicks })
    expect(h.fighter(1).health).toBeGreaterThan(0)
    h.story.tick(260)
    expect(h.fighter(1).health).toBe(maxHealth)
    expect(h.fighter(0).gold).toBe(maxGold)
  }, { training: true })
})
