export interface Cue {
  readonly start: number
  readonly end: number
  readonly text: string
  readonly speaker?: string
}
export function track(cues: readonly Cue[]) {
  const sorted = cues.map(c => {
    if (!Number.isFinite(c.start) || !Number.isFinite(c.end) || c.start < 0 || c.end <= c.start || !c.text.trim()) {
      throw new RangeError("Invalid caption cue")
    }
    return Object.freeze({ ...c })
  }).sort((a, b) => a.start - b.start)
  return {
    at(time: number) {
      if (!Number.isFinite(time)) throw new RangeError("Invalid caption time")
      const active: Cue[] = []
      for (const cue of sorted) {
        if (cue.start > time) break
        if (cue.end > time) active.push(cue)
      }
      return active
    }
  }
}
