import { Bind, Controls } from "../../api/index.ts"

/** Shortcuts that work everywhere. Being global, no modal can swallow them. */
export class System extends Controls.Service<System>()("System", {
  pause: Controls.trigger({ global: true }),
  screenshot: Controls.trigger({ global: true })
}) {}

const pad = { pause: Bind.pad("Start"), screenshot: null }

export const SystemBindings = System.layer([
  { pause: Bind.any(Bind.key("Escape"), pad.pause), screenshot: Bind.key("F12") },
  pad,
  pad,
  pad
])
