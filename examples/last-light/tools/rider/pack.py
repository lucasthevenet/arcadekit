"""Write everything into the one file that src/world/rider/outfit.ts reads. The two must agree on `VERSION`."""
import gzip
import json
import struct
from collections import deque

import numpy as np

MAGIC, VERSION = 0x4C4C5244, 2
FINE = 1e-4  # metres in a step of a resting place
FOLD = 3e-4  # and of a fold, where z has 10 bits for the 11 of x and y, and so takes steps twice as long


def in_order(points, faces):
    """Number faces and points so that each comes right after a neighbour. Gives the new faces and the old numbers."""
    fan = [[] for _ in range(points)]
    for i, face in enumerate(faces):
        for v in face:
            fan[v].append(i)
    done = np.zeros(len(faces), bool)
    order = []
    for first in range(len(faces)):
        if done[first]:
            continue
        done[first] = True
        queue = deque([first])
        while queue:
            i = queue.popleft()
            order.append(i)
            for v in faces[i]:
                for j in fan[v]:
                    if not done[j]:
                        done[j] = True
                        queue.append(j)
    number, old = -np.ones(points, int), []
    out = []
    for i in order:
        face = faces[i]
        # Start each face at its oldest point.
        start = min(range(3), key=lambda k: number[face[k]] if number[face[k]] >= 0 else points + k)
        face = [face[(start + k) % 3] for k in range(3)]
        for v in face:
            if number[v] < 0:
                number[v] = len(old)
                old.append(v)
        out.append([number[v] for v in face])
    return np.array(out), np.array(old)


def guess(count, faces):
    """For each point, its neighbours that come before it."""
    before = [set() for _ in range(count)]
    for a, b, c in faces:
        for u, v in ((a, b), (b, c), (c, a)):
            before[max(u, v)].add(int(min(u, v)))
    return [sorted(near) for near in before]


def planes(values):
    """Small numbers of either sign as bytes: all low bytes, then all high ones."""
    values = np.asarray(values, np.int64).ravel()
    folded = np.where(values < 0, -2 * values - 1, 2 * values)
    assert folded.max(initial=0) < 65536
    return (folded & 255).astype(np.uint8).tobytes() + (folded >> 8).astype(np.uint8).tobytes()


def residue(whole, before):
    """What is left of whole numbers once the mean of the neighbours that came before is taken away."""
    out = whole.copy()
    for v, near in enumerate(before):
        if near:
            out[v] -= np.floor(whole[near].sum(axis=0) / len(near) + 0.5).astype(np.int64)
    return out


def corners(faces):
    """Points are met in order, so a corner is told by how far it lies behind the newest one."""
    out, newest = [], 0
    for v in np.asarray(faces).ravel():
        out.append(newest - v)
        if v == newest:
            newest += 1
    return np.array(out)


def write(path, parts, far, poses, bones):
    """
    `parts` are dicts: name, v, f, shares (points x bones), stuff, folds (poses x points x 3 or None), zones, loose.
    `far` holds faces over the points of the parts, in the numbers they come in, for a rider far away.
    """
    first, blocks, all_faces, renumber = 0, [], [], []
    for part in parts:
        faces, old = in_order(len(part["v"]), part["f"])
        new = -np.ones(len(part["v"]), int)
        new[old] = np.arange(len(old)) + first
        renumber.append(new)
        blocks.append({**part, "f": faces + first, "old": old})
        all_faces.append(faces + first)
        first += len(old)
    faces = np.concatenate(all_faces)
    take = lambda key: np.concatenate([b[key][b["old"]] for b in blocks])
    before = guess(first, faces)
    shares = take("shares")
    # The greatest share comes first, and the rest by the number of the bone, which packs better.
    order = np.argsort(-shares, axis=1, kind="stable")[:, :4]
    order[:, 1:] = np.sort(order[:, 1:], axis=1)
    parts_of = np.round(np.take_along_axis(shares, order, 1) * 255).astype(np.int64)
    order = np.where(parts_of > 0, order, 0)
    parts_of[np.arange(first), parts_of.argmax(axis=1)] += 255 - parts_of.sum(axis=1)
    cloth = sum(len(b["old"]) for b in blocks if b.get("folds") is not None)
    folds = np.concatenate([b["folds"][:, b["old"]] for b in blocks if b.get("folds") is not None], axis=1)
    whole = np.round(folds / FOLD / [1, 1, 2]).astype(np.int64)
    print("widest fold", np.abs(folds).reshape(-1, 3).max(axis=0))
    assert (np.abs(whole).reshape(-1, 3).max(axis=0) < [1024, 1024, 512]).all()
    far_faces = np.concatenate([renumber[i][f] for i, f in far])
    # Far faces run over points that near faces have already put in order.
    far_faces = far_faces[np.argsort(far_faces.min(axis=1), kind="stable")]
    streams = {
        "faces": planes(corners(faces)),
        "far": planes(np.diff(far_faces.ravel(), prepend=0)),
        "places": planes(residue(np.round(take("v") / FINE).astype(np.int64), before).T),
        "owners": planes(np.diff(order, axis=0, prepend=0).T),
        "shares": planes(np.diff(parts_of, axis=0, prepend=0).T),
        "zones": planes(np.diff(np.concatenate([b["zones"][b["old"]] for b in blocks if b.get("folds") is not None]),
                                axis=0, prepend=0).T),
        "folds": b"".join(planes(residue(one, before[:cloth]).T) for one in whole),
    }
    head = {
        "points": first, "faces": len(faces), "far": len(far_faces), "cloth": cloth, "bones": len(bones),
        "fine": FINE, "fold": FOLD,
        "parts": [{"stuff": b["stuff"], "points": len(b["old"])} for b in blocks],
        "poses": [{"name": p["name"], "turns": np.round(np.array(p["turns"]).ravel(), 4).tolist()} for p in poses],
        "streams": [[name, len(data)] for name, data in streams.items()],
    }
    text = json.dumps(head, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    packed = gzip.compress(text + b"".join(streams.values()), 9, mtime=0)
    with open(path, "wb") as file:
        file.write(struct.pack("<IIII", MAGIC, VERSION, len(text), len(packed)) + packed)
    for name, data in streams.items():
        print(f"{name:7} {len(data):9} -> {len(gzip.compress(data, 9)):8}")
    print("points", first, "cloth", cloth, "faces", len(faces), "far", len(far_faces), "file", 16 + len(packed))
