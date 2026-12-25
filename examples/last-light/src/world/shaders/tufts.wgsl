// Sows grass around the camera, by the constants TALL, BUNCH, PULL and GAPS of the theme, up to WIDTH metres beside the
// road. A tuft follows from its number alone, so it stands in the same place in every picture without being stored. Each
// has a rank, and fewer ranks grow the farther away they stand.
struct View {
  eye: vec4f,     // w: first metre of road
  right: vec4f,   // w: half the width of the picture one metre away
  up: vec4f,      // w: half its height
  forward: vec4f, // w: tufts in a metre of road on each side
  player: vec4f,  // w: metres of road
  table: vec4f    // rows, columns, metres between rows, half the width of the asphalt
}
// `look` holds how green the tuft is, the luck of its bunch, and where it stands in the bunch as a share of its radius.
struct Tuft { root: vec3f, tall: f32, turn: f32, thick: f32, look: u32, slope: u32 }
struct Order { indices: u32, copies: atomic<u32>, first: u32, base: u32, instance: u32, most: u32, spare: vec2u }

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> spine: array<vec4f>; // x, z, and the direction to the right
@group(0) @binding(2) var<storage, read> land: array<vec4f>;  // height, density, length, green
@group(0) @binding(3) var<storage, read_write> orders: array<Order, 4>;
@group(0) @binding(4) var<storage, read_write> near: array<Tuft>;
@group(0) @binding(5) var<storage, read_write> middle: array<Tuft>;
@group(0) @binding(6) var<storage, read_write> distant: array<Tuft>;
@group(0) @binding(7) var<storage, read_write> shade: array<Tuft>;

const FULL = 11.; // metres to which every tuft grows
const REACH = 130.;

fn mixed(n: u32) -> u32 {
  var x = n; x = (x ^ (x >> 16u)) * 0x45d9f3bu; x = (x ^ (x >> 16u)) * 0x45d9f3bu;
  return x ^ (x >> 16u);
}
fn share(n: u32) -> f32 { return f32(n >> 8u) / 16777216.; }
fn keep(away: f32) -> f32 { return pow(min(1., FULL / max(away, .1)), 1.5); }
fn row(r: i32, side: i32, column: f32) -> vec4f {
  let k = i32(column); let at = (r * 2 + side) * i32(view.table.y) + k;
  return mix(land[at], land[at + 1], column - f32(k));
}

@compute @workgroup_size(64) fn sow(@builtin(global_invocation_id) id: vec3u) {
  let each = u32(view.forward.w); let side = i32(id.x & 1u); let n = id.x >> 1u;
  let slice = n / each; let rank = n % each;
  if (f32(slice) >= view.player.w) { return; }
  let metre = slice + u32(view.eye.w);
  let seed = mixed(metre * 2u + u32(side) + 77u); let own = mixed(seed + rank * 2654435u);

  // Spread evenly over the area where a tuft can ever be near enough to grow: dense at the road, thin farther out.
  let whole = FULL + 2. * FULL * (1. - sqrt(FULL / WIDTH));
  let spot = fract(vec2f(f32(rank)) * vec2f(.7548776662, .5698402910) + vec2f(share(seed), share(mixed(seed))) + .5);
  let far = spot.x * whole;
  let first = vec2f(f32(metre) + spot.y, select(FULL / pow(1. - (far - FULL) / (2. * FULL), 2.), far, far < FULL));
  // Dry grass grows in bunches, with bare earth between them, and more so up the hill than beside the road.
  let cell = floor(first / BUNCH); let pick = mixed(u32(cell.x) * 7919u + u32(cell.y) * 104729u + u32(side) * 31u);
  let middle_of = (cell + .2 + .6 * vec2f(share(pick), share(mixed(pick)))) * BUNCH;
  let pull = select(PULL.x, PULL.y, side == 1) * smoothstep(.2, 2.6, first.y);
  let bunch = mix(first, middle_of, pull); let s = bunch.x; let out = bunch.y;
  let order = share(own) * keep(out);

  let r = clamp(s / view.table.z, 0., view.table.x - 1.001); let r0 = i32(r);
  let line = mix(spine[r0], spine[r0 + 1], fract(r));
  let u = select(-1., 1., side == 1) * (view.table.w + out);
  let flat = line.xy + line.zw * u;
  let level = abs(flat - view.eye.xz);
  if (max(level.x, level.y) > REACH || order > keep(length(level))) { return; }

  // The inverse of columnAt in grass.ts, and further down the distance between two of its columns.
  let column = min((sqrt(.0676 + .08 * out) - .26) * 25., view.table.y - 1.001);
  let a = row(r0, side, column); let b = row(r0 + 1, side, column); let here = mix(a, b, fract(r));
  let luck = share(mixed(own));
  if (mix(luck, share(mixed(pick + 11u)), GAPS) >= here.y) { return; }
  let root = vec3f(flat.x, here.x, flat.y);
  let away = distance(root, view.eye.xyz);
  let room = keep(away) * (1. - smoothstep(REACH * .6, REACH, away));
  if (order >= room) { return; }

  let grown = 1. - smoothstep(.72, 1., order / room);
  let chance = fract(luck * 57.31);
  // Most bunches are low, and a few stand far above the rest.
  let height = share(mixed(pick + 3u)); let bunch_size = mix(1., .5 + 1.15 * height * height, min(pull * 1.5, 1.));
  let tall = TALL * here.z * (.62 + .62 * chance) * bunch_size * grown * (1. - .3 * smoothstep(40., REACH, away));
  let along = (b.x - a.x) / view.table.z;
  let farther = row(r0, side, min(column + 1., view.table.y - 1.001)).x;
  let across = (farther - a.x) / (.28 + .04 * column) * select(-1., 1., side == 1);
  let slope = along * vec2f(line.w, -line.z) + across * line.zw;
  let turn = share(mixed(own + 5u)) * 6.2831853; let thick = grown * (1. + 1.3 * smoothstep(9., 55., away));
  let off = (first - middle_of) * (1. - pull) / (.12 + .6 * BUNCH * (1. - pull));
  let aside_of = off.x * vec2f(line.w, -line.z) + off.y * select(-1., 1., side == 1) * line.zw;
  let look = pack4x8unorm(vec4f(here.w, share(mixed(pick + 23u)), clamp(aside_of, vec2f(-1.), vec2f(1.)) * .5 + .5));
  let tuft = Tuft(root, tall, turn, thick, look, pack2x16snorm(clamp(-slope * .5, vec2f(-1.), vec2f(1.))));

  // The sun's map holds the ranks that stand for all the others.
  if (order < .24 * room && distance(root.xz, view.player.xz + view.forward.xz * 9.) < 30.) {
    let i = atomicAdd(&orders[3].copies, 1u); if (i < orders[3].most) { shade[i] = tuft; }
  }
  let q = root - view.eye.xyz; let depth = dot(q, view.forward.xyz);
  let aside = vec2f(dot(q, view.right.xyz), dot(q, view.up.xyz));
  if (depth < -1. || any(abs(aside) > depth * vec2f(view.right.w, view.up.w) + 1.6)) { return; }
  if (away < 13.) {
    let i = atomicAdd(&orders[0].copies, 1u); if (i < orders[0].most) { near[i] = tuft; }
  } else if (away < 40.) {
    let i = atomicAdd(&orders[1].copies, 1u); if (i < orders[1].most) { middle[i] = tuft; }
  } else {
    let i = atomicAdd(&orders[2].copies, 1u); if (i < orders[2].most) { distant[i] = tuft; }
  }
}
