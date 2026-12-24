fn tetsu(kind: u32, p: vec3f) -> Sculpt {
  var s = clay(1.0);
  switch kind {
    case PELVIS: { s.d = sdEllipsoid(p, vec3f(0.13, 0.10, 0.10)); }
    case BELLY: { s.d = sdEllipsoid(p - vec3f(0, 0.06, 0), vec3f(0.10, 0.11, 0.08)); }
    case CHEST: { s.d = smin(sdEllipsoid(p - vec3f(0, 0.13, 0), vec3f(0.16, 0.16, 0.115)), sdEllipsoid(p - vec3f(0, 0.22, -0.01), vec3f(0.19, 0.06, 0.08)), 0.06); s.gold = abs(p.y - 0.02) - 0.008; s.ink = abs(p.y - 0.12) - 0.06; }
    case NECK: { s.d = sdCapsule(p, vec3f(0, -0.03, 0), vec3f(0, 0.09, 0), 0.045); }
    case HEAD: {
      let q = p - vec3f(0, 0.10, 0.0);
      s.d = smin(sdEllipsoid(q, vec3f(0.085, 0.115, 0.10)), sdEllipsoid(q - vec3f(0, -0.05, 0.05), vec3f(0.045, 0.05, 0.06)), 0.04);
      let e = vec3f(abs(q.x), q.yz) - vec3f(0.034, 0.005, 0.085);
      let eye = sdEllipsoid(e, vec3f(0.022, 0.008, 0.03));
      s.d = carve(s.d, eye, 0.004); s.glow = eye - 0.002;
      s.gold = abs(sdEllipsoid(e, vec3f(0.027, 0.013, 0.05))) - 0.002;
    }
    case CREST: { let q = vec3f(abs(p.x), p.yz); s.d = sdLimb(q, vec3f(0.05, 0.17, 0), vec3f(0.075, 0.30, -0.03), 0.026, 0.006); s.accent = s.d + 0.004; }
    case SHOULDER: { s.d = sdEllipsoid(p, vec3f(0.075, 0.07, 0.075)); s.gold = abs(p.y + 0.035) - 0.004; }
    case UPPER_ARM: { s.d = sdLimb(p, vec3f(0.0), vec3f(0, -0.27, 0), 0.05, 0.04); }
    case FOREARM: { s.d = smin(sdLimb(p, vec3f(0.0), vec3f(0, -0.25, 0), 0.042, 0.032), sdEllipsoid(p + vec3f(0, 0.09, 0), vec3f(0.048, 0.08, 0.05)), 0.03); s.ink = abs(p.y + 0.12) - 0.05; s.gold = abs(p.y + 0.215) - 0.006; }
    case FIST: { s.d = sdBox(p + vec3f(0, 0.05, 0), vec3f(0.035, 0.045, 0.045), 0.025); }
    case PALM: { s.d = smin(sdBox(p + vec3f(0, 0.045, 0), vec3f(0.016, 0.045, 0.04), 0.014), sdBox(p + vec3f(0, 0.125, 0), vec3f(0.011, 0.05, 0.034), 0.01), 0.01); }
    case THIGH: { s.d = sdLimb(p, vec3f(0, 0, 0), vec3f(0, -0.40, 0), 0.08, 0.055); s.ink = abs(p.y + 0.25) - 0.07; }
    case SHIN: { s.d = smin(sdLimb(p, vec3f(0.0), vec3f(0, -0.40, 0), 0.055, 0.036), sdEllipsoid(p - vec3f(0, -0.13, -0.02), vec3f(0.05, 0.12, 0.055)), 0.03); s.gold = abs(p.y + 0.05) - 0.006; }
    case FOOT: { s.d = smin(sdEllipsoid(p - vec3f(0, -0.03, 0), vec3f(0.04, 0.045, 0.05)), sdEllipsoid(p - vec3f(0, -0.05, 0.08), vec3f(0.042, 0.028, 0.10)), 0.04); s.d = max(s.d, -p.y - 0.075); }
    case SKIRT_FRONT: { let q = p + vec3f(0, 0.14, 0); s.d = sdBox(q - vec3f(0, 0, 0.05 * q.x * q.x * 20.0), vec3f(0.09, 0.14, 0.008), 0.008); s.accent = -1.0; s.gold = abs(abs(q.y) - 0.12) - 0.005; }
    case SKIRT_SIDE: { let q = p + vec3f(0, 0.12, 0); s.d = sdBox(q, vec3f(0.008, 0.12, 0.08), 0.008); s.accent = -1.0; s.gold = abs(abs(q.y) - 0.10) - 0.005; }
    default: {}
  }
  return s;
}
