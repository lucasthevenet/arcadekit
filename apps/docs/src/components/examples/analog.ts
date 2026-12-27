import { Input } from "arcadekit"

export function response(deadZone: number) {
  const Helm = Input.actions("Helm", {
    Steer: Input.axis([Input.padAxis("LeftX", { deadZone, curve: 1.4 })], { steps: 64 })
  })
  const seat = Input.sampler({ actions: [Helm] })
  const sample = (stick: number) => Number(seat.sample([{ axes: [stick], buttons: [] }]).actions[Helm.Steer.id] ?? 0)
  const points = Array.from({ length: 201 }, (_, x) => `${x},${50 - sample((x - 100) / 100) * 50}`)
  return { sample, points: points.join(" ") }
}
