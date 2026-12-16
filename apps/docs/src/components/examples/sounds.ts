// Short, pitched cues for the guide controls and playback events. Times are in seconds.
interface Note {
  hz: number
  to?: number
  duration: number
  delay?: number
  gain?: number
  wave?: OscillatorType
}

const cues = {
  tick: [{ hz: 330, to: 262, duration: .045, gain: .03 }],
  step: [{ hz: 294, to: 262, duration: .09, wave: "triangle" }],
  on: [{ hz: 330, to: 392, duration: .13 }],
  off: [{ hz: 262, to: 196, duration: .13 }],
  play: [{ hz: 262, duration: .12 }, { hz: 392, duration: .17, delay: .05 }],
  pause: [{ hz: 330, duration: .08 }, { hz: 262, duration: .1, delay: .04 }],
  reset: [{ hz: 220, duration: .13 }, { hz: 147, duration: .17, delay: .07 }],
  jump: [{ hz: 220, to: 587, duration: .17, wave: "triangle" }],
  pickup: [{ hz: 523, duration: .2 }, { hz: 1046, duration: .1, gain: .018 }],
  finish: [{ hz: 330, duration: .24, wave: "triangle" }],
  success: [
    { hz: 262, duration: .26, wave: "triangle" },
    { hz: 330, duration: .24, delay: .035, wave: "triangle" },
    { hz: 392, duration: .28, delay: .07 }
  ],
  error: [
    { hz: 165, to: 110, duration: .22, wave: "triangle" },
    { hz: 165, to: 110, duration: .15, wave: "sawtooth", gain: .018 }
  ]
} satisfies Record<string, Note[]>

let audio: AudioContext | undefined
let enabled = true

export function setSoundEnabled(on: boolean) {
  enabled = on
  if (!on && audio) {
    void audio.close().catch(() => {})
    audio = undefined
  }
}

export async function sound(cue: keyof typeof cues, semitones = 0) {
  if (!enabled || document.hidden || !window.AudioContext) return
  try {
    const ctx = audio ??= new AudioContext()
    if (ctx.state !== "running") await ctx.resume()
    if (ctx !== audio || document.hidden) return
    const pitch = 2 ** (semitones / 12)
    const now = ctx.currentTime
    const notes: Note[] = cues[cue]
    for (const { hz, to, duration, delay = 0, gain = .085, wave = "sine" } of notes) {
      const start = now + delay
      const osc = ctx.createOscillator()
      const envelope = ctx.createGain()
      osc.type = wave
      osc.frequency.setValueAtTime(hz * pitch, start)
      if (to) osc.frequency.exponentialRampToValueAtTime(to * pitch, start + duration * .5)
      envelope.gain.setValueAtTime(0, start)
      envelope.gain.linearRampToValueAtTime(gain, start + .004)
      envelope.gain.exponentialRampToValueAtTime(gain * .03, start + duration * .9)
      envelope.gain.linearRampToValueAtTime(0, start + duration)
      osc.connect(envelope).connect(ctx.destination)
      osc.start(start)
      osc.stop(start + duration)
    }
  } catch {
    // A blocked or unavailable audio device must never interrupt an example.
  }
}

// Give continuous input a light tick without playing one for every pointer event.
let lastTick = -Infinity
export function movementSound(position: number) {
  const now = performance.now()
  if (now - lastTick < 75) return
  lastTick = now
  sound("tick", Math.round(position * 12))
}
