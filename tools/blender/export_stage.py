""".blend → 무대 폴더 (stage.json, height.u16, splat.u8, mask.u8, props.glb).

  blender --factory-startup -b art/stages/<id>.blend --python-exit-code 1 \
          --python tools/blender/export_stage.py -- --id <id> --out public/stages/<id>

좌표: 게임(three, Y 위)의 표본 (i, j) 위치 x = -sx/2 + i·sx/(nx-1), z = -sz/2 + j·sz/(nz-1).
Blender(Z 위)에서는 그 점이 (x, -z) 이다 — glTF 내보내기(+Y 위)와 같은 규약.
"""
import array
import json
import math
import os
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default


STAGE_ID = arg("--id")
OUT = arg("--out")
if not STAGE_ID or not OUT:
    raise SystemExit("usage: -- --id <id> --out <dir>")


def fail(msg):
    raise RuntimeError(f"[export_stage] {msg}")


def bary(p, a, b, c):
    """XY 평면 무게중심 좌표."""
    det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y)
    if abs(det) < 1e-12:
        return (1.0, 0.0, 0.0)
    w0 = ((b.y - c.y) * (p.x - c.x) + (c.x - b.x) * (p.y - c.y)) / det
    w1 = ((c.y - a.y) * (p.x - c.x) + (a.x - c.x) * (p.y - c.y)) / det
    return (w0, w1, 1.0 - w0 - w1)


def point_colors(me, name, default):
    attr = me.color_attributes.get(name)
    if attr is None:
        print(f"[export_stage] no '{name}' color attribute — using default {default}")
        return None
    if attr.domain != "POINT":
        fail(f"color attribute '{name}' must be on POINT domain (got {attr.domain})")
    return [tuple(d.color) for d in attr.data]


def to_bytes(values):
    out = bytearray(len(values) * 4)
    for k, v in enumerate(values):
        for c in range(4):
            out[k * 4 + c] = max(0, min(255, round(v[c] * 255)))
    return out


def bake_terrain(obj, size, grid):
    sx, sz = size
    nx, nz = grid
    dg = bpy.context.evaluated_depsgraph_get()
    eo = obj.evaluated_get(dg)
    me = eo.to_mesh()
    me.calc_loop_triangles()
    mw = obj.matrix_world
    verts = [mw @ v.co for v in me.vertices]
    tris = [tuple(t.vertices) for t in me.loop_triangles]
    bvh = BVHTree.FromPolygons(verts, tris)
    splat_src = point_colors(me, "splat", (1, 0, 0, 0))
    mask_src = point_colors(me, "mask", (1, 0, 0, 0))
    top = max(v.z for v in verts) + 10.0
    down = Vector((0.0, 0.0, -1.0))
    heights, splat, mask = [], [], []
    for j in range(nz):
        for i in range(nx):
            tx = -sx / 2 + i * sx / (nx - 1)
            tz = -sz / 2 + j * sz / (nz - 1)
            p = Vector((tx, -tz, top))
            loc, _n, idx, _d = bvh.ray_cast(p, down)
            if loc is None:  # 가장자리에서 빗나가면 안쪽으로 아주 조금 옮겨 다시
                p2 = Vector((tx * (1 - 1e-6), -tz * (1 - 1e-6), top))
                loc, _n, idx, _d = bvh.ray_cast(p2, down)
            if loc is None:
                fail(f"TERRAIN does not cover sample ({i}, {j}) at x={tx:.2f}, z={tz:.2f} — check stage_size")
            heights.append(loc.z)
            a, b, c = tris[idx]
            w = bary(loc, verts[a], verts[b], verts[c])
            for src, dst, dflt in ((splat_src, splat, (1, 0, 0, 0)), (mask_src, mask, (1, 0, 0, 0))):
                if src is None:
                    dst.append(dflt)
                else:
                    ca, cb, cc = src[a], src[b], src[c]
                    dst.append(tuple(w[0] * ca[k] + w[1] * cb[k] + w[2] * cc[k] for k in range(4)))
    eo.to_mesh_clear()
    return heights, splat, mask


def write_height(path, heights):
    # stage.json 에 적는 값(소수 4자리)으로 부호화해야 게임이 같은 높이로 되돌린다.
    # 바닥은 내림, 꼭대기는 올림해서 모든 표본이 범위 안에 들게 한다.
    hmin = math.floor(min(heights) * 10000) / 10000
    hmax = math.ceil(max(heights) * 10000) / 10000
    if hmax - hmin < 0.001:  # 평평한 지형: 범위가 0 이면 stage.json 검증에서 거부되므로 1m 를 준다
        hmax = hmin + 1.0
    span = hmax - hmin
    arr = array.array("H", (round((h - hmin) / span * 65535) for h in heights))
    if sys.byteorder != "little":
        arr.byteswap()
    with open(path, "wb") as f:
        arr.tofile(f)
    return hmin, hmax


def collection_objects(name):
    col = bpy.data.collections.get(name)
    return list(col.all_objects) if col else []


def export_props(path):
    props = collection_objects("PROPS")
    markers = collection_objects("MARKERS")
    for o in markers:
        if o.type != "EMPTY":
            fail(f"MARKERS may hold empties only ('{o.name}' is {o.type})")
        o["marker"] = 1
    objs = props + markers
    if not objs:
        return False
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.hide_set(False)
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_extras=True,
        export_yup=True,
        export_apply=True,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
    )
    return True


def main():
    obj = bpy.data.objects.get("TERRAIN")
    if obj is None or obj.type != "MESH":
        fail("no mesh object named TERRAIN")
    try:
        size = [float(v) for v in obj["stage_size"]]
        grid = [int(v) for v in obj["stage_grid"]]
    except KeyError as e:
        fail(f"TERRAIN needs custom property {e}")
    txt = bpy.data.texts.get("stage.json")
    if txt is None:
        fail("text block 'stage.json' (palette, jitter, seed, sun) missing")
    template = json.loads(txt.as_string())

    os.makedirs(OUT, exist_ok=True)
    heights, splat, mask = bake_terrain(obj, size, grid)
    # 땅 종류 지도는 셰이더가 픽셀마다 읽으므로(R16) 지형 격자보다 촘촘하게 굽는다
    splat_grid = [int(v) for v in obj["stage_splat_grid"]] if "stage_splat_grid" in obj else grid
    if splat_grid != grid:
        _h, splat, _m = bake_terrain(obj, size, splat_grid)
    hmin, hmax = write_height(os.path.join(OUT, "height.u16"), heights)
    with open(os.path.join(OUT, "splat.u8"), "wb") as f:
        f.write(to_bytes(splat))
    with open(os.path.join(OUT, "mask.u8"), "wb") as f:
        f.write(to_bytes(mask))
    glb = os.path.join(OUT, "props.glb")
    has_props = export_props(glb)
    if not has_props and os.path.exists(glb):
        os.remove(glb)

    t = template["terrain"]
    manifest = {
        "id": STAGE_ID,
        "version": 0,
        "terrain": {
            "size": size,
            "grid": grid,
            "splatGrid": splat_grid,
            "height": {"file": "height.u16", "min": hmin, "max": hmax},
            "splat": "splat.u8",
            "mask": "mask.u8",
            "palette": t["palette"],
            "jitter": t["jitter"],
            "seed": t["seed"],
        },
        "props": "props.glb" if has_props else None,
        "sun": template["sun"],
    }
    with open(os.path.join(OUT, "stage.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"[export_stage] {STAGE_ID}: grid {grid[0]}x{grid[1]}, height {hmin}..{hmax} m, props={has_props} -> {OUT}")


main()
