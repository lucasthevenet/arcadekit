/** Parts of any kind on their way to a machine that lacks them. A match sends its meshes like this, see `loading.test.ts`. */
import { describe, expect, it } from "vitest"
import { type Due, type Part, Sending, Taking } from "../dist/server/parts.js"

const kb = 1024, nowhere = Infinity
/** Bytes that differ from one part to the next, and along each of them. */
const part = (name: string, size: number, away = nowhere): Due =>
  ({ name, away, bytes: Uint8Array.from({ length: size }, (_, i) => i * 31 + i / 251 + name.charCodeAt(0)) })
const plain = ({ name, bytes }: Part) => ({ name, bytes })
/** Everything that a room sends to a machine that answers each packet at once, and the size of each packet. */
function carry(sending: Sending, taking = new Taking()) {
  const whole: Part[] = [], sizes: number[] = [], seen: { readonly got: number; readonly of: number }[] = []
  for (let packets = sending.packets(); packets.length > 0; packets = sending.packets()) {
    for (const packet of packets) {
      const { whole: more, ...now } = taking.take(packet)
      sizes.push(packet.length)
      whole.push(...more)
      seen.push(now)
      sending.hear(now.got)
    }
  }
  return { whole, sizes, seen, names: whole.map(({ name }) => name) }
}

describe("parts", () => {
  it("cuts what is large and puts what is small together, and all of it arrives as it was", () => {
    const large = part("large", 100 * kb + 7, 1), small = Array.from({ length: 40 }, (_, i) => part(`small ${10 + i}`, 900, 2))
    const tiny = Array.from({ length: 600 }, (_, i) => part(`tiny ${100 + i}`, 1, 3)), empty = part("empty", 0, 4)
    const sending = new Sending(new Set())
    sending.want([empty, ...tiny, ...small, large])
    const { whole, sizes, seen } = carry(sending)
    expect(whole).toEqual([large, ...small, ...tiny, empty].map(plain))
    // The names and the numbers of 256 pieces are the most that a packet has besides the bytes themselves.
    for (const size of sizes) expect(size).toBeLessThan(24 * kb)
    const all = large.bytes.length + 40 * 900 + 600
    expect(sizes.length).toBeLessThan(all / (16 * kb) + 3)
    expect(seen.map(({ of }) => of)).toEqual(sizes.map(() => all))
    expect(seen.at(-1)).toEqual({ got: all, of: all })
  })

  it("sends the nearest part first, then by name, and nothing that the machine has", () => {
    const parts = [part("d", 9), part("far", 9, 80), part("b", 9), part("near", 9, 0.5), part("had", 9, 0), part("c", 9, 3), part("a", 9, 3)]
    const sending = new Sending(new Set(["had", "never heard of"]))
    sending.want(parts)
    expect(carry(sending).names).toEqual(["near", "a", "c", "far", "b", "d"])
    // It was all sent, so it takes nothing to ask for it again.
    sending.want(parts)
    expect(sending.packets()).toEqual([])
    expect(sending.near).toBe(true)
  })

  it("has no more on its way than the window, however the answers come", () => {
    const sending = new Sending(new Set()), taking = new Taking()
    sending.want([part("mountain", 700 * kb)])
    expect(sending.near).toBe(false)
    const first = sending.packets()
    expect(first).toHaveLength(16)
    expect(sending.packets()).toEqual([])
    const got = first.map(packet => taking.take(packet).got)
    expect(got.at(-1)).toBe(256 * kb)
    // An answer that was overtaken takes nothing back.
    sending.hear(got[7]!)
    sending.hear(got[2]!)
    expect(sending.packets()).toHaveLength(8)
    expect(() => sending.hear(700 * kb)).toThrow("more than was sent")
    expect(sending.near).toBe(false)
  })

  it("counts the beats in which nothing arrives of what is on its way", () => {
    const sending = new Sending(new Set())
    expect([sending.waited(), sending.waited()]).toEqual([0, 0])
    sending.want([part("hill", 40 * kb)])
    sending.packets()
    expect([sending.waited(), sending.waited()]).toEqual([1, 2])
    sending.hear(16 * kb)
    // To say the same again is no sign of life.
    expect([sending.waited(), (sending.hear(16 * kb), sending.waited())]).toEqual([1, 2])
    sending.hear(40 * kb)
    expect(sending.waited()).toBe(0)
  })

  it("goes on with other parts when the match has others, and keeps the half that was sent", () => {
    const old = part("old", 600 * kb, 5), kept = part("kept", 100 * kb, 6), late = part("late", 50 * kb, 1)
    const sending = new Sending(new Set()), taking = new Taking()
    sending.want([old, kept])
    const start = sending.packets().map(packet => taking.take(packet))
    sending.hear(start.at(-1)!.got)
    sending.want([kept, late])
    const { names, seen } = carry(sending, taking)
    expect(names).toEqual(["late", "kept"])
    expect(seen.at(-1)).toEqual({ got: 406 * kb, of: 406 * kb })
    // The first half of it is there already.
    sending.want([old])
    const rest = carry(sending, taking)
    expect(rest.whole).toEqual([plain(old)])
    expect(rest.seen.at(-1)!.got).toBe(750 * kb)
  })

  it("takes no piece that does not go on where the last one ended", () => {
    const packetsOf = () => {
      const sending = new Sending(new Set())
      sending.want([part("hill", 64 * kb)])
      return sending.packets()
    }
    const [one, two, three] = packetsOf() as [Uint8Array, Uint8Array, Uint8Array]
    const skipped = new Taking()
    skipped.take(one)
    expect(() => skipped.take(three)).toThrow("A piece of hill is missing")
    const twice = new Taking()
    twice.take(one)
    expect(() => twice.take(one)).toThrow("A piece of hill is missing")
    expect(() => new Taking().take(two)).toThrow("A piece of hill is missing")
    for (const broken of [new Uint8Array(0), one.subarray(0, 100), Uint8Array.of(...one, 1)]) {
      expect(() => new Taking().take(broken)).toThrow("This packet is damaged")
    }
  })

  it.each([[1, 100], [2, 60], [10, 50], [50, 150], [10, 250]])("shares a link of %s Mbit/s and %s ms with the ticks of a match, and holds none up for long", (mbit, trip) => {
    let now = 0
    const sending = new Sending([], () => now), taking = new Taking(), rate = mbit * 125_000
    const down: { readonly at: number; readonly packet: Uint8Array }[] = [], up: { readonly at: number; readonly got: number }[] = []
    // A second mesh comes some seconds after the first one is there.
    const begins = [0, 30], ends: number[] = []
    let free = 0, waited = 0
    const put = (size: number) => free = Math.max(free, now) + size / rate
    for (let tick = 0; ends.length < 2; tick++) {
      expect(tick).toBeLessThan(60 * 60)
      now = tick / 60
      if (now === begins[ends.length]) sending.want([part(`mountain ${ends.length}`, 900 * kb)])
      while (up[0] && up[0].at <= now) sending.hear(up.shift()!.got)
      for (const packet of sending.packets()) down.push({ at: put(packet.length) + trip / 2000, packet })
      // A tick goes out behind all of that.
      waited = Math.max(waited, free - now)
      put(400)
      // The page answers in its next beat.
      while (down[0] && down[0].at <= now) {
        const { got, whole } = taking.take(down.shift()!.packet)
        up.push({ at: now + trip / 2000, got })
        ends.push(...whole.map(() => now))
      }
    }
    expect(waited).toBeLessThan(0.1)
    // It finds out how fast the link is within a second and 16 trips, and then takes most of what the ticks leave of it.
    ends.forEach((end, i) => expect(end - begins[i]!).toBeLessThan(1 + 16 * trip / 1000 + 1.2 * 900 * kb / (rate - 400 * 60)))
  })

  it("sends again what both ends forgot, and a part that had gone out in half from its beginning", () => {
    const sending = new Sending(new Set()), taking = new Taking(), had = part("had", 9 * kb, 1), gone = part("gone", 9 * kb, 2), half = part("half", 400 * kb, 3)
    sending.want([had, gone, half])
    const first = sending.packets().map(packet => taking.take(packet))
    expect(first.flatMap(({ whole }) => whole.map(({ name }) => name))).toEqual(["had", "gone"])
    expect([sending.amid, sending.size]).toEqual([true, 256 * kb])
    sending.keep(["had"])
    taking.forget()
    expect([sending.has("had"), sending.has("gone"), sending.amid, sending.size]).toEqual([true, false, false, 0])
    sending.hear(first.at(-1)!.got)
    sending.want([had, gone, half])
    expect(carry(sending, taking).whole).toEqual([gone, half].map(plain))
  })
})
