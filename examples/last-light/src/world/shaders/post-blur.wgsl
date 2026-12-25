// What a film sees while its shutter is open. Tiles find the longest streak around, then every pixel gathers along it.
@group(1) @binding(0) var picture: texture_2d<f32>; // squashed colour, a: length of the streak once gathered
@group(1) @binding(1) var flow: texture_2d<f32>; // what `drag` makes of the motion. It alone finds the motion itself here
@group(1) @binding(2) var depths: texture_depth_2d;
@group(1) @binding(3) var tiles: texture_2d<f32>;

const REACH = 6; // tiles around that a streak may come from
fn tile_side() -> f32 { return max(8., ceil(frame.size.y / 45.)); } // as in post.ts

// Speed draws the rim of the picture out further than the lens alone would.
fn rush(uv: vec2f) -> f32 {
  let off = (uv - vec2f(.5, .44)) * vec2f(1.15, 1.);
  return 1. + .7 * ramp(10., 28., frame.player.w) * ramp(.16, .56, length(off));
}
// How long a thing drags over the picture while the shutter is open, in drawn pixels, and how far away it is.
@fragment fn drag(in: Corner) -> @location(0) vec4f {
  let at = vec2i(in.at.xy); let m = textureLoad(flow, at, 0);
  let v = m.xy * frame.size.xy * m.z * frame.forward.w * rush(in.uv);
  let long = length(v); let most = tile_side() * f32(REACH - 1) * 2.;
  let kept = ramp(1., 5., long * 1080. / frame.size.y) * min(1., most / max(long, 1e-3));
  return vec4f(v * kept, metres(textureLoad(depths, at, 0)), 0.);
}

@fragment fn longest(in: Corner) -> @location(0) vec4f {
  let side = i32(tile_side()); let corner = vec2i(in.at.xy) * side;
  var most = vec2f(0.);
  for (var y = 0; y < side; y += 2) { for (var x = 0; x < side; x += 2) {
    let v = textureLoad(flow, within(corner + vec2i(x, y)), 0).xy; most = select(most, v, dot(v, v) > dot(most, most));
  } }
  return vec4f(most, 0., 0.);
}
@fragment fn around(in: Corner) -> @location(0) vec4f {
  let at = vec2i(in.at.xy); let size = vec2i(textureDimensions(tiles)); let side = tile_side();
  var most = textureLoad(tiles, at, 0).xy;
  for (var y = -REACH; y <= REACH; y++) { for (var x = -REACH; x <= REACH; x++) {
    let p = at + vec2i(x, y); if (any(p < vec2i(0)) || any(p >= size)) { continue; }
    let v = textureLoad(tiles, p, 0).xy; let long = length(v);
    if (long <= length(most)) { continue; }
    // Only a streak that points here and is long enough arrives here.
    let away = vec2f(f32(x), f32(y)) * side; let way = v / long;
    let along = abs(dot(away, way)); let across = abs(dot(away, vec2f(-way.y, way.x)));
    if (along < long * .5 + side && across < side * 1.2) { most = v; }
  } }
  return vec4f(most, 0., 0.);
}

struct Trail { way: vec2f, own: f32, z: f32, at: vec2f }
// The direction to gather in. Where a surface moves much like its surroundings its own motion serves better, because it
// changes smoothly from pixel to pixel and lets the road fan out.
fn trail(in: Corner) -> Trail {
  let spot = (in.uv + wobble()) * frame.size.xy; let own = textureLoad(flow, within(vec2i(spot)), 0).xyz;
  let loose = (hash22(in.at.xy) - .5) * .8;
  let tile = clamp(vec2i(in.uv * frame.size.xy / tile_side() + loose), vec2i(0), vec2i(textureDimensions(tiles)) - 1);
  let main = textureLoad(tiles, tile, 0).xy;
  let same = ramp(.3, .7, dot(own.xy, main) / max(dot(main, main), 1e-3));
  return Trail(mix(main, own.xy, same), length(own.xy), own.z, spot);
}
fn still_grain(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(.06711056, .00583715)))); }

// A pixel on the outline of a sharp thing in front holds some of its colour. The blur would lose it and leave stairs, so
// find out how much there was and lay it over the blurred ground.
fn outline(uv: vec2f, here: vec3f, blurred: vec3f, me: Trail) -> vec3f {
  var inward = vec2f(0.);
  for (var i = 0; i < 4; i++) {
    let step = vec2f(f32(i & 1), f32(i >> 1)) * 2. - 1.; let there = textureLoad(flow, within(vec2i(me.at + step)), 0);
    if (there.z < me.z * .96 && length(there.xy) < me.own * .3) { inward += step; }
  }
  if (all(inward == vec2f(0.))) { return blurred; }
  let step = normalize(inward) * 1.5 * frame.size.zw;
  let thing = textureSampleLevel(picture, clamped, uv + step, 0.).rgb;
  let ground = textureSampleLevel(picture, clamped, uv - step, 0.).rgb;
  let apart = thing - ground;
  return mix(blurred, thing, clamp(dot(here - ground, apart) / max(dot(apart, apart), 1e-4), 0., 1.));
}

// A short streak needs only a few reads.
fn reads(long: f32) -> f32 { return clamp(ceil(long * .7), 4., 11.); }
@fragment fn gather(in: Corner) -> @location(0) vec4f {
  let here = textureLoad(picture, vec2i(in.at.xy), 0).rgb; let me = trail(in); let long = length(me.way);
  if (long < 1.) { return vec4f(here, 0.); }
  let start = still_grain(in.at.xy); let taps = reads(long);
  // Two sums: what sweeps past in front of this point, and the point's own surface with what lies behind it.
  var front = vec4f(0.); var body = vec4f(here, 1.);
  for (var i = 0.; i < taps; i += 1.) {
    let t = (i + start) / taps - .5; let off = me.way * t; let far = abs(t) * long * 2.;
    let there = textureLoad(flow, within(vec2i(me.at + off)), 0); let z = there.z; let theirs = length(there.xy);
    let c = textureSampleLevel(picture, clamped, in.uv + off * frame.size.zw, 0.).rgb;
    let nearer = ramp(.02, .08, (me.z - z) / me.z); let beyond = ramp(.02, .08, (z - me.z) / z);
    front += vec4f(c, 1.) * nearer * (1. - ramp(.9, 1.1, far / max(theirs, .5)));
    // A sharp thing at the same distance, such as a wheel on the road, must not smear into it.
    let joins = max(beyond, ramp(.1, .4, theirs / max(me.own, .5)));
    body += vec4f(c, 1.) * (1. - nearer) * joins * (1. - ramp(.9, 1.1, far / max(me.own, .5)));
  }
  let covered = clamp(front.a / taps, 0., 1.);
  let result = mix(body.rgb / body.a, front.rgb / max(front.a, 1e-3), covered);
  return vec4f(outline(in.uv, here, result, me), max(me.own, long * covered));
}
// The gaps between the reads leave grain. Close them along the same streak.
@fragment fn mend(in: Corner) -> @location(0) vec4f {
  let here = textureLoad(picture, vec2i(in.at.xy), 0);
  if (here.a < 2.) { return here; }
  let me = trail(in); let gap = me.way / reads(length(me.way));
  var sum = vec4f(here.rgb, 1.);
  for (var i = -3; i <= 3; i++) {
    if (i == 0) { continue; }
    let c = textureSampleLevel(picture, clamped, in.uv + gap * f32(i) / 3.5 * .9 * frame.size.zw, 0.);
    sum += vec4f(c.rgb, 1.) * ramp(.25, .6, c.a / here.a);
  }
  return vec4f(sum.rgb / sum.a, here.a);
}
