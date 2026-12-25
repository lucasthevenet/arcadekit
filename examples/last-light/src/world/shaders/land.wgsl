// The land beside the road and as far as one can see. Follows soil.wgsl and the soil of the theme.

@fragment fn fs(in: Point) -> Pixel {
  let ray = frame.eye.xyz - in.p; let far = length(ray); let eye = ray / far; let n = normalize(in.n);
  let spot = Spot(in.p, n, dpdx(in.p), dpdy(in.p), in.road.x, in.road.y, in.traits.y, in.traits.z);
  let ground = soil(spot);
  var s = surface(ground.albedo, stalks(ground.normal, ground.grass), ground.rough);
  s.through = ground.albedo * ground.grass * .45; s.open = ground.open * in.traits.x;
  var seen = in.traits.w;
  if (seen > 0.) { seen *= sunshine(in.p, n, in.at.xy); }
  distant(spot, eye, far, ground.grass, &s, &seen);
  if (abs(in.road.y) < 14.) { s.open *= contact(in.p, n); }
  return pixel(light(s, seen, eye), in.p, in.now, in.was, rushing(in.p));
}
