# A still of the goblin's head, front-on with a slight turn, for the answer avatar, the sidebar and the app icon.
# Run: blender -b art/rig/goblin-rigged.blend --python art/rig/head.py -- <out.png> [size]
import bpy, sys, math
from mathutils import Vector
args = sys.argv[sys.argv.index('--') + 1:]; out = args[0]; size = int(args[1]) if len(args) > 1 else 1024
sc = bpy.context.scene
P = bpy.data.objects['GoblinRig'].pose.bones
for pb in P: pb.rotation_mode = 'XYZ'
P['head'].rotation_euler = (math.radians(-4), math.radians(6), 0)
sc.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
sc.render.resolution_x = sc.render.resolution_y = size; sc.render.film_transparent = True
sc.view_settings.view_transform = 'Standard'
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[1].default_value = 0.9
for e, rot in ((3.2, (50, 0, 25)), (1.3, (65, 0, -130)), (1.6, (100, 0, 170))):
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'SUN')); l.data.energy = e
    l.rotation_euler = [math.radians(a) for a in rot]; sc.collection.objects.link(l)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = 1.62
a = math.radians(12); target = Vector((0, 0, 0.47))
cam.location = target + Vector((5 * math.sin(a), -5 * math.cos(a), 0.4))
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
sc.render.filepath = out; bpy.ops.render.render(write_still=True)
