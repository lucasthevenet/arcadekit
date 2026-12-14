export const input = "input"
export const decisions = "decisions"
export const intent = "intent"
export const motion = "motion"
export const physics = "physics"
export const contacts = "contacts"
export const gameplay = "gameplay"
export const cleanup = "cleanup"
export const commit = "commit"

export const order = Object.freeze([
  input, decisions, intent, motion, physics, contacts, gameplay, cleanup, commit
] as const)
export type Phase = typeof order[number]
