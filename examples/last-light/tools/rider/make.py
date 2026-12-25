"""Make the riders' data from the CC0 body. README.md in this folder tells how.

    make.py fit   <cc0 folder> <work folder>
    make.py drape <work folder> <pose>
    make.py look  <work folder> <pose> <out file>   one pose as plain meshes, to check it
    make.py pack  <work folder> <out file>
"""
import json
import os
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import base  # noqa: E402
import body  # noqa: E402
import cut  # noqa: E402
import drape  # noqa: E402
import gear  # noqa: E402
import pack  # noqa: E402
from mesh import Surface, border_edges, normals, smoothstep, tidy  # noqa: E402
from turns import carry, turned, uncarry, unit  # noqa: E402

# The numbers that rider.wgsl knows the materials by.
STUFF = {name: i for i, name in enumerate((
    "shirt", "jeans", "skin", "glove", "shoe", "helmet", "grip", "wood", "metal", "wheel", "puck", "lace", "lens",
    "strap", "sock", "bushing"))}
ZONES = ("trunk", "legL", "legR", "armL", "armR")
# How the left and the right hand are held in each pose.
GRIPS = {
    "ease": ("loose", "loose"), "cruise": ("loose", "loose"), "tuck": ("shut", "shut"),
    "heelside": ("loose", "open"), "toeside": ("open", "loose"), "heelSlide": ("flat", "open"),
    "toeSlide": ("open", "flat"), "wobble": ("open", "open"), "star": ("open", "open"),
    "liftL": ("open", "open"), "liftR": ("open", "open"),
}


def triangles(faces):
    return np.array([t for f in faces for t in ([f[0], f[1], f[2]], [f[0], f[2], f[-1]])[: len(f) - 2]])


def fit(source, work):
    with open(os.path.join(work, "poses.json")) as file:
        bones = json.load(file)["bones"]
    points, groups, joints, weights, _ = base.shaped(source)
    flesh = sorted({i for face in groups["body"] for i in face})
    number = {old: i for i, old in enumerate(flesh)}
    faces = triangles([[number[i] for i in face] for face in groups["body"]])
    hands = {}
    for hand in body.HANDS:
        stood, table, column = body.stand(points, joints, weights, hand)
        hands[hand] = stood[flesh]
    shares = body.our_shares(table, column, bones)[flesh]
    skin = hands["loose"]
    leg = (skin[faces][:, :, 1].max(axis=1) < 0.35) & (skin[faces][:, :, 0].min(axis=1) > 0)
    shoe, laces, tongue = gear.shoe(cut.flesh(skin, faces[leg]))
    tee, jeans = cut.tee(skin, faces, shares, bones), cut.jeans(skin, faces, shares, bones)
    np.savez(os.path.join(work, "fit.npz"), skin=skin, faces=faces, shares=shares,
             **{f"hand_{name}": at for name, at in hands.items()},
             **{f"{name}_{k}": part[i] for name, part in
                (("shoe", shoe), ("laces", laces), ("tongue", tongue), ("tee", tee), ("jeans", jeans))
                for i, k in enumerate("vf")})
    print("fit: skin", len(skin), "tee", len(tee[0]), "jeans", len(jeans[0]))


def read(work):
    with open(os.path.join(work, "poses.json")) as file:
        known = json.load(file)
    return np.load(os.path.join(work, "fit.npz")), known["bones"], np.array(known["rest"]), known["poses"]


def foot_shares(points, bones, side):
    """A shoe bends at the ball of the foot, and the end of its tongue leans on the shin."""
    shares = np.zeros((len(points), len(bones)))
    ball = smoothstep(-0.085, -0.135, points[:, 2])
    shin = 0.75 * smoothstep(0.108, 0.15, points[:, 1])
    shares[:, bones.index(f"foot{side}")] = 1 - ball - shin
    shares[:, bones.index(f"toes{side}")] = ball
    shares[:, bones.index(f"shin{side}")] = shin
    return drape.four(shares)


def cloth_shares(have):
    skin, shares = have["skin"], have["shares"]
    x, y = abs(have["jeans_v"][:, 0]), have["jeans_v"][:, 1]
    crotch = smoothstep(0.11, 0.05, x) * smoothstep(0.66, 0.76, y) * smoothstep(0.99, 0.91, y)
    armpit = smoothstep(0.11, 0.05, np.hypot(abs(have["tee_v"][:, 0]) - 0.19, have["tee_v"][:, 1] - 1.32))
    return (drape.wear((have["tee_v"], have["tee_f"]), skin, shares, 14, armpit),
            drape.wear((have["jeans_v"], have["jeans_f"]), skin, shares, 10, crotch))


# How the two cloths behave in Blender's solver: soft cotton that hangs, and denim that keeps its folds.
COTTON = dict(quality=5, mass=0.2, tension_stiffness=15, compression_stiffness=12, shear_stiffness=6, bending_stiffness=0.35,
              tension_damping=5, compression_damping=5, shear_damping=5, bending_damping=0.2, air_damping=1,
              pin_stiffness=10, use_self_collision=True, self_distance_min=0.003, distance_min=0.004, collision_quality=3)
DENIM = dict(quality=5, mass=0.4, tension_stiffness=20, compression_stiffness=18, shear_stiffness=10, bending_stiffness=1.2,
             tension_damping=10, compression_damping=10, shear_damping=10, bending_damping=0.5, air_damping=1,
             pin_stiffness=10, use_self_collision=True, self_distance_min=0.003, distance_min=0.003, collision_quality=3)
# Weak springs hold each point of cloth near the flesh it was cut for, or a deep bend would push the body through it.
COTTON_HOLD, DENIM_HOLD = 0.34, 0.45
FIRST, THERE, LAST = 6, 46, 64  # pictures: standing at rest, in the pose, and hung out
CALM = 6  # rounds


def out_of(points, faces, ground, least, rounds=4):
    """Push cloth out of what lies below it, and spread the push over the points around."""
    ring = drape.ring_matrix(len(points), faces)
    for _ in range(4):
        # Iron out what stands up like a thorn, and leave the folds.
        off = ring @ points - points
        points = points + off * smoothstep(0.003, 0.009, np.linalg.norm(off, axis=1))[:, None]
    push, out = np.zeros_like(points), normals(points, faces)
    for _ in range(rounds):
        found, face = ground.nearest(points + push, 8)
        a, b, c = (ground.corners[face, i] for i in range(3))
        facing = unit(np.cross(b - a, c - a) + 1e-15)
        deep = least - ((points + push - found) * facing).sum(axis=1)
        # Cloth that looks the other way is caught in a crease, and is better off hidden there.
        near = (np.linalg.norm(points + push - found, axis=1) < 0.06) & ((out * facing).sum(axis=1) > -0.2)
        push = push + facing * np.where((deep > 0) & near, deep, 0)[:, None]
        push = 0.5 * push + 0.5 * (ring @ push)
    return points + push


def fewer(v, f, count):
    """About `count` faces over some of the same points."""
    thin_v, thin_f = gear.thin(v, f, count)
    near = cKDTree(v).query(thin_v)[1][thin_f]
    return near[(near[:, 0] != near[:, 1]) & (near[:, 1] != near[:, 2]) & (near[:, 2] != near[:, 0])]


def mended(points, faces, cut):
    """Smooth the few places where the cloth was caught between two limbs, was torn long or stands on its edge."""
    ring = drape.ring_matrix(len(points), faces)
    edges = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    size = lambda p: np.linalg.norm(p[edges[:, 0]] - p[edges[:, 1]], axis=1)
    ratio = size(points) / size(cut)
    longest = np.zeros(len(points))
    np.maximum.at(longest, edges.ravel(), np.repeat(ratio, 2))
    out = normals(points, faces)
    turn = 1 - (out * unit(ring @ out + 1e-12)).sum(axis=1)
    bad = ((longest > 2.1) | (turn > 0.55)).astype(float)
    for _ in range(3):
        bad = np.maximum(bad, (ring @ bad > 0.3) * 1.0)
    soft = np.clip(ring @ (ring @ bad), 0, 1)[:, None]
    for _ in range(40):
        points = points + 0.6 * soft * (ring @ points - points)
    return points


def hang(work, name):
    have, bones, rest, poses = read(work)
    pose = next(p for p in poses if p["name"] == name)
    turns, places = np.array(pose["turns"]), np.array(pose["places"])
    ways = []
    for frame, share in [(1, 0.0)] + [(round(FIRST + (THERE - FIRST) * t), t * t * (3 - 2 * t)) for t in np.linspace(0, 1, 11)]:
        q, p = drape.between(bones, rest, turns, places, share)
        ways.append((frame, q, p - turned(q, rest)))
    path = lambda points, shares: [(frame, carry(points, shares, q, m)) for frame, q, m in ways]
    skin, shares = have["skin"], have["shares"]
    tee, jeans = (have["tee_v"], have["tee_f"]), (have["jeans_v"], have["jeans_f"])
    tee_shares, jeans_shares = cloth_shares(have)
    flesh = path(skin, shares)
    clear = lambda way, faces, least: [
        (frame, out_of(at, faces, Surface(under, have["faces"]), least, 3)) for (frame, at), (_, under) in zip(way, flesh)]

    stage = drape.Stage(LAST)
    # Nothing touches the head and what is inside a shoe. The hands lie on the shirt in the end, but on their way there
    # they would catch it.
    apart = ["head", *(f"{n}{side}" for n in ("fore", "wrist", "hand", "fingers", "toes") for side in "LR")]
    bare = shares[:, [bones.index(n) for n in apart]].sum(axis=1)
    kept = have["faces"][bare[have["faces"]].max(axis=1) < 0.5]
    # The solver gets by with a coarser body, and is much faster with it.
    kept = fewer(skin, kept, 6500)
    used = np.unique(kept)
    slot = np.zeros(len(skin), int)
    slot[used] = np.arange(len(used))
    stage.solid(stage.thing("body", skin[used], slot[kept], [(frame, at[used]) for frame, at in flesh]), 0.003, 4)
    shoe = gear.thin(have["shoe_v"], have["shoe_f"], 900)
    for side, (v, f) in (("R", shoe), ("L", gear.flipped(shoe))):
        stage.solid(stage.thing(f"shoe{side}", v, f, path(v, foot_shares(v, bones, side))), 0.003, 8)

    legs = stage.thing("jeans", *jeans, clear(path(jeans[0], jeans_shares), jeans[1], 0.004))
    # The legs are cut too long, so that they pile up on the shoes.
    y = jeans[0][:, 1]
    long = jeans[0].copy()
    long[:, 1] = np.where(y < 0.5, 0.484 + (y - 0.5) * 1.04, np.where(y < 0.9, 0.9 + (y - 0.9) * 1.04, y))
    # The hems lie where the shoes hold them. The front of a knee stretches its cloth, and what is behind it folds.
    behind = smoothstep(-0.03, 0.02, jeans[0][:, 2]) * (1 - smoothstep(0.6, 0.75, y))
    hold = DENIM_HOLD * (1 - 0.75 * behind) * smoothstep(0.1, 0.25, y)
    stage.cloth(legs, np.where(y > cut.WAISTBAND - 0.018, 1.0, hold), long, **DENIM)
    stage.solid(legs, 0.003, 3)

    top = stage.thing("tee", *tee, clear(path(tee[0], tee_shares), tee[1], 0.006))
    rim = np.unique(border_edges(tee[1]))
    # A sleeve hangs from the arm by its own weight. On a raised arm it would slide to the shoulder, so it clings there.
    pins = np.full(len(tee[0]), COTTON_HOLD)
    for side, sign in (("L", -1), ("R", 1)):
        high = turned(turns[bones.index(f"upper{side}")], cut.ARM * [sign, 1, 1])[1]
        pins *= 1 - 0.85 * (1 - smoothstep(-0.6, -0.1, high)) * smoothstep(0.215, 0.27, tee[0][:, 0] * sign)
    pins[rim[(tee[0][rim, 1] > 1.42) & (abs(tee[0][rim, 0]) < 0.15)]] = 1
    stage.cloth(top, pins, None, **COTTON)
    stage.wind([0, 0, 1], pose["wind"])

    seen = stage.run([legs, top], range(LAST - 5, LAST + 1))
    print(name, "still moves, mm a picture", [round(float(np.linalg.norm(np.diff(s, axis=0), axis=2).max() * 1000), 1) for s in seen])
    np.savez(os.path.join(work, f"drape-{name}.npz"), jeans=seen[0].mean(axis=0), tee=seen[1].mean(axis=0))


def shortened(points, faces, cut, most=1.5):
    """Pull the ends of every edge together that is longer than cloth can stretch."""
    edges = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    longest = most * np.linalg.norm(cut[edges[:, 0]] - cut[edges[:, 1]], axis=1)
    around = np.bincount(edges.ravel(), minlength=len(points))[:, None]
    for _ in range(80):
        along = points[edges[:, 1]] - points[edges[:, 0]]
        size = np.linalg.norm(along, axis=1)
        pull = along * (np.maximum(size - longest, 0) / size / 2)[:, None]
        move = np.zeros_like(points)
        np.add.at(move, edges[:, 0], pull)
        np.add.at(move, edges[:, 1], -pull)
        points = points + move * 3 / around
    return points


def smooth_hem(points, faces, rim, reach):
    """Draw an edge of a cloth as one line that is soft over `reach` edges, and take the cloth beside it along."""
    beside = {}
    for a, b in border_edges(faces):
        if rim[a] and rim[b]:
            beside.setdefault(a, []).append(b)
            beside.setdefault(b, []).append(a)
    line = [next(iter(beside))]
    while len(line) < len(beside):
        line.append(next(v for v in beside[line[-1]] if len(line) < 2 or v != line[-2]))
    goal = gaussian_filter1d(points[line], reach, axis=0, mode="wrap")
    ring, move = drape.ring_matrix(len(points), faces), np.zeros_like(points)
    for _ in range(60):
        move[line] = goal - points[line]
        move = ring @ move
    move[line] = goal - points[line]
    return points + move


def pressed(points, faces, flesh, limbs, free):
    """Lay cloth down between the trunk and an arm or a hand that rests on it. They do not touch `free` cloth."""
    found, face = flesh.nearest(points)
    a, b, c = (flesh.corners[face, i] for i in range(3))
    out = unit(np.cross(b - a, c - a) + 1e-15)
    high = ((points - found) * out).sum(axis=1)
    room = np.full(len(points), 1.0)
    for i in np.nonzero(~free)[0]:
        hit = limbs.ray_cast(Vector(found[i]), Vector(out[i]), 0.12)[3]
        if hit is not None:
            room[i] = max(hit - 0.004, 0.003)
    edges = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    edges = np.concatenate([edges, edges[:, ::-1]])
    far = np.linalg.norm(points[edges[:, 0]] - points[edges[:, 1]], axis=1)
    for _ in range(12):
        # From the edge of a hand the cloth rises gently.
        np.minimum.at(room, edges[:, 0], room[edges[:, 1]] + 0.45 * far)
    return points - out * np.maximum(high - room, 0)[:, None]


def calmed(points, faces):
    """Without the creases that are only one edge wide, which the picture draws as dark scribbles. Wider folds stay."""
    ring, inner = drape.ring_matrix(len(points), faces), np.ones((len(points), 1))
    inner[np.unique(border_edges(faces))] = 0
    # A step inwards and a slightly longer one back out, so that the cloth does not shrink.
    for share in (0.5, -0.53) * CALM:
        points = points + share * inner * (ring @ points - points)
    return points


def settle(work, name, have, bones, rest, poses):
    """Put a hung cloth in order: out of the flesh, the jeans under the shirt, and back into the resting pose."""
    pose = next(p for p in poses if p["name"] == name)
    turns, places = np.array(pose["turns"]), np.array(pose["places"])
    moves = places - turned(turns, rest)
    hung = np.load(os.path.join(work, f"drape-{name}.npz"))
    tee_shares, jeans_shares = cloth_shares(have)
    flesh = Surface(carry(have["skin"], have["shares"], turns, moves), have["faces"])
    jeans = calmed(mended(hung["jeans"], have["jeans_f"], have["jeans_v"]), have["jeans_f"])
    tee = hung["tee"]
    # A hem that slipped through between belly and thigh lies on flesh that it is far from at rest. It goes back to
    # where the body would carry it.
    home, web = carry(have["tee_v"], tee_shares, turns, moves), drape.ring_matrix(len(tee), have["tee_f"])
    _, face = flesh.nearest(tee)
    lost = (np.linalg.norm(have["skin"][have["faces"][face]].mean(axis=1) - have["tee_v"], axis=1) > 0.2) * 1.0
    for _ in range(6):
        lost = np.maximum(lost, 0.9 * (web @ lost))
    tee = calmed(mended(tee + lost[:, None] * (home - tee), have["tee_f"], have["tee_v"]), have["tee_f"])
    at = have["tee_v"]
    tee = smooth_hem(tee, have["tee_f"], at[:, 1] < cut.HEM + 0.03, 8)
    for sign in (-1, 1):
        tee = smooth_hem(tee, have["tee_f"], at[:, 0] * sign > 0.24, 3)
    jeans = out_of(jeans, have["jeans_f"], flesh, 0.004, 12)
    tee = out_of(tee, have["tee_f"], flesh, 0.005, 12)
    tee = out_of(tee, have["tee_f"], Surface(jeans, have["jeans_f"]), 0.005)
    # Between belly and thigh it was pushed both ways.
    tee = shortened(tee, have["tee_f"], have["tee_v"])
    skin, faces = carry(have["skin"], have["shares"], turns, moves), have["faces"]
    below = [bones.index(n + side) for n in ("elbow", "fore", "wrist", "hand", "fingers") for side in "LR"]
    arm = have["shares"][:, below].sum(axis=1)
    limbs = BVHTree.FromPolygons(skin.tolist(), faces[arm[faces].min(axis=1) > 0.5].tolist())
    trunk = Surface(skin, faces[arm[faces].max(axis=1) < 0.1])
    tee = pressed(tee, have["tee_f"], trunk, limbs, abs(have["tee_v"][:, 0]) > 0.2)
    # What the shirt covers steps back a little, so that it never shows through a fold.
    shirt = Surface(tee, have["tee_f"])
    out = normals(jeans, have["jeans_f"])
    found, _ = shirt.nearest(jeans)
    hem = np.unique(border_edges(have["tee_f"]))
    hem = tee[hem[have["tee_v"][hem, 1] < cut.HEM + 0.07]]
    away, _ = cKDTree(hem).query(jeans)
    gap = np.linalg.norm(found - jeans, axis=1)
    outside = ((found - jeans) * out).sum(axis=1) > 0
    covered = outside & (gap < 0.06) & (have["jeans_v"][:, 1] > 0.8)
    step = np.where(covered, smoothstep(0.006, 0.03, away) * np.clip(0.014 - gap, 0, 0.011), 0)
    ring = drape.ring_matrix(len(jeans), have["jeans_f"])
    for _ in range(3):
        step = np.maximum(step, ring @ step)
    jeans = jeans - out * step[:, None]
    loose = [np.linalg.norm(flesh.nearest(p)[0] - p, axis=1) for p in (tee, jeans)]
    return (uncarry(tee, tee_shares, turns, moves), uncarry(jeans, jeans_shares, turns, moves), loose, tee, jeans)


def look(work, name, target):
    """A pose with its clothes as a file of plain meshes, to look at."""
    have, bones, rest, poses = read(work)
    pose = next(p for p in poses if p["name"] == name)
    turns, places = np.array(pose["turns"]), np.array(pose["places"])
    moves = places - turned(turns, rest)
    _, _, loose, tee, jeans = settle(work, name, have, bones, rest, poses)
    print(name, "metres off the body, mean and most", [(round(float(d.mean()), 4), round(float(d.max()), 4)) for d in loose])
    shoe = (have["shoe_v"], have["shoe_f"])
    shoes = {side: (carry(v, foot_shares(v, bones, side), turns, moves), f)
             for side, (v, f) in (("R", shoe), ("L", gear.flipped(shoe)))}
    parts = {"body": (carry(have["skin"], have["shares"], turns, moves), have["faces"], [0.6, 0.4, 0.3]),
             "tee": (tee, have["tee_f"], [0.75, 0.75, 0.72]), "jeans": (jeans, have["jeans_f"], [0.1, 0.17, 0.33]),
             **{side: (v, f, [0.1, 0.1, 0.1]) for side, (v, f) in shoes.items()}}
    np.savez(target, **{f"{n}__{k}": np.array(part[i]) for n, part in parts.items() for i, k in enumerate("vfc")})


def zones(points, kind):
    """Which two parts of the pose shape each point, and the share of the second, in steps of 1/255."""
    x = points[:, 0]
    if kind == "jeans":
        return np.full(len(x), 1), np.full(len(x), 2), smoothstep(-0.07, 0.07, x)
    out = smoothstep(0.17, 0.27, abs(x))
    return np.zeros(len(x), int), np.where(x < 0, 3, 4), out


def assemble(work, target):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    have, bones, rest, poses = read(work)
    poses = [p for p in poses if os.path.exists(os.path.join(work, f"drape-{p['name']}.npz"))]
    skin, faces, shares = have["skin"], have["faces"], drape.four(have["shares"])
    rigid = lambda v, name: np.tile(np.eye(len(bones))[bones.index(name)], (len(v), 1))
    parts, far = [], []

    # `ratio` is the share of faces that a distant rider keeps. Without one, the piece is only drawn close by.
    def add(name, piece, own, stuff, ratio=None, **more):
        v, f = piece
        parts.append({"v": v, "f": f, "shares": own, "stuff": STUFF[stuff], "name": name, **more})
        if ratio is not None:
            far.append((len(parts) - 1, fewer(v, f, int(len(f) * ratio))))

    # ---- cloth, with its folds in every pose
    tee_shares, jeans_shares = cloth_shares(have)
    found = [settle(work, p["name"], have, bones, rest, poses) for p in poses]
    for k, (name, own, stuff) in enumerate((("tee", tee_shares, "shirt"), ("jeans", jeans_shares, "jeans"))):
        v, f = have[f"{name}_v"], have[f"{name}_f"]
        folds = np.array([one[k] - v for one in found])
        loose = np.clip(np.mean([one[2][k] for one in found], axis=0) / 0.06, 0, 1)
        a, b, mix = zones(v, name)
        zone = np.round(np.stack([a + 16 * b, mix * 255, loose * 255], 1)).astype(np.int64)
        add(name, (v, f), own, stuff, 0.2, folds=folds, zones=zone)

    # ---- gloves around the real hands
    along = (np.abs(skin) * [1, 1, 0] + skin * [0, 0, 1] - cut.SHOULDER) @ cut.ARM
    arms = sum(shares[:, bones.index(n + s)] for n in ("upper", "elbow", "fore", "wrist", "hand", "fingers") for s in "LR") > 0.5
    of = lambda keep: faces[keep[faces].all(axis=1)]
    for side, sign in (("L", -1), ("R", 1)):
        mine = of(arms & (along > 0.497) & (skin[:, 0] * sign > 0))
        used = np.unique(mine)
        rim = np.unique(border_edges(mine))
        ring = drape.ring_matrix(len(skin), mine)

        def gloved(at):
            v = at.copy()
            for _ in range(2):
                soft = ring @ v
                v[used] = 0.7 * v[used] + 0.3 * soft[used]
            v = v + normals(v, mine) * 0.0021
            v[rim] += normals(at, mine)[rim] * 0.0024
            return v[used]

        v, f = tidy(skin, mine)
        shape = gloved(skin)
        folds = np.array([gloved(have[f"hand_{GRIPS[p['name']][0 if side == 'L' else 1]}"]) - shape for p in poses])
        zone = np.tile([(3 if side == "L" else 4) * 17, 0, 0], (len(v), 1))
        add(f"glove{side}", (shape, f), shares[used], "glove", 0.3, folds=folds, zones=zone)

    # ---- skin that shows
    for sign in (-1, 1):
        mine = of(arms & (along > 0.13) & (along < 0.53) & (skin[:, 0] * sign > 0))
        used = np.unique(mine)
        v, f = tidy(skin, mine)
        # It is a little thinner where a sleeve may lie on it.
        v = v - normals(v, f) * (0.004 * (1 - smoothstep(0.17, 0.23, along[used])))[:, None]
        add("arm", (v, f), shares[used], "skin", 0.45)
    turn = np.arctan2(skin[:, 0], -(skin[:, 2] - gear.HEAD[2]))
    above = skin[:, 1] - gear.rim_height(turn)
    neck = (skin[:, 1] > 1.42) & (np.hypot(skin[:, 0], skin[:, 2] + 0.01) < 0.155) | (skin[:, 1] > 1.56)
    neck &= (above < 0.012) & ~arms
    # The mouth and the sockets of the eyes go deep into the head, where nobody looks.
    neck &= ~((skin[:, 1] > 1.585) & (np.hypot(skin[:, 0], skin[:, 2] + 0.06) < 0.045))
    v, f = tidy(skin, of(neck))
    own = shares[np.unique(of(neck))]
    kept = fewer(v, f, 2600)
    add("neck", tidy(v, kept), own[np.unique(kept)], "skin", 0.35)
    for sign in (-1, 1):
        mine = of((skin[:, 1] > 0.085) & (skin[:, 1] < 0.21) & (skin[:, 0] * sign > 0))
        used = np.unique(mine)
        v, f = tidy(skin, mine)
        # It is thick over the ankle, and keeps out of the way of the jeans above and of a heel that is pulled up.
        heel = smoothstep(0.015, 0.045, v[:, 2]) * smoothstep(0.095, 0.125, v[:, 1])
        thick = 0.002 - 0.005 * smoothstep(0.12, 0.17, v[:, 1]) - 0.012 * heel
        add("sock", (v + normals(v, f) * thick[:, None], f), shares[used], "sock", 0.4)

    # ---- shoes
    shoe = gear.crease(*gear.thin(have["shoe_v"], have["shoe_f"], 2500), 50)
    for side, turnover in (("R", lambda p: p), ("L", gear.flipped)):
        for name, piece, stuff, ratio in (("shoe", shoe, "shoe", 0.25), ("tongue", (have["tongue_v"], have["tongue_f"]), "shoe", 0.4),
                                          ("laces", (have["laces_v"], have["laces_f"]), "lace", None)):
            v, f = turnover(piece)
            add(name, (v, f), foot_shares(v, bones, side), stuff, ratio)

    # ---- helmet and pucks
    head = Surface(skin, of((skin[:, 1] > 1.5) & ~arms))
    for name, piece, stuff, ratio in (("shell", gear.crease(*gear.helmet(), 60), "helmet", 0.3),
                                      ("glasses", gear.crease(*gear.glasses(), 60), "lens", 0.4),
                                      ("straps", gear.straps(head), "strap", None)):
        add(name, piece, rigid(piece[0], "head"), stuff, ratio)
    wrist = rest[bones.index("handR")]
    palm = palm_of(have)
    disc = gear.crease(*gear.puck(wrist, cut.ARM, palm), 50)
    add("puck", disc, rigid(disc[0], "handR"), "puck", 0.5)
    add("puck", gear.flipped(disc), rigid(disc[0], "handL"), "puck", 0.5)

    # ---- the board
    grip, wood, bolts = gear.plank()
    add("grip", grip, rigid(grip[0], "deck"), "grip", 0.4)
    wood = gear.crease(*wood, 50)
    add("wood", wood, rigid(wood[0], "deck"), "wood", 0.3)
    add("bolts", bolts, rigid(bolts[0], "deck"), "metal")
    for end, bone in ((-1, "nose"), (1, "tail")):
        fixed, wing, soft = gear.truck(end)
        for piece, own, stuff, ratio in ((fixed, "deck", "metal", None), (wing, bone, "metal", 0.35), (soft, bone, "bushing", None)):
            piece = gear.crease(*piece, 45)
            add("truck", piece, rigid(piece[0], own), stuff, ratio)
        for side in (-1, 1):
            own = f"wheel{(0 if end < 0 else 2) + (0 if side < 0 else 1)}"
            tyre, core = gear.wheel(end, side)
            for piece, stuff, ratio in ((tyre, "wheel", 0.4), (core, "metal", None)):
                piece = gear.crease(*piece, 45)
                add("wheel", piece, rigid(piece[0], own), stuff, ratio)

    for part in parts:
        print(f"{part['name']:8} {len(part['v']):6} points {len(part['f']):6} faces")
    pack.write(target, parts, far, poses, bones)


def palm_of(have):
    """The way the right palm looks at rest."""
    skin = have["skin"]
    hand = skin[((skin - cut.SHOULDER) @ cut.ARM > 0.58) & (skin[:, 0] > 0.3)]
    middle = hand - hand.mean(axis=0)
    # The hand is thinnest from its back to its palm.
    _, _, axes = np.linalg.svd(middle, full_matrices=False)
    palm = unit(axes[2] - axes[2] @ cut.ARM * cut.ARM)
    return palm if palm @ np.array([-0.78, -0.62, -0.06]) > 0 else -palm


if __name__ == "__main__":
    step, *args = sys.argv[1:]
    {"fit": fit, "drape": hang, "look": look, "pack": assemble}[step](*args)
