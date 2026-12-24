# Examples

Complete games built with Arcadekit. Each folder is a package of its own in the pnpm workspace, with its own dependencies, build and tests, so you can copy one out of the repository and start from it.

| Game | What it shows |
| --- | --- |
| [Afterglow](afterglow/) | An anti-gravity racer in Three.js: a deterministic ECS race, procedural scenery and sound, a post-processing graph, rewind and saved records |

## Run one

Build the libraries once from the [workspace root](../README.md), then start a game.

```sh
pnpm install
pnpm run build
pnpm --filter @arcadekit-examples/afterglow dev
```

Every example has the same scripts: `dev`, `build`, `preview`, `typecheck` and `test`. `pnpm test` at the root runs the type check and the tests of all of them.

## Add one

1. Create `examples/<id>` with a `package.json` named `@arcadekit-examples/<id>`. Depend on the libraries with `workspace:*` and keep the five scripts above.
2. Let `build` write a page with relative URLs to `dist/`. The documentation site serves it from `/play/<id>/`.
3. List the game in [`apps/docs/src/games.ts`](../apps/docs/src/games.ts) and add a 1200 by 600 cover at `apps/docs/public/covers/<id>.jpg`.

The small scenes that the library's own tests run live in [`test/fixtures`](../test/fixtures/).
