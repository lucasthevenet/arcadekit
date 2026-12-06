# arcadekit

A framework for building games of any genre on Effect 4, built around an entity component system.

Five packages are published from here: [`arcadekit`](packages/arcadekit), the kit, [`@arcadekit/net`](packages/net), which plays a game on several machines, [`@arcadekit/relay-cloudflare`](packages/relay-cloudflare), the relay those machines meet at, on Cloudflare, [`@arcadekit/three`](packages/three), the plugin that draws a game with Three.js, and [`@arcadekit/effect-ui`](packages/effect-ui), which plays a game in an Effect UI app.

- [Website](https://arcadekit.dev): the walkthrough, the concepts, the guides and the reference. Its pages are in [`website/src/content/docs/`](website/src/content/docs/), and `bun run dev:docs` serves it.
- [Roadmap](https://github.com/lucasthevenet/arcadekit/issues/173): what to build next, in order, what is not built yet, and what to revisit before a stable release. Each piece of it is an issue.
- [AGENTS.md](AGENTS.md): short agent root instructions (`bun`, packages); layout and the rest are enforced by Oxlint and tests.

## Snapshots

Every pull request and every push to `main` publishes the packages to [pkg.pr.new](https://pkg.pr.new/~/lucasthevenet/arcadekit). Install them at the same commit, by its short SHA or by `main`:

```sh
pnpm add arcadekit@https://pkg.pr.new/lucasthevenet/arcadekit/arcadekit@<sha> @arcadekit/three@https://pkg.pr.new/lucasthevenet/arcadekit/@arcadekit/three@<sha>
pnpm add @arcadekit/net@https://pkg.pr.new/lucasthevenet/arcadekit/@arcadekit/net@<sha>
```

## Development

```sh
bun install
bun run check      # lint and format
bun run typecheck
bun run test
bun run build
```

## License

MIT
