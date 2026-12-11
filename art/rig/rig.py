# The goblin's skeleton: bones placed from measured front/side views of art/models/goblin-60k.glb (centred at the
# origin, facing -Y, his left at +X), weights from distance to each bone, gated by body region so the head and ears
# move as a piece. Run: blender -b --python art/rig/rig.py -- <repo>   → art/rig/goblin-rigged.blend
import bpy, sys, math, mathutils
LID_OPEN = math.radians(-150)
from mathutils import Vector
from mathutils.geometry import intersect_point_line
repo = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=f'{repo}/art/models/goblin-60k.glb')
body = [o for o in bpy.data.objects if o.type == 'MESH'][0]; body.name = 'Goblin'

B = {  # name: (head, tail, parent)
    'root':   ((0, 0.02, -0.95), (0, 0.02, -0.75), None),
    'hips':   ((0, 0.02, -0.50), (0, 0.02, -0.25), 'root'),
    'spine':  ((0, 0.02, -0.25), (0, 0.02, 0.00), 'hips'),
    'neck':   ((0, 0.02, 0.00), (0, 0.00, 0.12), 'spine'),
    'head':   ((0, 0.00, 0.12), (0, 0.00, 0.90), 'neck'),
}
for s, x in (('L', 1), ('R', -1)):
    B |= {
        f'ear.{s}':     ((0.36*x, 0.05, 0.42), (0.76*x, 0.05, 0.48), 'head'),
        f'arm.{s}':     ((0.20*x, 0.06, -0.06), (0.42*x, 0.06, -0.27), 'spine'),
        f'forearm.{s}': ((0.42*x, 0.06, -0.27), (0.54*x, 0.04, -0.42), f'arm.{s}'),
        f'hand.{s}':    ((0.54*x, 0.04, -0.42), (0.68*x, 0.00, -0.55), f'forearm.{s}'),
        f'thigh.{s}':   ((0.13*x, 0.05, -0.50), (0.13*x, 0.05, -0.72), 'hips'),
        f'shin.{s}':    ((0.13*x, 0.05, -0.72), (0.15*x, 0.05, -0.86), f'thigh.{s}'),
        f'foot.{s}':    ((0.15*x, 0.05, -0.86), (0.17*x, -0.22, -0.92), f'shin.{s}'),
    }
arm = bpy.data.armatures.new('GoblinRig'); rig = bpy.data.objects.new('GoblinRig', arm)
bpy.context.scene.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
for n, (h, t, p) in B.items():
    e = arm.edit_bones.new(n); e.head, e.tail = Vector(h), Vector(t)
for n, (h, t, p) in B.items():
    if p: arm.edit_bones[n].parent = arm.edit_bones[p]; arm.edit_bones[n].use_connect = False
bpy.ops.object.mode_set(mode='OBJECT')

def allowed(v):
    """Which bones may move this vertex: by region, so nothing tears between the head and the body."""
    x, y, z = v
    if z > 0.12:
        if abs(x) > 0.33 and z < 0.62: return ['head', 'ear.L' if x > 0 else 'ear.R']
        return ['head']
    if z > 0.0: return ['neck', 'head', 'spine']
    if abs(x) > 0.2 and z > -0.62 and abs(x) > 0.2 + max(0, -z - 0.05) * 0.15:
        s = 'L' if x > 0 else 'R'; return [f'arm.{s}', f'forearm.{s}', f'hand.{s}', 'spine']
    if z < -0.52:
        s = 'L' if x > 0 else 'R'; return [f'thigh.{s}', f'shin.{s}', f'foot.{s}', 'hips']
    return ['spine', 'hips', 'neck']

groups = {n: body.vertex_groups.new(name=n) for n in B if n != 'root'}
for v in body.data.vertices:
    co = body.matrix_world @ v.co
    ws = []
    for n in allowed(co):
        h, t, _ = B[n]; h, t = Vector(h), Vector(t)
        p, f = intersect_point_line(co, h, t); f = min(max(f, 0), 1)
        d = (co - (h + (t - h) * f)).length + 0.02
        ws.append((1 / d ** 4, n))
    ws.sort(reverse=True); ws = ws[:2]; tot = sum(w for w, _ in ws)
    for w, n in ws: groups[n].add([v.index], w / tot, 'REPLACE')
body.parent = rig
mod = body.modifiers.new('Rig', 'ARMATURE'); mod.object = rig
# Soften the seams between bones.
bpy.context.view_layer.objects.active = body; body.select_set(True)
bpy.ops.object.mode_set(mode='WEIGHT_PAINT')
bpy.ops.object.vertex_group_smooth(group_select_mode='ALL', factor=0.5, repeat=4)
bpy.ops.object.mode_set(mode='OBJECT')
# Eyelids. His eyes are painted on the model, so he gets real lids: a skin-coloured half shell just over each eyeball
# (his eyes are nearly flat discs, their fronts at y ≈ -0.35, about 0.17 across; the lid is a flattened shell
# 0.175 wide that reaches y = -0.37), on a pivot at the eye's centre that
# hangs off the head bone. Pivot rotation X: 0 = closed, LID_OPEN = open (the shell tucked up and back, hidden).
import bmesh
skin = bpy.data.materials.new('Eyelid'); skin.use_nodes = True
bsdf = next(n for n in skin.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
bsdf.inputs['Base Color'].default_value = (0.16, 0.27, 0.025, 1); bsdf.inputs['Roughness'].default_value = 0.6
# The closed eye's crease: a dark, smiling arc across the lid, in the lid's own coordinates so it moves with it
# (z = 0.012 - 2.2 x², about 6 mm wide).
N, L = skin.node_tree.nodes, skin.node_tree.links
tc = N.new('ShaderNodeTexCoord'); sep = N.new('ShaderNodeSeparateXYZ'); L.new(tc.outputs['Object'], sep.inputs[0])
def op(kind, a, b=None, v=None):
    n = N.new('ShaderNodeMath'); n.operation = kind
    for i, x in enumerate((a, b)):
        if x is None: continue
        if isinstance(x, (int, float)): n.inputs[i].default_value = x
        else: L.new(x, n.inputs[i])
    return n.outputs[0]
x2 = op('MULTIPLY', sep.outputs['X'], sep.outputs['X'])
curve = op('SUBTRACT', 0.012, op('MULTIPLY', x2, 2.2))
dist = op('ABSOLUTE', op('SUBTRACT', sep.outputs['Z'], curve))
front = op('LESS_THAN', sep.outputs['Y'], -0.05)                       # only on the front of the lid
line = op("MULTIPLY", op("LESS_THAN", dist, 0.008), front)
mix = N.new('ShaderNodeMix'); mix.data_type = 'RGBA'
mix.inputs['A'].default_value = (0.16, 0.27, 0.025, 1); mix.inputs['B'].default_value = (0.03, 0.04, 0.01, 1)
L.new(line, mix.inputs['Factor']); L.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
# A holder on the head bone, kept aligned with the world: a bone's own axes run along it, so the lids' rotations are
# given in the holder's frame instead (X = the eye's left-right axis).
eyes = bpy.data.objects.new('eyes', None); bpy.context.scene.collection.objects.link(eyes)
eyes.parent = rig; eyes.parent_type = 'BONE'; eyes.parent_bone = 'head'
bpy.context.view_layer.update(); eyes.matrix_world = mathutils.Matrix.Identity(4)
for side, x in (('L', 0.148), ('R', -0.148)):
    pivot = bpy.data.objects.new(f'lid.{side}', None); bpy.context.scene.collection.objects.link(pivot)
    pivot.parent = eyes; pivot.location = (x, -0.22, 0.457)
    me = bpy.data.meshes.new(f'lid.{side}'); bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=32, radius=0.175)
    bmesh.ops.scale(bm, vec=(1, 0.15 / 0.175, 1), verts=bm.verts)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.y > 0.01], context='VERTS')
    bm.to_mesh(me); bm.free()
    for f in me.polygons: f.use_smooth = True
    lid = bpy.data.objects.new(f'lidmesh.{side}', me); bpy.context.scene.collection.objects.link(lid)
    me.materials.append(skin)
    lid.parent = pivot
    pivot.rotation_mode = 'XYZ'; pivot.rotation_euler = (LID_OPEN, 0, 0)
bpy.ops.wm.save_as_mainfile(filepath=f'{repo}/art/rig/goblin-rigged.blend')
print('INFO rigged', len(B), 'bones')
