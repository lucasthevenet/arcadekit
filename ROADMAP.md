# Arcadekit milestones 16–26

## Through 1.0

| # | Milestone | Scope |
| --- | --- | --- |
| 16 | [Server and transport](apps/docs/src/content/docs/guides/server.md) | Dedicated server host, WebSockets, transport abstraction and backpressure |
| 17 | [Rooms and matchmaking](apps/docs/src/content/docs/guides/rooms.md) | Authentication, lobbies, invitations, teams, spectators and reconnection |
| 18 | [Hidden information](apps/docs/src/content/docs/guides/replication.md) | Contracts for what a page may know, an implementation that says what each player sees, and delta snapshots, as a module beside the core. A page that is shown a match does not predict its own player yet. |
| 21 | [Advanced testing](apps/docs/src/content/docs/guides/advanced.md) | Property-based testing, simulated networks, virtual devices and resource leak detection |
| 22 | [Inspector and profiling](apps/docs/src/content/docs/guides/profiling.md) | Performance timelines, system timings, collision overlays, memory and network diagnostics |
| 25 | [Production validation](apps/docs/src/content/docs/guides/validation.md) | [GitHub Actions](https://github.com/lucasthevenet/arcadekit/actions/workflows/production-validation.yml) checks browser compatibility, mobile emulation, sustained performance and failure recovery. Physical device verification remains open. |
| 26 | [Documentation and release](apps/docs/README.md) | Starlight guides, generated API reference, [Ion Rush](https://ionrush.arcadekit.dev/), Cloudflare deployment and [npm releases with Changesets](.changeset/README.md). Starter templates remain open. |

## After 1.0

| # | Milestone | Scope |
| --- | --- | --- |
| 19 | Social services | Presence, chat, voice and moderation |
| 20 | Platform services | Profiles, achievements, leaderboards, cloud saves and entitlements |
| 23 | CLI and content pipeline | Project scaffolding, asset packing, schema validation, typed asset IDs and replay commands |
| 24 | Development workflow | Hot reload, asset replacement and simulation compatibility checks |
