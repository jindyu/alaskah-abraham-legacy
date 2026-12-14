"""단계 0 시험 무대 test_dunes 를 빈 파일에서 만든다.

  blender --factory-startup -b --python tools/blender/make_test_dunes.py -- --out art/stages/test_dunes.blend

.blend 규칙 (export_stage.py 가 읽는 것):
  - 지형 객체 이름 TERRAIN. 사용자 속성 stage_size=[x, z] (m), stage_grid=[nx, nz] (표본 수),
    stage_splat_grid=[nx, nz] (땅 종류 지도 표본 수, 없으면 stage_grid)
  - TERRAIN 의 정점 색 속성(FLOAT_COLOR, POINT) 'splat' = 모래·흙·풀·바위, 'mask' = 걸음·식생·물·예비
  - 컬렉션 PROPS: 소품, 컬렉션 MARKERS: 빈 객체 마커 (이름 규칙 spawn_/gate_/act_/cam_/path_)
  - 마커 방향: 로컬 +Y 가 앞(카메라라면 보는 쪽), 로컬 +Z 가 위
  - 텍스트 블록 'stage.json': 팔레트·jitter·seed·해 (지형 값은 내보낼 때 채움)
"""
import json
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Vector, noise

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[argv.index("--out") + 1] if "--out" in argv else "art/stages/test_dunes.blend"

SIZE = 256.0  # m
RES = 257  # 조각용 메시 정점 수 (1m 간격). 내보내기 격자(stage_grid)와 달라도 된다.
GRID = 129  # 내보낼 표본 수 (2m 간격)
SPLAT_GRID = 513  # 땅 종류 지도 표본 수 (0.5m 간격, 셰이더가 픽셀마다 읽음)

HILL = (60.0, 50.0)  # Blender XY
HOLLOW = (-60.0, 70.0)
PATH_A = (-110.0, -60.0)
PATH_B = (90.0, 40.0)


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def dist_to_segment(px, py, a, b):
    ax, ay = a
    bx, by = b
    vx, vy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)))
    return math.hypot(px - (ax + t * vx), py - (ay + t * vy))


def fields(x, y):
    """높이와 땅 종류 계수 (Blender 좌표)."""
    n1 = noise.noise(Vector((x * 0.018, y * 0.018, 0.3)))
    n2 = noise.noise(Vector((x * 0.06, y * 0.06, 1.7)))
    dunes = 3.2 * math.sin(x * 0.05 + 1.4 * math.sin(y * 0.021)) * (0.65 + 0.35 * n1) + 1.6 * n2
    edge = max(abs(x), abs(y)) / (SIZE / 2)
    dunes += 6.0 * smooth((edge - 0.72) / 0.28)  # 가장자리를 조금 들어 올려 테두리를 만든다

    dh = math.hypot(x - HILL[0], y - HILL[1])
    ridge = 1.0 - abs(noise.noise(Vector((x * 0.09, y * 0.09, 4.2))))
    hill_f = math.exp(-((dh / 34.0) ** 2))
    hill = 26.0 * hill_f * (0.75 + 0.35 * ridge)

    dw = math.hypot(x - HOLLOW[0], y - HOLLOW[1])
    hollow_f = math.exp(-((dw / 24.0) ** 2))

    dp = dist_to_segment(x, y, PATH_A, PATH_B)
    path_f = 1.0 - smooth(dp / 5.0)

    h = dunes + hill - 4.5 * hollow_f
    h -= 0.5 * path_f * (1.0 - hill_f)
    return h, hill_f, hollow_f, path_f


def height(x, y):
    return fields(x, y)[0]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def make_material(name, rgb):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = 1.0
    return mat


def make_terrain():
    half = SIZE / 2
    step = SIZE / (RES - 1)
    verts = []
    splat = []
    mask = []
    for j in range(RES):
        for i in range(RES):
            x = -half + i * step
            y = -half + j * step
            h, hill_f, hollow_f, path_f = fields(x, y)
            verts.append((x, y, h))
            rock = smooth((hill_f - 0.35) / 0.4)
            grass = smooth((hollow_f - 0.25) / 0.5)
            dirt = path_f * (1.0 - rock)
            sand = max(0.0, 1.0 - rock - grass - dirt)
            s = sand + dirt + grass + rock
            splat.append((sand / s, dirt / s, grass / s, rock / s))
            walk = 0.0 if hill_f > 0.6 else 1.0
            water = 1.0 if hollow_f > 0.85 else 0.0
            mask.append((walk, grass, water, 0.0))
    faces = []
    for j in range(RES - 1):
        for i in range(RES - 1):
            a = j * RES + i
            faces.append((a, a + 1, a + RES + 1, a + RES))
    me = bpy.data.meshes.new("TERRAIN")
    me.from_pydata(verts, [], faces)
    me.update()
    for name, values in (("splat", splat), ("mask", mask)):
        attr = me.color_attributes.new(name=name, type="FLOAT_COLOR", domain="POINT")
        for k, v in enumerate(values):
            attr.data[k].color = v
    obj = bpy.data.objects.new("TERRAIN", me)
    bpy.context.scene.collection.objects.link(obj)
    obj["stage_size"] = [SIZE, SIZE]
    obj["stage_grid"] = [GRID, GRID]
    obj["stage_splat_grid"] = [SPLAT_GRID, SPLAT_GRID]
    return obj


def make_rock(name, loc, radius, squash, seed, mat, col):
    rnd = random.Random(seed)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
    for v in bm.verts:
        v.co *= 1.0 + (rnd.random() - 0.5) * 0.45
        v.co.z *= squash
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    obj = bpy.data.objects.new(name, me)
    obj.scale = (radius, radius * (0.8 + rnd.random() * 0.4), radius)
    obj.rotation_euler = (0, 0, rnd.random() * math.tau)
    obj.location = (loc[0], loc[1], height(*loc) + radius * squash * 0.35)
    col.objects.link(obj)
    return obj


def make_pillar(name, loc, mat, col):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=6, radius1=1.3, radius2=1.0, depth=8.0)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    obj = bpy.data.objects.new(name, me)
    obj.location = (loc[0], loc[1], height(*loc) + 3.6)
    col.objects.link(obj)
    return obj


def make_marker(name, loc, col, look_at=None, z_offset=0.0, **props):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = "ARROWS"
    obj.empty_display_size = 2.0
    obj.location = (loc[0], loc[1], (loc[2] if len(loc) > 2 else height(loc[0], loc[1])) + z_offset)
    if look_at is not None:
        d = Vector(look_at) - obj.location
        obj.rotation_mode = "QUATERNION"
        obj.rotation_quaternion = d.to_track_quat("Y", "Z")  # 로컬 +Y 가 앞, +Z 가 위
    for k, v in props.items():
        obj[k] = v
    col.objects.link(obj)
    return obj


def main():
    reset()
    noise.seed_set(7)
    make_terrain()
    props = make_collection("PROPS")
    markers = make_collection("MARKERS")

    rock_mat = make_material("rock", (0.36, 0.31, 0.27))
    stone_mat = make_material("stone_light", (0.72, 0.64, 0.52))
    rnd = random.Random(11)
    for k in range(5):
        a = rnd.random() * math.tau
        r = 30 + rnd.random() * 50
        loc = (math.cos(a) * r - 20, math.sin(a) * r - 20)
        make_rock(f"rock_{k}", loc, 1.5 + rnd.random() * 2.5, 0.7, 100 + k, rock_mat, props)
    make_pillar("pillar", (10.0, -5.0), stone_mat, props)

    path_start = (PATH_A[0] + 15.0, PATH_A[1] + 4.5)
    make_marker("spawn_player", path_start, markers)
    make_marker("act_test", (14.0, -5.0), markers, label="시험 기둥")
    center = (0.0, 0.0, height(0.0, 0.0) + 4.0)
    make_marker("cam_overview", (-115.0, -125.0, 62.0), markers, look_at=center)

    template = {
        "terrain": {
            "palette": {"sand": "#d8b98b", "dirt": "#a9805a", "grass": "#8d9c5e", "rock": "#8a7d72"},
            "jitter": 0.3,
            "seed": 7,
        },
        "sun": {"dir": [-0.45, -1.0, -0.35], "time": "afternoon"},
    }
    txt = bpy.data.texts.new("stage.json")
    txt.write(json.dumps(template, ensure_ascii=False, indent=2))

    os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(OUT))
    print(f"[make_test_dunes] saved {OUT}")


main()
