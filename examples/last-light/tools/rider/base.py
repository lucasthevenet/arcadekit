"""Read the CC0 base body, shape it with its macro targets and turn it to face -Z, in metres."""
import gzip
import json
import os

import numpy as np

# How much of each macro target goes into this body: a young man, lean, with trained legs and shoulders.
MUSCLE = {"averagemuscle": 0.52, "maxmuscle": 0.48}
WEIGHT = {"minweight": 0.36, "averageweight": 0.64}
SHAPE = 0.55  # share of the ideal proportions
HEIGHT = 1.77


def read_obj(path):
    points, groups, name = [], {}, None
    with open(path) as file:
        for line in file:
            if line.startswith("v "):
                points.append([float(n) for n in line.split()[1:4]])
            elif line.startswith("g "):
                name = line.split()[1]
                groups.setdefault(name, [])
            elif line.startswith("f "):
                groups[name].append([int(corner.split("/")[0]) - 1 for corner in line.split()[1:]])
    return np.array(points), groups


def add_target(points, path, share):
    with gzip.open(path, "rt") as file:
        for line in file:
            if line.startswith("#") or not line.strip():
                continue
            index, *move = line.split()
            points[int(index)] += share * np.array([float(n) for n in move])


def shaped(folder):
    """The base body, its groups of faces, the middle of every joint cube and the weights of the CC0 rig."""
    points, groups = read_obj(os.path.join(folder, "base", "base.obj"))
    data = os.path.join(folder, "mpfb", "mpfb2-master", "src", "mpfb", "data")
    macro = os.path.join(data, "targets", "macrodetails")
    for race in ("african", "asian", "caucasian"):
        add_target(points, os.path.join(macro, f"{race}-male-young.target.gz"), 1 / 3)
    for muscle, m in MUSCLE.items():
        for weight, w in WEIGHT.items():
            add_target(points, os.path.join(macro, f"universal-male-young-{muscle}-{weight}.target.gz"), m * w)
            name = f"male-young-{muscle}-{weight}-idealproportions.target.gz"
            add_target(points, os.path.join(macro, "proportions", name), m * w * SHAPE)
    body = sorted({i for face in groups["body"] for i in face})
    low, high = points[body, 1].min(), points[body, 1].max()
    size = HEIGHT / (high - low)
    points = (points - [0, low, 0]) * size
    points = points * [-1, 1, -1]
    joints = {
        name[6:]: points[sorted({i for face in faces for i in face})].mean(axis=0)
        for name, faces in groups.items()
        if name.startswith("joint-")
    }
    with open(os.path.join(data, "rigs", "standard", "weights.default.json")) as file:
        weights = json.load(file)["weights"]
    with open(os.path.join(data, "rigs", "standard", "rig.default.json")) as file:
        rig = json.load(file)
    return points, groups, joints, weights, rig.get("bones", rig)
