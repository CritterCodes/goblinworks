# Bake Bolin's moves (clips.py) into named Blender Actions and export them as named clips in one GLB (DECISIONS 32:
# "store the animations as named Blender Actions and export them as named GLB animation clips").
# Two layers (docs/BOLIN.md): body Actions move the body bones only; face Actions (face_*) move only the eyelid bones,
# so the app can play a body clip and a face clip together (blink while working, wink while waving). Each clip carries
# only the bones it keys (no sampling of the rest), or a face clip would also pin the body to its rest pose.
# Run: blender -b art/rig/goblin-rigged.blend --python art/rig/bake.py -- <out.glb> [--blend <out.blend>]
import bpy, sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
args = sys.argv[sys.argv.index('--') + 1:]
out = args[0]
from clips import *  # sc, rig, P, FPS, lids, blink, bump, CLIPS, LID_OPEN …

# 1. Each eyelid gets a bone (child of the head), so the face is part of the armature and its own Actions.
#    The bone points straight up, so a turn about its X axis is a turn about the world's X axis, as the lids'
#    pivots (world-aligned) turn. The lid keeps its open angle; the bone shuts it by turning -LID_OPEN.
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
eb = rig.data.edit_bones
for s in 'LR':
    lid = bpy.data.objects[f'lid.{s}']
    b = eb.new(f'lidbone.{s}'); b.head = rig.matrix_world.inverted() @ lid.matrix_world.translation
    b.tail = b.head + Vector((0, 0, 0.05)); b.roll = 0; b.parent = eb['head']; b.use_deform = False
bpy.ops.object.mode_set(mode='OBJECT')
for s in 'LR':
    lid = bpy.data.objects[f'lid.{s}']
    lid.rotation_euler = (LID_OPEN, 0, 0); bpy.context.view_layer.update()
    world = lid.matrix_world.copy()
    lid.parent = rig; lid.parent_type = 'BONE'; lid.parent_bone = f'lidbone.{s}'
    bpy.context.view_layer.update(); lid.matrix_world = world
P = rig.pose.bones
for pb in P: pb.rotation_mode = 'XYZ'
LIDS = {'lidbone.L', 'lidbone.R'}

def lids_by_bone(closed, right=None):
    """The same as clips.lids, on the new bones (0 open, 1 shut)."""
    for s, c in (('L', closed), ('R', closed if right is None else right)):
        P[f'lidbone.{s}'].rotation_euler = (-LID_OPEN * min(max(c, 0.0), 1.0), 0, 0)

# 2. Face clips: the eyelid layer alone.
def face_blink(t, T): lids_by_bone(blink(t, T * .5))
def face_double_blink(t, T): lids_by_bone(blink(t, T * .35, T * .62))
def face_wink_right(t, T): s = min(1.0, 1.8 * bump(t, T * .5, T * .2)); lids_by_bone(.25 * s, right=s)
def face_wink_left(t, T): s = min(1.0, 1.8 * bump(t, T * .5, T * .2)); lids_by_bone(s, right=.25 * s)
def face_focused(t, T): lids_by_bone(.35)
def face_happy(t, T): lids_by_bone(1.0)          # ^ ^ (the crease shows on closed lids)
def face_sleepy(t, T): lids_by_bone(.6 + .1 * math.sin(2 * math.pi * t / T))
def face_asleep(t, T): lids_by_bone(1.0)
def face_open(t, T): lids_by_bone(0.0)
FACES = {'face_blink': (face_blink, 0.5), 'face_double_blink': (face_double_blink, 0.7), 'face_wink_right': (face_wink_right, 1.0),
         'face_wink_left': (face_wink_left, 1.0), 'face_focused': (face_focused, 1.0), 'face_happy': (face_happy, 1.0),
         'face_sleepy': (face_sleepy, 3.0), 'face_asleep': (face_asleep, 1.0), 'face_open': (face_open, 1.0)}

# clips.lids moves the lid objects; while baking the body, send it nowhere (the face layer owns the lids).
import clips; clips.lids = lambda *a, **k: None

def bake(name, pose, T, bones):
    """Key every frame of pose into a new Action called name, on the given bones only; frame n = frame 0, so it loops."""
    act = bpy.data.actions.new(name); act.use_fake_user = True
    rig.animation_data_create(); rig.animation_data.action = act
    n = round(T * FPS)
    for f in range(n + 1):
        for pb in P: pb.rotation_euler = (0, 0, 0); pb.scale = (1, 1, 1); pb.location = (0, 0, 0)
        pose((f % n) / FPS, T); bpy.context.view_layer.update()
        for pb in P:
            if pb.name not in bones: continue
            pb.keyframe_insert('rotation_euler', frame=f + 1)
            if pb.name == 'root': pb.keyframe_insert('location', frame=f + 1)
            if pb.name.startswith(('arm.', 'forearm.')): pb.keyframe_insert('scale', frame=f + 1)
    act.frame_range = (1, n + 1)
    track = rig.animation_data.nla_tracks.new(); track.name = name
    track.strips.new(name, 1, act); rig.animation_data.action = None
    print('INFO baked', name, n, 'frames')

body = {pb.name for pb in P} - LIDS
for name, (pose, T) in CLIPS.items(): bake(name, pose, T, body)
for name, (pose, T) in FACES.items(): bake(name, pose, T, LIDS)
for pb in P: pb.rotation_euler = (0, 0, 0); pb.scale = (1, 1, 1); pb.location = (0, 0, 0)
lids_by_bone(0.0)

# 3. The lids' look (skin green with a smiling crease) is drawn by nodes, which a GLB can't carry: bake it into a small
#    texture on the lid's UVs and give the lids a plain textured material (otherwise they export white).
shells = [next(c for c in bpy.data.objects[f'lid.{s}'].children_recursive if c.type == 'MESH') for s in 'LR']
for shell in shells:          # the two shells are the same shape: the same UVs, so one texture serves both
    if shell.data.uv_layers: continue
    for o in bpy.context.selected_objects: o.select_set(False)
    bpy.context.view_layer.objects.active = shell; shell.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(island_margin=0.02); bpy.ops.object.mode_set(mode='OBJECT')
lid = shells[0]
skin = lid.active_material
img = bpy.data.images.new('eyelid', 256, 256)
node = skin.node_tree.nodes.new('ShaderNodeTexImage'); node.image = img
skin.node_tree.nodes.active = node
sc.render.engine = 'CYCLES'; sc.cycles.samples = 16
for o in bpy.context.selected_objects: o.select_set(False)
bpy.context.view_layer.objects.active = lid; lid.select_set(True)
bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, margin=4)
img.pack()
N, L = skin.node_tree.nodes, skin.node_tree.links
for n in [n for n in N if n.type not in ('BSDF_PRINCIPLED', 'OUTPUT_MATERIAL', 'TEX_IMAGE')]: N.remove(n)
bsdf = next(n for n in N if n.type == 'BSDF_PRINCIPLED')
L.new(node.outputs['Color'], bsdf.inputs['Base Color'])
print('INFO baked the eyelid texture')

if '--blend' in args: bpy.ops.wm.save_as_mainfile(filepath=args[args.index('--blend') + 1], copy=True)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_animations=True, export_animation_mode='NLA_TRACKS',
                          export_force_sampling=False, export_optimize_animation_keep_anim_armature=False, export_frame_range=False, export_skins=True, export_apply=False,
                          export_cameras=False, export_lights=False)
print('INFO wrote', out, os.path.getsize(out) // 1024, 'KB')
