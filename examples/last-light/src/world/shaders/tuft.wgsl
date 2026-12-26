// A tuft of grass.
// `look` holds how green the tuft is, the luck of its bunch, and where it stands in the bunch as a share of its radius.
// `thick` also holds which way a body has pressed the tuft, and how flat, in its upper half.
struct Tuft { root: vec3f, tall: f32, turn: f32, thick: u32, look: u32, slope: u32 }
