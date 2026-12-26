// Grass around the camera, by the constants TALL, BUNCH, PULL and GAPS of the theme, up to WIDTH metres beside the road.
// A tuft follows from its number alone, so it stands in the same place in every picture without being stored. Each has a
// rank, and fewer ranks grow the farther away they stand. Follows tuft.wgsl.
const FULL = 11.; // metres to which every tuft grows
const REACH = 130.;

fn mixed(n: u32) -> u32 {
  var x = n; x = (x ^ (x >> 16u)) * 0x45d9f3bu; x = (x ^ (x >> 16u)) * 0x45d9f3bu;
  return x ^ (x >> 16u);
}
fn share(n: u32) -> f32 { return f32(n >> 8u) / 16777216.; }
fn keep(away: f32) -> f32 { return pow(min(1., FULL / max(away, .1)), 1.5); }
fn row(r: i32, side: i32, column: f32) -> vec4f {
  let k = i32(column); let at = u32((r * 2 + side) * i32(COLUMNS) + k);
  return mix(tables.meadow.read.place(at), tables.meadow.read.place(at + 1u), column - f32(k));
}

// From the nearest point of a line to a place on the land. z: how far that point is above the place.
fn nearest(root: vec3f, start: vec3f, end: vec3f) -> vec3f {
  let line = end - start; let q = root - start;
  let on = start + line * clamp(dot(q.xz, line.xz) / max(dot(line.xz, line.xz), 1e-4), 0., 1.);
  return vec3f(root.xz - on.xz, on.y - root.y);
}
// Grass stays down where a body lies or has rolled along. It points the way he went, and out from under him.
fn pressed(root: vec3f) -> vec2f {
  var way = vec2f(0.); var flat = 0.;
  for (var rider = 0; rider < 2; rider++) {
    for (var i = 0; i < 48; i++) {
      let place = u32(rider * 48 + i); let feet = tables.lain.read.feet(place); if (feet.w == 0.) { break; }
      let hips = tables.lain.read.hips(place);
      if (distance(root.xz, hips.xz) > 2.) { continue; }
      let head = tables.lain.read.head(place);
      let upper = nearest(root, head.xyz, hips.xyz); let lower = nearest(root, hips.xyz, feet.xyz);
      let off = select(lower, upper, length(upper.xy) < length(lower.xy)); let far = length(off.xy);
      let press = (1. - smoothstep(.3, .85, far)) * (1. - smoothstep(.45, 1.05, off.z));
      way += press * (vec2f(head.w, hips.w) + off.xy / max(far, .3)); flat = max(flat, press);
    }
  }
  return way / max(length(way), 1e-3) * flat;
}


// Fills in the tuft with this number among those of `metres` of road, and says whether it grows and is of this level:
// 0 near, 1 farther away, 2 far away, 3 for the shade.
fn grows(index: u32, metres: u32, level_of: u32, tuft: ptr<function, Tuft>) -> bool {
  let each = u32(EACH); let side = i32(index & 1u); let n = index >> 1u; let rank = n % each;
  // The road slides through the numbers, so a tuft keeps its own for as long as it is there.
  let start = u32(frame.meadow.x); let slice = (n / each + metres - start % metres) % metres; let metre = start + slice;
  if (f32(metre) >= frame.meadow.y) { return false; }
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

  let r = clamp(s / STEP, 0., ROWS - 1.001); let r0 = i32(r);
  let line = mix(tables.meadow_line.read.line(u32(r0)), tables.meadow_line.read.line(u32(r0) + 1u), fract(r));
  let u = select(-1., 1., side == 1) * (HALF_ROAD + out);
  let flat = line.xy + line.zw * u;
  let level = abs(flat - frame.eye.xz);
  if (max(level.x, level.y) > REACH || order > keep(length(level))) { return false; }

  // The inverse of columnAt in grass.ts, and further down the distance between two of its columns.
  let column = min((sqrt(.0676 + .08 * out) - .26) * 25., COLUMNS - 1.001);
  let a = row(r0, side, column); let b = row(r0 + 1, side, column); let here = mix(a, b, fract(r));
  let luck = share(mixed(own));
  if (mix(luck, share(mixed(pick + 11u)), GAPS) >= here.y) { return false; }
  let root = vec3f(flat.x, here.x, flat.y);
  let away = distance(root, frame.eye);
  let room = keep(away) * (1. - smoothstep(REACH * .6, REACH, away));
  if (order >= room) { return false; }

  let grown = 1. - smoothstep(.72, 1., order / room);
  let chance = fract(luck * 57.31);
  // Most bunches are low, and a few stand far above the rest.
  let height = share(mixed(pick + 3u)); let bunch_size = mix(1., .5 + 1.15 * height * height, min(pull * 1.5, 1.));
  let tall = TALL * here.z * (.62 + .62 * chance) * bunch_size * grown * (1. - .3 * smoothstep(40., REACH, away));
  let along = (b.x - a.x) / STEP;
  let farther = row(r0, side, min(column + 1., COLUMNS - 1.001)).x;
  let across = (farther - a.x) / (.28 + .04 * column) * select(-1., 1., side == 1);
  let slope = along * vec2f(line.w, -line.z) + across * line.zw;
  let turn = share(mixed(own + 5u)) * 6.2831853; let thick = grown * (1. + 1.3 * smoothstep(9., 55., away));
  let off = (first - middle_of) * (1. - pull) / (.12 + .6 * BUNCH * (1. - pull));
  let aside_of = off.x * vec2f(line.w, -line.z) + off.y * select(-1., 1., side == 1) * line.zw;
  let look = pack4x8unorm(vec4f(here.w, share(mixed(pick + 23u)), clamp(aside_of, vec2f(-1.), vec2f(1.)) * .5 + .5));
  let press = pack2x16unorm(vec2f(thick / 2.5, 0.)) | (pack4x8snorm(vec4f(0., 0., pressed(root))) & 0xffff0000u);
  *tuft = Tuft(root, tall, turn, press, look, pack2x16snorm(clamp(-slope * .5, vec2f(-1.), vec2f(1.))));
  switch level_of {
    case 0u: { return away < 13.; }
    case 1u: { return away >= 13. && away < 40.; }
    case 2u: { return away >= 40.; }
    // The sun's map holds the ranks that stand for all the others.
    default: { return order < .24 * room && distance(root.xz, frame.player.xz + frame.player_way.xz * 9.) < 30.; }
  }
}
