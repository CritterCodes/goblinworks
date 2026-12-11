# Bolin's moves (docs/BOLIN.md): each a pose for time t, periodic in its length so it loops. Used by animate.py
# (renders PNG frames) and bake.py (named Blender Actions → bolin.glb). Run inside Blender with the rigged .blend.
import bpy, math
from mathutils import Vector
sc = bpy.context.scene; rig = bpy.data.objects['GoblinRig']; P = rig.pose.bones
for pb in P: pb.rotation_mode = 'XYZ'
FPS = 30; sc.render.fps = FPS
TAU = 2 * math.pi
r = math.radians

def wave(t, period, phase=0.0): return math.sin(TAU * (t / period + phase))
LID_OPEN = math.radians(-150)
def lids(closed, right=None):
    """0 = open, 1 = shut (the lids on pivots lid.L / lid.R, made by rig.py); `right` sets lid.R on its own (a wink)."""
    for s, c in (('L', closed), ('R', closed if right is None else right)):
        c = min(max(c, 0.0), 1.0)
        bpy.data.objects[f'lid.{s}'].rotation_euler = (LID_OPEN * (1 - c), 0, 0)
def blink(t, *times):
    """A quick blink (about a quarter of a second) at each time."""
    return max([min(1.0, 1.7 * bump(t, at, 0.13)) for at in times] + [0.0])

def bump(t, at, width):
    """0 → 1 → 0 around `at`, smooth (a short twitch)."""
    d = (t - at) / width
    return math.cos(d * math.pi / 2) ** 2 if abs(d) < 1 else 0.0

# Each clip: seconds, and a pose for time t (every motion is periodic in the clip's length, so it loops).
def idle(t, T):
    """Alive, not stiff (owner: "He feels like an animation"): a springy breathing bounce, a big lazy sway, floppy ears."""
    br = .5 - .5 * math.cos(TAU * 2 * t / T)                                                 # two breaths a loop
    P['root'].location = (0, 0, 0.012 * br)
    P['spine'].rotation_euler = (r(3) * wave(t, T), 0, r(4) * wave(t, T, .25))               # lazy sway
    P['neck'].rotation_euler = (r(3) * wave(t, T, .1), 0, -r(2) * wave(t, T, .25))
    P['head'].rotation_euler = (r(4) * wave(t, T / 2), r(8) * wave(t, T), r(9) * wave(t, T, .3))
    tw = bump(t, T * .62, .18)                                                               # an ear twitch
    P['ear.L'].rotation_euler = (0, 0, r(22) * tw + r(5) * wave(t, T / 2, .4))
    P['ear.R'].rotation_euler = (0, 0, -r(8) * tw - r(5) * wave(t, T / 2, .15))
    for s, k in (('L', 1), ('R', -1)):
        P[f'arm.{s}'].rotation_euler = (0, 0, k * r(6) * wave(t, T, .1))
        P[f'forearm.{s}'].rotation_euler = (0, 0, k * r(6) * wave(t, T, .2))
    lids(blink(t, 1.3, 3.25))

def thinking(t, T):
    """Puzzling it out: a big head tilt up and over, a bob, ears working, a focused squint."""
    up = .5 - .5 * math.cos(TAU * t / T)                                                    # looks up and back
    bob = .5 - .5 * math.cos(TAU * 2 * t / T)
    P['root'].location = (0, 0, 0.008 * bob)
    P['spine'].rotation_euler = (r(-4) * up, 0, r(6) * wave(t, T))
    P['neck'].rotation_euler = (r(-9) * up, 0, r(4) * wave(t, T, .2))
    P['head'].rotation_euler = (r(-16) * up + r(-3), r(20) * up + r(4), r(16) * wave(t, T, .15))
    P['ear.L'].rotation_euler = (0, 0, r(18) * bump(t, T * .3, .15) + r(18) * bump(t, T * .8, .15))
    P['ear.R'].rotation_euler = (0, 0, -r(18) * bump(t, T * .55, .15))
    for s, k in (('L', 1), ('R', -1)): P[f'arm.{s}'].rotation_euler = (0, 0, k * r(5) * wave(t, T))
    lids(max(0.35 * up, blink(t, 2.55)))                                                     # a focused squint, a blink

def talking(t, T):
    """Chatty: bouncing nods on the beat, a hand that talks along, ears flicking."""
    beat = T / 3                                                                             # three nods
    nod = .5 - .5 * math.cos(TAU * t / beat)
    P['root'].location = (0, 0, 0.012 * nod)
    P['spine'].rotation_euler = (r(3) * wave(t, beat), 0, r(5) * wave(t, T))
    P['neck'].rotation_euler = (r(5) * wave(t, beat, .1), 0, 0)
    P['head'].rotation_euler = (r(9) * wave(t, beat), r(9) * wave(t, T, .2), r(10) * wave(t, T))
    P['ear.L'].rotation_euler = (0, 0, r(10) * wave(t, beat, .3)); P['ear.R'].rotation_euler = (0, 0, -r(10) * wave(t, beat, .3))
    g = .5 - .5 * math.cos(TAU * t / T)                                                      # the hand talks along
    P['arm.R'].rotation_euler = (0, 0, r(28) * g)
    P['forearm.R'].rotation_euler = (0, 0, r(35) * g + r(10) * wave(t, beat))
    P['arm.L'].rotation_euler = (0, 0, -r(8) * g)
    lids(blink(t, 0.95))

def happy(t, T):
    hop = max(0.0, math.sin(TAU * t / (T / 2))) ** 2                                         # two little hops
    P['root'].location = (0, 0, 0.07 * hop)
    P['spine'].rotation_euler = (0, 0, r(4) * wave(t, T))
    P['head'].rotation_euler = (r(-6) * hop, r(8) * wave(t, T), 0)
    P['neck'].rotation_euler = (0, 0, 0)
    for s, k in (('L', 1), ('R', -1)):
        P[f'arm.{s}'].rotation_euler = (0, 0, -k * r(38) * hop)        # +Z lifts the right arm, -Z the left
        P[f'forearm.{s}'].rotation_euler = (0, 0, -k * r(20) * hop)
        P[f'ear.{s}'].rotation_euler = (0, 0, k * r(16) * hop)
    P['thigh.L'].rotation_euler = P['thigh.R'].rotation_euler = (r(-8) * hop, 0, 0)
    P['shin.L'].rotation_euler = P['shin.R'].rotation_euler = (r(14) * hop, 0, 0)
    lids(min(1.0, 1.6 * hop))                                                                # happy eyes, ^ ^

def asleep(t, T):
    breath = .5 - .5 * math.cos(TAU * t / T)                                                 # one slow breath
    P['spine'].rotation_euler = (r(4) + r(2) * breath, 0, 0)
    P['neck'].rotation_euler = (r(8) + r(2) * breath, 0, 0)
    P['head'].rotation_euler = (r(10) + r(3) * breath, r(8), r(4) * wave(t, T))
    for s, k in (('L', 1), ('R', -1)):
        P[f'ear.{s}'].rotation_euler = (0, 0, -k * (r(12) + r(3) * breath))                  # ears drooping
        P[f'arm.{s}'].rotation_euler = (0, 0, -k * r(4))
    P['root'].location = (0, 0, -0.01 * breath)
    lids(1.0)

def wink(t, T):
    """A sly wink: head tips toward the winking eye, its ear perks, a little lean; open at both ends."""
    w = bump(t, T * .5, T * .38)                                                             # the whole gesture
    shut = min(1.0, 1.8 * bump(t, T * .5, T * .2))                                           # the eye itself
    P['root'].location = (0, 0, 0)
    P['spine'].rotation_euler = (0, 0, r(-3) * w)
    P['neck'].rotation_euler = (0, 0, 0)
    P['head'].rotation_euler = (r(-3) * w, r(-10) * w, r(-6) * w)
    P['ear.R'].rotation_euler = (0, 0, -r(18) * w); P['ear.L'].rotation_euler = (0, 0, r(4) * w)
    for s, k in (('L', 1), ('R', -1)): P[f'arm.{s}'].rotation_euler = (0, 0, k * r(3) * w)
    lids(0.25 * shut, right=shut)                                                            # the other eye smiles a bit

def ease(x):
    """0 → 1, smooth."""
    x = min(max(x, 0.0), 1.0); return x * x * (3 - 2 * x)
def overshoot(x, k=1.7):
    """0 → 1 with a cartoon overshoot past 1 before it settles (ease-out-back)."""
    x = min(max(x, 0.0), 1.0) - 1; return 1 + (k + 1) * x ** 3 + k * x ** 2

def waving(t, T):
    """He needs you, cartoon style (owner: "leans way to the side … arm as high as he can … big dramatic waves"):
    a crouch to wind up, a throw into a big lean away from the arm (so the hand clears his big head; tested poses),
    three big wobbly waves with flapping ears, then a springy settle. Rest pose at both ends, so it loops."""
    u = t / T
    wind = math.sin(math.pi * min(u / .12, 1.0)) if u < .12 else 0.0                          # anticipation crouch
    up = overshoot((u - .1) / .14) if u < .8 else 1 - overshoot((u - .8) / .2, 1.2)          # throw out / settle back
    up = max(up, 0.0) if u >= .1 else 0.0
    wv = math.sin(TAU * 3 * ease((u - .24) / .56)) if .24 < u < .8 else 0.0                  # three big waves
    P['root'].location = (0, 0, -0.035 * wind + 0.03 * up * abs(wv))                         # squash, then bounce
    P['spine'].rotation_euler = (r(6) * wind, 0, r(10) * wind - r(25) * up + r(5) * wv * up)  # lean away, wobbling
    P['neck'].rotation_euler = (0, 0, 0)
    P['head'].rotation_euler = (r(-6) * up, r(6) * up, r(9) * wv * up)                       # head bobs with each wave
    P['arm.R'].rotation_euler = (r(20) * up, r(45) * up, r(100) * up + r(10) * wv * up)   # twisted: palm to camera                                # as high as he can
    P['forearm.R'].rotation_euler = (0, r(30) * up, r(10) * up + r(26) * wv * up)
    k = 1 + 0.65 * up                                                                        # rubber-hose stretch: his arms are
    P['arm.R'].scale = (1 / k ** .5, k, 1 / k ** .5)                                         # too short to clear his big head                     # big arcs at the elbow
    P['arm.L'].rotation_euler = (0, 0, -r(14) * up)                                          # the other arm swings out
    P['forearm.L'].rotation_euler = (0, 0, -r(10) * up)
    P['ear.R'].rotation_euler = (0, 0, -r(22) * up * (0.6 + 0.4 * wv))                       # ears flap
    P['ear.L'].rotation_euler = (0, 0, r(22) * up * (0.6 - 0.4 * wv))
    lids(blink(t, T * .06) + max(0.0, 0.5 * wind))                                           # squint on the wind-up

CLIPS = {'idle': (idle, 4.0), 'thinking': (thinking, 3.0), 'talking': (talking, 1.6), 'happy': (happy, 1.6), 'asleep': (asleep, 4.0), 'wink': (wink, 1.6), 'wave': (waving, 2.6)}
