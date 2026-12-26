// A car: enamel over pressed steel, chrome, lamps, and panes with somebody behind them. Seams, windows and mouldings
// are shapes cut into the body by the fragment shader, so they stay sharp however near the car comes. Follows carshape.wgsl.
struct Point {
  p: vec3f,
  n: vec3f,       // on the car itself
  own: vec3f,
  front: bool,
  color: vec3f,
  traits: vec4f,  // rough, 1 on the bars of a grille, open, finish / 255
  uv: vec2f,      // on paint, x tells the side of the block
  tint: vec4f,    // paint. a: how hard the car brakes
  axes: Axes,
  road: f32       // its height
}
fn world(in: Point, n: vec3f) -> vec3f { return normalize(along(in.axes, n)); }

// ---- what polished things see
// The sky map above, and below it the asphalt with the shade that the car itself leaves there.
fn around(p: vec3f, way: vec3f, rough: f32, road: f32) -> vec3f {
  let sky = reflected(way, rough);
  let down = ramp(-.02 - rough * .3, .1 + rough * .5, -way.y);
  if (down <= 0.) { return sky; }
  let far = max(p.y - road, .02) / max(-way.y, .03); let hit = p + way * far; let up = vec3f(0., 1., 0.);
  let lit = vec3f(.105, .1, .094) * (frame.sun_light.rgb * max(frame.sun.y, 0.) / PI + ambient(up)) * contact(vec3f(hit.x, road, hit.z), up);
  return mix(sky, mix(sky, lit, exp(-far * .02)), down);
}
fn fresnel(f0: f32, nv: f32) -> f32 { return f0 + (1. - f0) * pow(1. - nv, 5.); }

struct Skin {
  albedo: vec3f,
  n: vec3f,      // on the car itself
  rough: f32,
  coat: f32,     // how much clear lacquer lies on top
  chrome: f32,
  open: f32
}
fn bright(s: ptr<function, Skin>, share: f32) {
  (*s).chrome = mix((*s).chrome, 1., share); (*s).coat *= 1. - share; (*s).albedo = mix((*s).albedo, vec3f(.62, .615, .6), share);
}
fn coachwork(own: vec3f, n: vec3f, side: u32, tint: vec3f, px: f32) -> Skin {
  var s = Skin(tint, n, .42, 1., 0., 1.); let tone = sheet(0u);
  if (side == UNDER) { s.albedo = vec3f(.006); s.coat = 0.; s.rough = 1.; s.open = .15; return s; }
  let q = on_side(side, own); let fine = clamp(1.5 - px * 60., 0., 1.);
  for (var i = 0u; i < u32(tone.w); i++) {
    let e = edges_of(i); if (u32(e[1].w) != side) { continue; }
    let r = reach(e, q); let d = r.z; let trim = e[3].w; let way = off_side(side, r.xy);
    let within = clamp(.5 - d / px, 0., 1.);
    switch u32(e[2].w) {
      case WINDOW, HATCH: {
        let gum = .004; let band = clamp(.5 - (d - gum - trim) / px, 0., 1.);
        if (band > 0.) {
          let across = clamp((d - gum) / trim, 0., 1.) * 2. - 1.;
          s.n = normalize(mix(s.n, n + way * across * .9, band));
          if (u32(e[2].w) == WINDOW) { bright(&s, band); } else { s.albedo = mix(s.albedo, vec3f(.016), band); s.coat *= 1. - band; s.rough = .7; }
          let seal = clamp(.5 - (d - gum) / px, 0., 1.); s.albedo = mix(s.albedo, vec3f(.012), seal); s.chrome *= 1. - seal;
        }
      }
      case SEAM: {
        let a = abs(d); let line = clamp(.5 - (a - trim) / px, 0., 1.) * min(1., 2. * trim / px);
        let bevel = clamp(1. - (a - trim) / .007, 0., 1.) * fine;
        s.n = normalize(s.n - way * sign(d) * bevel * .55);
        s.albedo *= 1. - .95 * line; s.coat *= 1. - line; s.chrome *= 1. - line; s.open *= 1. - .7 * line;
      }
      case STRIP: {
        s.n = normalize(mix(s.n, n + way * clamp(1. + d / .014, 0., 1.) * .9, within)); bright(&s, within);
        s.open *= 1. - .45 * clamp(1. - d / .009, 0., 1.) * (1. - within) * fine;
      }
      case RECESS: {
        let band = clamp(.5 - (d - trim) / px, 0., 1.);
        if (trim > 0.) { s.n = normalize(mix(s.n, n + way * clamp(d / trim * 2. - 1., -1., 1.) * .8, band)); bright(&s, band); }
        s.albedo = mix(s.albedo, vec3f(.006), within); s.coat *= 1. - within; s.chrome *= 1. - within; s.open *= 1. - .75 * within;
      }
      case TONE: { s.albedo = mix(s.albedo, tone.rgb, within); }
      case WOOD: {
        // Printed veneer in a pale frame, as the seventies liked it.
        let plank = floor(q.y / .1); let grain = fbm2(vec2f(q.x * 1.6 + plank * 7.3, q.y * 34.), 4);
        let veneer = tone.rgb * (.45 + 1.1 * grain) * (.85 + .3 * hash21(vec2f(plank, 3.)));
        let frame_share = clamp(.5 - (abs(d) - trim) / px, 0., 1.);
        s.albedo = mix(s.albedo, veneer, within); s.rough = mix(s.rough, .55, within); s.coat = mix(s.coat, .55, within);
        s.albedo = mix(s.albedo, vec3f(.3, .18, .08), frame_share);
        s.n = normalize(s.n + way * clamp(d / trim, -1., 1.) * frame_share * .5);
      }
      default: {}
    }
  }
  return s;
}

// Six figures that no authority has given out, in strokes like those of an old punch.
fn plate(uv: vec2f, seed: f32) -> vec3f {
  let cells = array<i32, 10>(0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f);
  let q = vec2f((uv.x - .06) / .88 * 6., (uv.y - .2) / .5); let i = floor(q.x);
  let base = mix(vec3f(.62, .55, .4), vec3f(.7, .42, .2), ramp(.16, 0., uv.y));
  if (q.x < 0. || q.x > 6. || q.y < -.1 || q.y > 1.1) { return base; }
  let bits = cells[u32(hash21(vec2f(i, seed * 91.)) * 9.99)];
  let p = vec2f((fract(q.x) - .5) * .85, q.y - .5);
  var d = 9.;
  let ends = array<vec4f, 7>(
    vec4f(-.2, .45, .2, .45), vec4f(.24, .42, .24, .04), vec4f(.24, -.04, .24, -.42), vec4f(-.2, -.45, .2, -.45),
    vec4f(-.24, -.04, -.24, -.42), vec4f(-.24, .42, -.24, .04), vec4f(-.2, 0., .2, 0.)
  );
  for (var k = 0; k < 7; k++) {
    if (((bits >> u32(k)) & 1) == 0) { continue; }
    let e = ends[k]; let along = e.zw - e.xy; let t = clamp(dot(p - e.xy, along) / dot(along, along), 0., 1.);
    d = min(d, distance(p, e.xy + along * t));
  }
  return mix(vec3f(.02, .035, .07), base, ramp(.06, .09, d));
}

fn flank_of(p: vec3f, flank: bool, lid: bool) -> vec2f { return select(select(p.xy, p.zy, flank), p.xz, lid); }
fn car(in: Point) -> vec3f {
  let eye = normalize(frame.eye - in.p); let own_x = dpdx(in.own); let own_y = dpdy(in.own); let front = in.front;
  let stretch = abs(own_x) + abs(own_y);
  let px = max(length(stretch), 1e-4); let base_n = normalize(in.n);
  var s = Skin(in.color, base_n, in.traits.x, 0., 0., in.traits.z);
  var glow = vec3f(0.);
  switch u32(in.traits.w * 255. + .5) {
    case PAINT: {
      s = coachwork(in.own, base_n, side_of(in.uv), in.tint.rgb, px);
      if (front) {
        // Old steel is never quite flat, and the road leaves its dust on the lower half.
        let wave = vec3f(noise3(in.own * vec3f(3.1, 4.3, 2.3)), noise3(in.own.zxy * vec3f(2.9, 3.7, 4.1) + 9.), noise3(in.own.yzx * 3.3 + 21.)) - .5;
        s.n = normalize(s.n + wave * .022);
        let dust = ramp(.72, .2, in.own.y) * (.25 + .6 * noise2(in.own.zy * vec2f(5., 9.) + in.own.x)) + .07 * max(s.n.y, 0.);
        s.albedo = mix(s.albedo, vec3f(.27, .2, .13), dust * .6 * (1. - .5 * s.chrome)); s.coat *= 1. - .75 * dust; s.chrome *= 1. - .5 * dust;
      } else { s = Skin(vec3f(.035, .026, .02), base_n, .9, 0., 0., .3); }
    }
    case CHROME: {
      // From afar the bars of a grille are thinner than a pixel and would flicker, so they sink into the dark between them.
      s.chrome = 1. - .84 * in.traits.y * ramp(.006, .016, px); s.albedo *= s.chrome * s.chrome; s.open *= s.chrome;
    }
    case HEADLAMP: {
      let middle = 1. - in.uv.y; let flute = .5 + .5 * cos(in.own.x * 520.) * clamp(1.4 - px * 260., 0., 1.);
      let to_eye = max(dot(world(in, vec3f(0., 0., -1.)), eye), 0.);
      s.albedo = vec3f(.3, .29, .27); s.coat = 1.; s.rough = .2;
      glow = in.color * (.45 + 6.5 * exp(-middle * middle * 9.)) * (.75 + .5 * flute) * (.12 + .88 * to_eye * to_eye);
    }
    case TAILLAMP: {
      let rib = .5 + .5 * cos(in.own.y * 330.) * clamp(1.4 - px * 160., 0., 1.);
      s.coat = 1.; s.albedo *= .6 + .6 * rib; glow = vec3f(1., .012, .004) * (.3 + 1.9 * in.tint.a) * (.6 + .5 * rib);
    }
    case SIGNAL: { s.coat = 1.; s.albedo *= .75 + .4 * cos(in.own.y * 420.) * clamp(1.4 - px * 200., 0., 1.); }
    case PLATE: { s.albedo = plate(in.uv, luma(in.tint.rgb)); }
    case STRAW: {
      let w = abs(base_n); let flank = w.x > max(w.y, w.z); let lid = w.y > max(w.x, w.z);
      let size = vec2f(.8, 1.7);
      let q = flank_of(in.own, flank, lid) * size; let l = look(THATCH, q, flank_of(own_x, flank, lid) * size, flank_of(own_y, flank, lid) * size);
      let stalk = l.color; let relief = l.relief;
      let slope = (relief.rg * 2. - 1.) * 1.6;
      s.n = normalize(base_n - select(select(vec3f(slope, 0.), vec3f(0., slope.yx), flank), vec3f(slope.x, 0., slope.y), lid));
      s.albedo *= stalk.rgb * 4.2; s.open *= .25 + .9 * relief.a;
    }
    default: {}
  }
  var n = world(in, s.n); if (!front) { n = -n; }
  let flat_n = world(in, base_n) * select(-1., 1., front);
  let seen = sunshine(in.p, flat_n, at_pixel);
  let sun = frame.sun; let nl = max(dot(n, sun), 0.); let nv = clamp(dot(n, eye), .001, 1.);
  let back = reflect(-eye, n);
  // Light from below has bounced off the road, and right under the car there is little of it.
  let low = s.open * mix(1., .35 + .65 * ramp(0., .75, in.p.y - in.road), clamp(.5 - n.y, 0., 1.));
  let inner = s.albedo * (1. - s.chrome);
  let sheen = .045 * (1. - .75 * s.rough); // cloth and old rubber hardly shine
  var direct = inner / PI * nl + gloss(n, eye, sun, s.rough, sheen) * (1. - s.chrome) * (1. - s.coat);
  var soft = inner * ambient(n) * low + reflected(back, s.rough) * mirror(s.rough, sheen, nv) * low * (1. - .6 * s.rough) * (1. - s.coat) * (1. - s.chrome);
  let film = max(s.coat * fresnel(.045, nv), s.chrome * fresnel(.68, nv));
  if (film > .001) {
    // The lacquer, or bare chrome, is a mirror of its own above the colour.
    let hard = select(.07, s.rough, s.chrome > .5); let shape = select(vec3f(1.), vec3f(.98, .99, 1.), s.chrome > .5);
    soft = mix(soft, around(in.p, back, hard * .5, in.road) * shape * mix(low, 1., .5), film);
    direct = mix(direct, vec3f(0.), film) + min(gloss(n, eye, sun, max(hard, .1), select(.045, .7, s.chrome > .5)), 90.) * max(s.coat, s.chrome);
  }
  return pixel(Lit(frame.sun_light.rgb * seen * direct + soft + glow, soft + glow), in.p, THING);
}

// ---- panes
// They mirror the sky and hold back a little light. The dust the wipers leave glows when the sun stands behind it.
fn pane(in: Point) -> vec4f {
  let side = side_of(in.uv); let d = in_window(side, in.own);
  if (d > .006) { return vec4f(0.); }
  let eye = normalize(frame.eye - in.p); let n = world(in, normalize(in.n)); let sun = frame.sun;
  let nv = clamp(dot(n, eye), .001, 1.); let film = min(1., 1.9 * fresnel(.055, nv));
  let q = on_side(side, in.own); var dust = .2 + .8 * noise2(q * vec2f(7., 5.) + 3.);
  if (side == 1u) {
    // The screen leans back, so a circle on it looks flat from ahead.
    let w = sheet(3u); let up = (q.y - w.z) * 1.45; let r = w.w;
    let far = min(length(vec2f(q.x - w.x, up)), length(vec2f(q.x - w.y, up)));
    dust *= .3 + .7 * ramp(r, r + .025, far);
  }
  let edge = ramp(.09, 0., -d); dust = dust * (.5 + .7 * edge);
  let seen = sunshine(in.p, n, at_pixel);
  let veil = dust * .04; let forward = pow(max(dot(-eye, sun), 0.), 4.);
  let light = around(in.p, reflect(-eye, n), .02, in.road) * film
    + frame.sun_light.rgb * seen * (veil * vec3f(.9, .8, .65) / PI * (max(dot(n, sun), 0.) + 2.5 * forward) + min(gloss(n, eye, sun, .09, .045), 90.))
    + veil * ambient(n) * .7;
  let keep = clamp(film + veil + .3, 0., 1.);
  return vec4f(haze(light / keep, in.p), keep);
}
