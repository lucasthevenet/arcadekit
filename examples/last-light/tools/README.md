# Tools

`rider/` makes `src/world/rider/rider.bin`: the body, the clothes and the board that both skaters are drawn with. The
game only reads the finished file, so nobody needs this folder to build or to play. Run it again when the body, the cut
of the clothes or a key pose changes.

## What it starts from

| Input | From | License |
|---|---|---|
| `base.obj`, the MakeHuman base body | https://github.com/makehumancommunity/makehuman, `makehuman/data/3dobjs/` | CC0 1.0 |
| Macro targets, the default rig and its weights | https://github.com/makehumancommunity/mpfb2, `src/mpfb/data/` | CC0 1.0 |

Only that data is used, and none of the code of either project, which has other licenses. The clothes, shoes, gloves,
helmet and board are shapes of our own, written in `cut.py` and `gear.py`. None of the input is kept in this repository.
Put it in one folder like this:

```
cc0/base/base.obj
cc0/mpfb/mpfb2-master/src/mpfb/data/...
```

## Making the file

It needs Node 22 and a Python with `bpy` 5 (Blender as a module), `numpy` and `scipy`. From the folder of the example,
with `cc0` and an empty folder `work`:

```sh
node --experimental-strip-types tools/rider/poses.mts work/poses.json   # the bones in every key pose
python tools/rider/make.py fit cc0 work                                 # shape the body, cut the clothes
for pose in ease cruise tuck heelside toeside heelSlide toeSlide wobble star liftL liftR; do
  python tools/rider/make.py drape work $pose                           # hang them, a few minutes each
done
python tools/rider/make.py pack work src/world/rider/rider.bin
```

`make.py look work cruise out.npz` writes one pose as plain meshes (`name__v`, `name__f`) to check it in a viewer.

## What each file does

- `base.py` shapes the base body, `body.py` stands it in the rest pose of `src/world/rider/bones.ts` and maps the weights.
- `poses.mts` asks the game itself where the bones are in each pose. Three more are there for falls: all limbs thrown
  out, and either knee pulled up to the chest.
- `cut.py` cuts a t-shirt and jeans around the body, `gear.py` makes everything that is hard.
- `drape.py` hangs the clothes in Blender's cloth solver while the body moves from rest into a pose.
- `make.py` runs all of this. It also puts the hung clothes in order: out of the flesh, with soft hems, and pressed down
  under a hand that lies on them.
- `mesh.py` and `turns.py` are small helpers for meshes and turns.
- `pack.py` writes the file. `src/world/rider/outfit.ts` reads it: raise the version in both when the layout changes.
