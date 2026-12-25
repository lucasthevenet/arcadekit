# Handoff for `@arcadekit/gpu`

Working notes, so that the work can go on on another machine. **Delete this folder before review.**

The goal: arcadekit gets its own WebGPU renderer, written directly on WebGPU. A game says what there is, who looks and what it looks like. No fixed limits, no memory taken up front, hard to get wrong.

## Where it stands

| Part | State |
| --- | --- |
| Public API, `packages/gpu/src/{types,Gpu,index}.ts` | Final as types. The bodies in `Gpu.ts` still throw. |
| `test/gpu.contract.ts` | Type checks against the API |
| Guide, READMEs, changeset, registration | Written. Every example type checks. They describe the finished renderer. |
| `kinds`, `wgsl`, `declare`, `shapes`, `memory`, `meshes`, `rows` in `packages/gpu/src` | First draft. Not reviewed, not tested, and does not compile yet. |
| Culling, eyes and shadows, `sum`, glow, frame, device, panel | Not started |
| `test/gpu.test.ts`, `test/browser/gpu.test.ts` | Not started |

`pnpm run build` fails until the draft compiles.

## What to do next

1. Finish the implementation after `brief.md`. It holds what must be true, the modules and the tests.
2. Copy `gpu-probe.test.ts` to `test/browser/` and run it. It was written against the public API alone, by somebody other than the implementer.
3. Run `pnpm test`, `pnpm run test:renderers` and `pnpm run docs:build`.
4. Delete this folder. Update the pull request.

## What is here

- `brief.md` is the brief for the implementation.
- `prototype/` proved the design on a software graphics card. `mini.js` has the algorithms, `bare.js` the WebGPU under it. The other files are the scenes and measurements. `mini.js` runs on `vgpu`, `mini-bare.js` on `bare.js`. They need paths of the machine they were made on, so read them rather than run them.
- `api/` is the API for later versions, with games written against it and mistakes that it refuses.

Nothing has run on a real graphics card yet. That is the first thing to try on a machine that has one.
