# The goblin pet's looping clips, from art/rig/goblin-rigged.blend. Each loop starts and ends on the same pose, so
# it repeats without a jump. Renders PNG frames to <out>/<clip>/####.png (30 fps, transparent).
# Run: blender -b art/rig/goblin-rigged.blend --python art/rig/animate.py -- <out> [clip ...] [--size N]
import bpy, sys, math, os
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
args = sys.argv[sys.argv.index('--') + 1:]
out = args[0]; size = int(args[args.index('--size') + 1]) if '--size' in args else 320
frame = args[args.index('--frame') + 1] if '--frame' in args else 'body'   # body | head
skip = {args.index(f) + 1 for f in ('--size', '--frame') if f in args}
only = [a for i, a in enumerate(args[1:], 1) if not a.startswith('--') and i not in skip]
from clips import *  # sc, rig, P, FPS, lids, CLIPS …

# Light and camera: a slight three-quarter view of his head and chest, his own colours (Standard view transform).
sc.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
sc.render.resolution_x = sc.render.resolution_y = size; sc.render.film_transparent = True
sc.view_settings.view_transform = 'Standard'
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[1].default_value = 0.9
for e, rot in ((3.2, (50, 0, 25)), (1.3, (65, 0, -130)), (1.6, (100, 0, 170))):
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'SUN')); l.data.energy = e
    l.rotation_euler = [math.radians(a) for a in rot]; sc.collection.objects.link(l)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.lens = 85; a = math.radians(18); target = Vector((0, 0, 0.18))
cam.location = target + Vector((4.6 * math.sin(a), -4.6 * math.cos(a), 0.35))
if frame == 'head':      # his head and a little of his shoulders, for the header and small places (owner: "the head was better")
    # A wide frame (2:1): ears to ears, cut at the neck, so he peeks over the header's bottom line.
    sc.render.resolution_y = size // 2
    cam.data.type = 'ORTHO'; cam.data.ortho_scale = 2.0; a = math.radians(10); target = Vector((0, 0, 0.6))
    cam.location = target + Vector((5 * math.sin(a), -5 * math.cos(a), 0.4))
if frame == 'bust':      # waist up with room for a raised arm: his home at the top of the chat (owner: no floating head)
    sc.render.resolution_y = size * 3 // 4
    cam.data.type = 'ORTHO'; cam.data.ortho_scale = 2.6; a = math.radians(10); target = Vector((0, 0, 0.6))
    cam.location = target + Vector((5 * math.sin(a), -5 * math.cos(a), 0.4))
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()

for name, (pose, T) in CLIPS.items():
    if only and name not in only: continue
    n = round(T * FPS)
    for f in range(n):                       # frame n would equal frame 0: the loop closes on its own
        for pb in P: pb.rotation_euler = (0, 0, 0); pb.scale = (1, 1, 1)
        lids(0.0)
        pose(f / FPS, T); bpy.context.view_layer.update()
        sc.render.filepath = f'{out}/{name}/{f:04d}.png'; bpy.ops.render.render(write_still=True)
    print('INFO clip', name, n, 'frames')
