import { Input } from "arcadekit"

export function response(deadZone: number) {
  const Helm = Input.actions("Helm", {
    Steer: Input.axis({ steps: 64 })
  })
  const HelmKeys = Input.bind(Helm, { Steer: [Input.padAxis("LeftX", { deadZone, curve: 1.4 })] })
  const seat = Input.sampler({ controls: [HelmKeys] })
  const sample = (stick: number) => Number(seat.sample([{ axes: [stick], buttons: [] }]).actions[Helm.Steer.id] ?? 0)
  const points = Array.from({ length: 201 }, (_, x) => `${x},${50 - sample((x - 100) / 100) * 50}`)
  return { sample, points: points.join(" ") }
}
