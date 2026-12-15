import * as Effect from "effect/Effect"
import { direction } from "./Locale.js"

export interface Settings {
  readonly locale?: string
  readonly textScale?: number
  readonly reducedMotion?: boolean
  readonly highContrast?: boolean
  readonly captions?: boolean
  readonly haptics?: boolean
}

/** Attach preferences and a polite live region to a dedicated game root for the current scope. */
export function mount(root: HTMLElement, initial: Settings = {}) {
  return Effect.acquireRelease(Effect.sync(() => {
    const doc = root.ownerDocument, win = doc.defaultView
    const motion = win?.matchMedia?.("(prefers-reduced-motion: reduce)")
    const contrast = win?.matchMedia?.("(prefers-contrast: more)")
    const attrs = ["dir", "lang", "data-reduced-motion", "data-high-contrast", "data-captions"]
    const prior = attrs.map(key => root.getAttribute(key))
    const styles = ["--text-scale", "--safe-top", "--safe-right", "--safe-bottom", "--safe-left"]
    const old = styles.map(key => [root.style.getPropertyValue(key), root.style.getPropertyPriority(key)] as const)
    const live = doc.createElement("div")
    live.setAttribute("role", "status")
    live.setAttribute("aria-atomic", "true")
    live.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)"
    let options: Settings = initial, closed = false
    function preferences() {
      const locale = options.locale ?? (doc.documentElement.lang || "en")
      return {
        locale, dir: direction(locale), textScale: options.textScale ?? 1, captions: options.captions ?? true,
        reducedMotion: options.reducedMotion ?? motion?.matches ?? false,
        highContrast: options.highContrast ?? contrast?.matches ?? false, haptics: options.haptics ?? false
      }
    }
    let current = preferences()
    function apply() {
      const s = preferences()
      if (!(s.textScale > 0 && Number.isFinite(s.textScale))) throw new RangeError("Invalid text scale")
      current = Object.freeze(s)
      root.lang = s.locale
      root.dir = s.dir
      root.dataset["reducedMotion"] = String(s.reducedMotion)
      root.dataset["highContrast"] = String(s.highContrast)
      root.dataset["captions"] = String(s.captions)
      root.style.setProperty("--text-scale", String(s.textScale))
      for (const edge of ["top", "right", "bottom", "left"]) {
        root.style.setProperty("--safe-" + edge, "env(safe-area-inset-" + edge + ", 0px)")
      }
    }
    apply()
    root.append(live)
    motion?.addEventListener("change", apply)
    contrast?.addEventListener("change", apply)
    return {
      read: () => current,
      update(next: Settings) {
        if (closed) return
        const previous = options
        options = { ...options, ...next }
        try { apply() } catch (error) { options = previous; throw error }
      },
      announce(message: string) {
        if (!closed && live.textContent !== message) live.textContent = message
      },
      close() {
        closed = true
        live.remove()
        motion?.removeEventListener("change", apply)
        contrast?.removeEventListener("change", apply)
        attrs.forEach((key, i) => prior[i] == null ? root.removeAttribute(key) : root.setAttribute(key, prior[i]!))
        styles.forEach((key, i) => root.style.setProperty(key, ...old[i]!))
      }
    }
  }), state => Effect.sync(state.close)).pipe(Effect.map(({ read, update, announce }) => ({ read, update, announce })))
}
