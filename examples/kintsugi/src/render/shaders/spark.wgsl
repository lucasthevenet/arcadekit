// The particles. `sparks.ts` numbers the kinds the same way.
struct Spark {
  at: vec4f,   // xyz, age in seconds
  go: vec4f,   // velocity, life in seconds
  look: vec4f, // kind, size, seed, tone
  pull: vec4f, // where dust streams to, or the axis a shard tumbles around; then its speed
}
const CAPACITY = 65536u;
const SPARK = 0u; const MOLTEN = 1u; const SHARD = 2u; const DROPLET = 3u; const EMBER = 4u; const INK = 5u;
const DUST = 6u; const MIST = 7u; const RING = 8u; const FLARE = 9u; const HALO = 10u;
