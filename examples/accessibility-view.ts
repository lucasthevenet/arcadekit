import { Effect } from "effect"
import { Accessibility, Captions, Focus, Haptics } from "arcadekit/accessibility"
import { notes, play, words } from "./accessibility.ts"

const root = document.querySelector("main")!
const group = document.querySelector("section")!
const reset = document.querySelector<HTMLButtonElement>("#reset")!
const select = document.querySelector("select")!
const caption = document.querySelector<HTMLElement>("#caption")!
const bells = notes.map((_, i) => {
  const button = group.appendChild(document.createElement("button"))
  const color = ["#ffb489", "#ffe087", "#9be0cd"][i]
  button.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true">
    <circle cx="50" cy="18" r="12" fill="none" stroke="${color}" stroke-width="6"/>
    <circle cx="50" cy="77" r="13" fill="#ffa25c"/>
    <path d="M13 73Q22 64 22 49C22 7 78 7 78 49Q78 64 87 73V78H13Z" fill="${color}"/>
    <path d="M36 42Q38 32 47 31" fill="none" stroke="#fff9d0" stroke-width="6" stroke-linecap="round"/>
    <path d="M20 67H80" stroke="#133936" stroke-width="3"/></svg><span></span>`
  return button
})
const settings = (["captions", "quiet", "large", "contrast", "vibration", "sound"] as const).map(key => {
  const label = document.querySelector("footer")!.appendChild(document.createElement("label"))
  const input = label.appendChild(document.createElement("input"))
  input.type = "checkbox"
  input.id = key
  return { key, input, span: label.appendChild(document.createElement("span")) }
})
let audio: AudioContext | undefined
function tone(i: number) {
  if (!window.AudioContext) return
  const ctx = audio ??= new AudioContext()
  void ctx.resume()
  const osc = ctx.createOscillator(), gain = ctx.createGain()
  osc.frequency.value = [330, 440, 660][i]!
  gain.gain.setValueAtTime(.13, ctx.currentTime)
  gain.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + .6)
  osc.connect(gain).connect(ctx.destination)
  osc.start()
  osc.stop(ctx.currentTime + .6)
}
const run = Effect.scoped(Effect.gen(function*() {
  const a = yield* Accessibility.mount(root)
  const focus = yield* Focus.group(group)
  let score = 0, sound = true, frame = 0, lang = words("en")
  let track = Captions.track([])
  const show = () => {
    const t = lang.text
    root.querySelector("h1")!.textContent = t("title")
    group.setAttribute("aria-label", t("notes"))
    root.querySelector("p")!.textContent = t("hint")
    reset.textContent = t("reset")
    for (const setting of settings) setting.span.textContent = t(setting.key)
    notes.forEach((note, i) => { bells[i]!.querySelector("span")!.textContent = t(note) })
    root.querySelector("output")!.value = score === 3 ? t("win") : t("score", { n: score })
  }
  for (const { key, input } of settings) {
    input.checked = { captions: true, quiet: a.read().reducedMotion, contrast: a.read().highContrast,
      large: false, sound: true, vibration: false }[key]
    input.onchange = () => {
      const on = input.checked
      if (key === "sound") sound = on
      else a.update({ captions: { captions: on }, quiet: { reducedMotion: on }, contrast: { highContrast: on },
        large: { textScale: on ? 1.25 : 1 }, vibration: { haptics: on } }[key])
    }
  }
  select.onchange = () => {
    lang = words(select.value)
    a.update({ locale: lang.locale })
    track = Captions.track([])
    show()
  }
  reset.onclick = () => { score = 0; track = Captions.track([]); show(); focus.move("first") }
  bells.forEach((button, i) => {
    button.onclick = () => {
      if (sound) tone(i)
      void Haptics.pulse({ enabled: a.read().haptics, duration: 45 })
      const note = notes[i]!
      score = play(score, note)
      const name = lang.text("caption", { note: lang.text(note) })
      const text = score === 0 ? name + " · " + lang.text("miss") : name
      const start = performance.now()
      track = Captions.track([{ text, start, end: start + 1600 }])
      a.announce(text)
      show()
    }
  })
  function loop(now: number) {
    const text = a.read().captions ? track.at(now)[0]?.text ?? "" : ""
    if (caption.textContent !== text) caption.textContent = text
    if (document.hasFocus()) focus.gamepad(navigator.getGamepads?.()[0] ?? null)
    frame = requestAnimationFrame(loop)
  }
  show()
  loop(performance.now())
  yield* Effect.addFinalizer(() => Effect.sync(() => {
    cancelAnimationFrame(frame)
    void audio?.close()
    for (const button of [...bells, reset]) button.onclick = null
    for (const setting of settings) setting.input.onchange = null
    select.onchange = null
  }))
  yield* Effect.never
}))
const fiber = Effect.runFork(run)
window.addEventListener("pagehide", () => fiber.interruptUnsafe())
