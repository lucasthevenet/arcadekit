// A prototype of the node table of RFC 0001, to put numbers on the parts of a tick that grow with the node count.
// It is not the kernel: there are no schemas, no physics and no input. What it has is what the design says the
// kernel is made of: structure in columns, one state object per node, a liveness bitset per scene, references that
// are paths resolved through one map, mail bucketed by recipient, spawn and free at the round boundary, commits that
// share what did not change, and a restore.
//
// Run it with `node rfcs/0001-nodes-and-scenes/bench/node-table.mjs`.

const STEPPER = 0, EMITTER = 1, SHOT = 2

const makeTable = capacity => ({
  capacity, top: 0, free: [], shared: false, byRef: new Map(),
  parent: new Int32Array(capacity).fill(-1), first: new Int32Array(capacity).fill(-1),
  next: new Int32Array(capacity).fill(-1), prev: new Int32Array(capacity).fill(-1),
  scene: new Uint8Array(capacity), serial: new Uint32Array(capacity), ref: new Array(capacity),
  alive: [0, 1, 2].map(() => new Uint32Array((capacity + 31) >> 5)),
  state: new Array(capacity)
})

// A commit keeps the columns it was made with. The first structural change after it copies them once.
const own = t => {
  if (!t.shared) return
  t.shared = false
  t.parent = t.parent.slice(); t.first = t.first.slice(); t.next = t.next.slice(); t.prev = t.prev.slice()
  t.scene = t.scene.slice(); t.serial = t.serial.slice(); t.ref = t.ref.slice(); t.free = t.free.slice()
  t.alive = t.alive.map(bits => bits.slice())
}

const attach = (t, parent, scene, ref, state, states) => {
  own(t)
  const index = t.free.length ? t.free.pop() : t.top++
  t.parent[index] = parent; t.scene[index] = scene; t.serial[index] = 0; t.ref[index] = ref
  t.first[index] = -1; t.prev[index] = -1
  const head = parent < 0 ? -1 : t.first[parent]
  t.next[index] = head
  if (head >= 0) t.prev[head] = index
  if (parent >= 0) t.first[parent] = index
  t.alive[scene][index >> 5] |= 1 << (index & 31)
  t.byRef.set(ref, index)
  states[index] = state
  return index
}

const detach = (t, index, states) => {
  own(t)
  for (let child = t.first[index]; child >= 0;) { const after = t.next[child]; detach(t, child, states); child = after }
  const parent = t.parent[index], before = t.prev[index], after = t.next[index]
  if (before >= 0) t.next[before] = after
  else if (parent >= 0) t.first[parent] = after
  if (after >= 0) t.prev[after] = before
  t.alive[t.scene[index]][index >> 5] &= ~(1 << (index & 31))
  t.byRef.delete(t.ref[index])
  states[index] = undefined
  t.free.push(index)
}

const makeKernel = (capacity, handlers) => {
  const t = makeTable(capacity)
  let settled = t.state
  const draft = new Array(capacity), touched = new Int32Array(capacity)
  let touchedCount = 0, tickNow = 0, dropped = 0
  let mailTo = [], mailBody = [], spawns = [], frees = []
  const $ = {
    index: 0, tick: 0, state: undefined, ref: "",
    set(next) { if (draft[this.index] === undefined) touched[touchedCount++] = this.index; draft[this.index] = next; this.state = next },
    read: index => settled[index],
    parent() { return t.parent[this.index] },
    parentRef() { return t.ref[t.parent[this.index]] },
    send(ref, body) { mailTo.push(ref); mailBody.push(body) },
    spawn(scene, state) {
      const ref = this.ref + "/" + t.serial[this.index]++
      spawns.push(this.index, scene, ref, state)
      return ref
    },
    free() { frees.push(this.index) }
  }
  const enter = index => { $.index = index; $.state = settled[index]; $.ref = t.ref[index] }
  const each = (scene, visit) => {
    const bits = t.alive[scene]
    for (let word = 0; word < bits.length; word++) {
      for (let rest = bits[word]; rest;) {
        const bit = 31 - Math.clz32(rest & -rest); rest &= rest - 1
        visit((word << 5) | bit)
      }
    }
  }
  // The round boundary: what was set becomes visible, then frees, then spawns.
  const boundary = () => {
    if (touchedCount || frees.length || spawns.length) {
      const now = settled.slice()
      for (let k = 0; k < touchedCount; k++) { const index = touched[k]; now[index] = draft[index]; draft[index] = undefined }
      touchedCount = 0
      for (const index of frees) if (now[index] !== undefined) detach(t, index, now)
      for (let k = 0; k < spawns.length; k += 4) attach(t, spawns[k], spawns[k + 1], spawns[k + 2], spawns[k + 3], now)
      frees = []; spawns = []
      settled = now
    }
  }
  const head = new Int32Array(capacity).fill(-1)
  const deliver = () => {
    const to = mailTo, body = mailBody, count = to.length
    mailTo = []; mailBody = []
    const index = new Int32Array(count), next = new Int32Array(count)
    for (let m = count - 1; m >= 0; m--) {
      const found = t.byRef.get(to[m])
      index[m] = found === undefined ? -1 : found
      if (found === undefined) { dropped++; continue }
      next[m] = head[found]; head[found] = m
    }
    for (let m = 0; m < count; m++) {
      const recipient = index[m]
      if (recipient < 0 || head[recipient] < 0) continue
      enter(recipient)
      const on = handlers[t.scene[recipient]].on
      for (let k = head[recipient]; k !== -1; k = next[k]) on($, body[k])
      head[recipient] = -1
    }
  }
  return {
    table: t,
    root(scene, state) { const index = attach(t, -1, scene, "r", state, settled); return index },
    add(parent, scene, state) { return attach(t, parent, scene, t.ref[parent] + "/" + t.serial[parent]++, state, settled) },
    tick() {
      $.tick = tickNow
      for (let scene = 0; scene < handlers.length; scene++) {
        const step = handlers[scene].step
        if (step) each(scene, index => { enter(index); step($) })
      }
      boundary()
      for (let round = 1; mailTo.length && round < 64; round++) { deliver(); boundary() }
      tickNow++
    },
    commit() { t.shared = true; return { ...t, state: settled, tick: tickNow } },
    restore(commit) {
      Object.assign(t, commit, { shared: true, byRef: new Map() })
      settled = commit.state; tickNow = commit.tick
      for (const bits of t.alive) for (let word = 0; word < bits.length; word++) {
        for (let rest = bits[word]; rest;) {
          const bit = 31 - Math.clz32(rest & -rest); rest &= rest - 1
          t.byRef.set(t.ref[(word << 5) | bit], (word << 5) | bit)
        }
      }
    },
    live: () => t.top - t.free.length,
    dropped: () => dropped
  }
}

// Scenes. A stepper reads its parent as the round began and moves. An emitter spawns a shot every fourth tick. A shot
// ages, frees itself after twenty ticks, and one in eight tells its emitter by reference before it goes.
const scenes = mail => [
  {
    step($) {
      const above = $.parent() < 0 ? $.state : $.read($.parent())
      $.set({ x: $.state.x + $.state.v * 0.016 + above.v * 0.001, v: $.state.v, heard: $.state.heard })
      if (mail && $.parent() >= 0 && ($.index + $.tick) % mail === 0) $.send($.parentRef(), 1)
    },
    on($, body) { $.set({ x: $.state.x, v: $.state.v, heard: $.state.heard + body }) }
  },
  {
    step($) { if (($.index + $.tick) % 4 === 0) $.spawn(SHOT, { age: 0, n: $.index }) },
    on($, body) { $.set({ x: 0, v: 1, heard: $.state.heard + body }) }
  },
  {
    step($) {
      if ($.state.age < 20) return $.set({ age: $.state.age + 1, n: $.state.n })
      if ($.state.n % 8 === 0) $.send($.parentRef(), 1)
      $.free()
    },
    on() {}
  }
]

const tree = (count, mail) => {
  const kernel = makeKernel(count, scenes(mail))
  const nodes = [kernel.root(STEPPER, { x: 0, v: 1, heard: 0 })]
  for (let at = 1; at < count; at++) nodes.push(kernel.add(nodes[(at - 1) >> 3], STEPPER, { x: at, v: 1, heard: 0 }))
  return kernel
}
const churn = emitters => {
  const kernel = makeKernel(emitters * 8 + 8, scenes(0))
  const root = kernel.root(STEPPER, { x: 0, v: 1, heard: 0 })
  for (let at = 0; at < emitters; at++) kernel.add(root, EMITTER, { x: 0, v: 1, heard: 0 })
  return kernel
}

const time = (kernel, frame, frames) => {
  for (let at = 0; at < 200; at++) frame(kernel)
  const start = performance.now()
  for (let at = 0; at < frames; at++) frame(kernel)
  return (performance.now() - start) / frames
}
const best = (make, frame, frames) => {
  let ms = Infinity, live = 0
  for (let run = 0; run < 3; run++) { const kernel = make(); ms = Math.min(ms, time(kernel, frame, frames)); live = kernel.live() }
  return { ms, live }
}
const report = (label, { ms, live }) =>
  console.log(`${label.padEnd(58)} ${String(live).padStart(6)} nodes  ${ms.toFixed(4)} ms  ${(ms * 1000 / live).toFixed(3)} µs per node`)

// One tick, keeping the last twelve commits, as a session that may roll back has to.
const forward = () => {
  const kept = []
  return kernel => { kernel.tick(); kept.push(kernel.commit()); if (kept.length > 12) kept.shift() }
}
// The worst frame of an online match: go back eight ticks and run them again, then the new one.
const rollback = () => {
  const kept = []
  return kernel => {
    if (kept.length === 9) { kernel.restore(kept[0]); for (let at = 0; at < 8; at++) kernel.tick() }
    kernel.tick(); kept.push(kernel.commit()); if (kept.length > 9) kept.shift()
  }
}

for (const count of [100, 1000, 2000, 10000]) report(`step, tree of ${count}`, best(() => tree(count, 0), forward(), count > 5000 ? 300 : 2000))
for (const count of [100, 1000, 2000, 10000]) report(`step and mail by reference from 1 in 4, tree of ${count}`, best(() => tree(count, 4), forward(), count > 5000 ? 300 : 2000))
for (const emitters of [8, 100, 1000]) report(`spawn and free, ${emitters} emitters, ${emitters / 4} of each per tick`, best(() => churn(emitters), forward(), emitters > 500 ? 300 : 2000))
for (const emitters of [8, 100, 1000]) report(`the same, rolled back 8 ticks every frame`, best(() => churn(emitters), rollback(), emitters > 500 ? 200 : 1000))
