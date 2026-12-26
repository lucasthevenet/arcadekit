// How plants move. Follows sight.wgsl.
// How far something goes down that may only be so high.
fn sinks(high: f32, room: f32) -> f32 { return high - room * (1. - exp(-high / room)); }
// Brush and ferns are pressed down where they would hide a fallen rider, and spread as they give way.
fn bowed(p: vec3f, root: vec3f) -> vec3f {
  let here = sight(p.xz); let way = p.xz - root.xz; let out = length(way);
  let land = root.y + climbs(p.xz - frame.down.xz) - climbs(root.xz - frame.down.xz); let high = max(p.y - land, 0.);
  // The heart of a plant holds against it, and what is not in the way itself goes down half as far as the rest.
  let gone = max(sinks(high, max(here.high - land, max(.2 - .35 * out, .05))) * here.minds,
    sinks(high, .4) * sight(root.xz).minds * ramp(1.5, 1., out));
  let aside = way * .35 + here.aside * .25;
  return p + vec3f(aside.x, -1., aside.y) * gone;
}
// Bend with the wind.
fn sway(stiff: vec3f, root: vec3f, traits: vec4f) -> vec3f {
  let amount = traits.y; if (amount == 0.) { return stiff; }
  var p = stiff; if (frame.down.w > 0. && traits.w * 255. > 7.5) { p = bowed(stiff, root); }
  let seconds = frame.clock; let phase = dot(root.xz, vec2f(.21, .17)); let high = p.y - root.y;
  let gust = .55 + .45 * sin(seconds * .9 - dot(p.xz, frame.wind.xy) * .12 + phase);
  let shake = sin(seconds * 5.3 + phase * 7. + p.x * 2.1) + .6 * sin(seconds * 8.1 + p.z * 3.3);
  let push = frame.wind.xy * (gust * (.35 + frame.wind.w * .4) + shake * .05) * amount * min(high, 6.) * .16;
  return p + vec3f(push.x, -dot(push, push) * .3, push.y);
}
