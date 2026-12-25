"""Stand the CC0 body in the rest pose of src/world/rider/bones.ts and give every point its share of our bones."""
import numpy as np

from turns import after, around, carry, swing, turned, unit

SOLE = 0.024  # from the road to the naked foot, which stands in a shoe

# The bones of the CC0 rig that move with each of ours. The half-way bones come later.
OWNERS = {
    "pelvis": ["root", "pelvis", "spine05"],
    "waist": ["spine04", "spine03"],
    "ribs": ["spine02"],
    "chest": ["spine01", "breast"],
    "neck": ["neck01", "neck02", "neck03"],
    "collar": ["clavicle", "shoulder01"],
    "upper": ["upperarm01", "upperarm02"],
    "fore": ["lowerarm01"],
    "wrist": ["lowerarm02"],
    "hand": ["wrist", "metacarpal1", "metacarpal2", "metacarpal3", "metacarpal4"],
    "fingers": [f"finger{i}-{j}" for i in range(1, 6) for j in (1, 2, 3)],
    "thigh": ["upperleg01", "upperleg02"],
    "shin": ["lowerleg01", "lowerleg02"],
    "foot": ["foot"],
    "toes": [f"toe{i}-{j}" for i in range(1, 6) for j in (1, 2, 3)],
}
PAIRED = ("collar", "upper", "fore", "wrist", "hand", "fingers", "thigh", "shin", "foot", "toes")
# A bone that turns half as far as the limb beyond it takes over where both pull.
HALVES = [("hip", "pelvis", "thigh"), ("knee", "thigh", "shin"), ("shoulder", "collar", "upper"), ("elbow", "upper", "fore")]

# How far each finger closes at its three joints, in degrees: hanging, spread on the
# road, held out in the wind, and closed.
HANDS = {
    "loose": {1: (4, 10, 14), 2: (22, 24, 14), 3: (27, 28, 17), 4: (31, 31, 19), 5: (34, 32, 20)},
    "flat": {1: (-14, 0, 2), 2: (-12, 6, 4), 3: (-12, 6, 4), 4: (-12, 6, 4), 5: (-14, 6, 4)},
    "open": {1: (-12, 2, 6), 2: (-2, 14, 8), 3: (2, 15, 9), 4: (4, 17, 10), 5: (0, 18, 10)},
    "shut": {1: (10, 26, 30), 2: (52, 62, 34), 3: (57, 66, 36), 4: (62, 68, 36), 5: (66, 68, 36)},
}


def rest_joints(joints):
    """Our joints in this body once its limbs hang straight. bones.ts holds these numbers, rounded to a millimetre."""
    j = joints
    hip, ankle = np.array([0.095, j["r-upper-leg"][1] - 0.015, 0.003]), j["r-ankle"]
    leg = turn_leg(hip, ankle)
    knee, foot = hip + turned(leg, j["r-knee"] - hip), hip + turned(leg, ankle - hip)
    lift = np.array([0, SOLE + ankle[1] - foot[1], 0])
    shoulder = j["r-shoulder"] + [-0.018, -0.004, 0.009]
    elbow = j["r-elbow"]
    arm = unit(elbow - shoulder)
    hand = elbow + arm * np.linalg.norm(j["r-hand"] - elbow)
    found = {
        "pelvis": [0, j["pelvis"][1], 0.004],
        "waist": [0, j["spine-4"][1], 0.016],
        "ribs": [0, j["spine-2"][1], 0.022],
        "chest": [0, j["spine-1"][1], 0.026],
        "neck": [0, j["neck"][1] - 0.022, 0.012],
        "head": [0, j["head"][1] - 0.012, -0.012],
        "collar": [0.025, j["r-clavicle"][1], -0.006],
        "upper": shoulder,
        "fore": elbow,
        "hand": hand,
        "fingers": hand + arm * np.linalg.norm(j["r-finger-3-1"] - j["r-hand"]),
        "thigh": hip,
        "shin": knee,
        "foot": foot,
        "toes": foot + [0.004, -0.044, -0.142],
    }
    return {name: np.asarray(at) + lift for name, at in found.items()}, lift


def turn_leg(hip, ankle):
    """The legs of the base body stand apart. Ours hang nearly straight down."""
    drop = np.linalg.norm(ankle - hip)
    return swing(ankle - hip, [0.018, -np.sqrt(drop**2 - 0.018**2 - 0.006**2), 0.006])


def rig_shares(weights, count):
    """The CC0 weights as a table, points x bones, with the many small bones of the face as part of the head."""
    known = {f"{name}{end}" for names in OWNERS.values() for name in names for end in ("", ".L", ".R")}
    names = [name for name in weights if name in known] + ["head"]
    table = np.zeros((count, len(names)))
    column = {name: i for i, name in enumerate(names)}
    for name, pairs in weights.items():
        if pairs:
            index, share = zip(*pairs)
            np.add.at(table[:, column.get(name, column["head"])], np.array(index, int), np.array(share, float))
    total = table.sum(axis=1, keepdims=True)
    table = np.where(total > 0, table / np.where(total > 0, total, 1), np.eye(len(names))[-1])
    return table, column


def stand(points, joints, weights, hand="loose"):
    """The body at rest, and the CC0 shares it was moved with."""
    table, column = rig_shares(weights, len(points))
    _, lift = rest_joints(joints)
    turns = np.tile([0.0, 0, 0, 1], (len(column), 1))
    moves = np.tile(lift, (len(column), 1))

    def put(name, turn, pivot, to):
        if name in column:
            turns[column[name]] = turn
            moves[column[name]] = np.asarray(to) - turned(turn, pivot) + lift

    for side, sign in ((".R", 1), (".L", -1)):
        flip = np.array([sign, 1, 1])
        j = {name[2:]: at * flip for name, at in joints.items() if name.startswith("r-" if sign > 0 else "l-")}
        mirror = lambda q: q * [1, sign, sign, 1]
        hip = np.array([0.095, j["upper-leg"][1] - 0.015, 0.003])
        leg = turn_leg(hip, j["ankle"])
        for name in OWNERS["thigh"] + OWNERS["shin"]:
            put(name + side, mirror(leg), hip * flip, hip * flip)
        ankle = hip + turned(leg, j["ankle"] - hip)
        straight = around([0, 1, 0], np.radians(3.5))
        for name in OWNERS["foot"] + OWNERS["toes"]:
            put(name + side, mirror(straight), j["ankle"] * flip, ankle * flip)

        shoulder, elbow, wrist = j["shoulder"] + [-0.018, -0.004, 0.009], j["elbow"], j["hand"]
        fore = swing(wrist - elbow, elbow - shoulder)
        for name in OWNERS["fore"] + OWNERS["wrist"] + OWNERS["hand"]:
            put(name + side, mirror(fore), elbow * flip, elbow * flip)
        palm = unit(np.cross(j["finger-2-1"] - wrist, j["finger-5-1"] - wrist))
        for finger, bends in HANDS[hand].items():
            turn, at = fore, elbow + turned(fore, j[f"finger-{finger}-1"] - elbow)
            pivot = j[f"finger-{finger}-1"]
            for k, bend in enumerate(bends, 1):
                here, there = j[f"finger-{finger}-{k}"], j[f"finger-{finger}-{k + 1}"]
                at = at + turned(turn, here - pivot)
                axis = np.cross(there - here, palm if finger > 1 else j["finger-5-1"] - here)
                turn = after(turn, around(axis, np.radians(bend)))
                pivot = here
                put(f"finger{finger}-{k}{side}", mirror(turn), here * flip, at * flip)
    return carry(points, table, turns, moves), table, column


def our_shares(table, column, bones):
    """CC0 shares as shares of our bones."""
    index = {name: i for i, name in enumerate(bones)}
    shares = np.zeros((len(table), len(bones)))
    shares[:, index["head"]] = table[:, column["head"]]
    for ours, theirs in OWNERS.items():
        for end, side in (("", ""), (".L", "L"), (".R", "R")):
            for name in theirs:
                if name + end in column:
                    # The CC0 hip bones have two sides and our pelvis is one.
                    bone = ours + side if ours in PAIRED else ours
                    shares[:, index[bone]] += table[:, column[name + end]]
    for side in "LR":
        for half, first, second in HALVES:
            one = first if first == "pelvis" else first + side
            a, b, h = index[one], index[second + side], index[half + side]
            both = np.minimum(shares[:, a], shares[:, b])
            shares[:, a] -= both
            shares[:, b] -= both
            shares[:, h] += 2 * both
    return shares / shares.sum(axis=1, keepdims=True)
