package dev.crittercodes.goblinworks.voice

import android.content.Context
import android.view.Choreographer
import android.view.TextureView
import android.view.View
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import com.google.android.filament.ColorGrading
import com.google.android.filament.IndirectLight
import com.google.android.filament.Renderer
import com.google.android.filament.ToneMapper
import com.google.android.filament.android.UiHelper
import com.google.android.filament.utils.Manipulator
import com.google.android.filament.utils.ModelViewer
import com.google.android.filament.utils.Utils
import dev.crittercodes.goblinworks.voice.core.Bolin
import java.nio.ByteBuffer

/**
 * Bolin, live in 3D (DECISIONS 32): bolin.glb's named clips played with Filament, two layers at once (a body clip and a
 * face clip), crossfading when the clip changes. Draws only while on screen, at most 30 frames a second.
 */
class BolinScene(context: Context) : Choreographer.FrameCallback {
    companion object { init { Utils.init() } }

    val view = TextureView(context).apply { isOpaque = false }
    private val viewer: ModelViewer
    private val clips = HashMap<String, Int>()
    private val rest = HashMap<Int, FloatArray>()     // each node's rest transform, put back before every frame
    private var body = "idle"; private var bodyStart = 0L
    private var face = "face_blink"; private var faceStart = 0L
    private var previous: Pair<String, Long>? = null; private var fadeStart = 0L
    private var reaction: String? = null; private var reactionStart = 0L
    private var lastFrame = 0L
    var onFirstFrame: (() -> Unit)? = null
    private var firstDrawn = 0L
    private var running = false
    private var gone = false                          // ModelViewer frees everything when the view leaves the screen

    init {
        val ui = UiHelper(UiHelper.ContextErrorPolicy.DONT_CHECK).apply { isOpaque = false }
        // His bust, as art/rig/animate.py frames it (Blender's Z-up → glTF's Y-up): looking at his chest and head
        // from a little to his left and above.
        val manipulator = Manipulator.Builder()
            .targetPosition(0f, 0.6f, 0f).orbitHomePosition(0.87f, 1.0f, 4.92f).upVector(0f, 1f, 0f)
            .viewport(1, 1).build(Manipulator.Mode.ORBIT)
        // Vulkan where the phone has it: OpenGL's 256-vector uniform limit (many phone GPUs, and the emulator) is too
        // small for the skinned glTF shader. OpenGL otherwise.
        val engine = runCatching { com.google.android.filament.Engine.create(com.google.android.filament.Engine.Backend.VULKAN) }.getOrNull()
            ?: com.google.android.filament.Engine.create()
        viewer = ModelViewer(view, engine = engine, uiHelper = ui, manipulator = manipulator)
        viewer.cameraFocalLength = 62f
        viewer.autoPlayAnimations = false                 // we play the clips ourselves, two layers at once
        viewer.renderer.clearOptions = Renderer.ClearOptions().apply { clear = true; clearColor = doubleArrayOf(0.0, 0.0, 0.0, 0.0) }
        viewer.view.blendMode = com.google.android.filament.View.BlendMode.TRANSLUCENT
        // His own colours, as rendered in Blender with the Standard transform: no filmic tone curve.
        viewer.view.colorGrading = ColorGrading.Builder().toneMapper(ToneMapper.Linear()).build(viewer.engine)
        viewer.scene.indirectLight = IndirectLight.Builder()
            .irradiance(1, floatArrayOf(0.9f, 0.9f, 0.9f)).intensity(28_000f).build(viewer.engine)
        val bytes = context.assets.open("bolin.glb").use { it.readBytes() }
        viewer.loadModelGlb(ByteBuffer.allocateDirect(bytes.size).apply { put(bytes); rewind() })
        val animator = viewer.animator!!
        for (i in 0 until animator.animationCount) clips[animator.getAnimationName(i)] = i
        val tm = viewer.engine.transformManager
        for (e in viewer.asset!!.entities) {
            val ti = tm.getInstance(e); if (ti == 0) continue
            rest[e] = FloatArray(16).also { tm.getTransform(ti, it) }
        }
        view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) { start() }
            // Leaving the screen normally (no crash): the guard's mark can go even if no frame was drawn yet.
            override fun onViewDetachedFromWindow(v: View) { stop(); gone = true; onFirstFrame?.let { onFirstFrame = null; it() } }
        })
    }

    val have: Set<String> get() = clips.keys

    /** What he should be doing now (Bolin.pose); clips he doesn't have yet fall back (Bolin.playable). */
    fun show(pose: Bolin.Pose) {
        val b = Bolin.playable(pose.body, have)
        val now = System.nanoTime()
        if (b != body) { previous = body to bodyStart; fadeStart = now; body = b; bodyStart = now }
        if (pose.face != face && pose.face in clips) { face = pose.face; faceStart = now }
    }

    /** A one-off move on top (a hop when tapped), then back to what he was doing. */
    fun react(clip: String) {
        if (clip !in clips) return
        previous = body to bodyStart; fadeStart = System.nanoTime()
        reaction = clip; reactionStart = System.nanoTime()
    }

    private fun start() { if (!running && !gone) { running = true; Choreographer.getInstance().postFrameCallback(this) } }
    private fun stop() { running = false; Choreographer.getInstance().removeFrameCallback(this) }

    override fun doFrame(frameTimeNanos: Long) {
        if (!running || gone) return
        Choreographer.getInstance().postFrameCallback(this)
        if (frameTimeNanos - lastFrame < 33_000_000L) return       // 30 fps is plenty, and kind to the battery
        lastFrame = frameTimeNanos
        val animator = viewer.animator ?: return
        val tm = viewer.engine.transformManager
        for ((e, m) in rest) tm.setTransform(tm.getInstance(e), m)
        fun loop(name: String, since: Long): Float {
            val i = clips[name] ?: return 0f
            val d = animator.getAnimationDuration(i).coerceAtLeast(0.01f)
            return ((frameTimeNanos - since) / 1e9f) % d
        }
        // The body: a reaction once through, else the current clip; crossfaded from the last one for 0.3 s.
        val r = reaction
        if (r != null) {
            val i = clips.getValue(r); val t = (frameTimeNanos - reactionStart) / 1e9f
            if (t >= animator.getAnimationDuration(i)) { reaction = null; previous = r to reactionStart; fadeStart = frameTimeNanos; bodyStart = frameTimeNanos }
            else animator.applyAnimation(i, t)
        }
        if (reaction == null) animator.applyAnimation(clips.getValue(body), loop(body, bodyStart))
        previous?.let { (name, since) ->
            val k = (frameTimeNanos - fadeStart) / 300_000_000f
            if (k >= 1f) previous = null
            else clips[name]?.let { animator.applyCrossFade(it, loop(name, since), 1f - k) }
        }
        // The face on top: it moves only his eyelids.
        clips[face]?.let { animator.applyAnimation(it, loop(face, faceStart)) }
        animator.updateBoneMatrices()
        if (viewer.render(frameTimeNanos)) {
            if (firstDrawn == 0L) firstDrawn = frameTimeNanos
            // Shaders compile a moment after the first frames: only five seconds of drawing count as "he works here".
            if (frameTimeNanos - firstDrawn > 5_000_000_000L) onFirstFrame?.let { onFirstFrame = null; it() }
        }
    }
}

/** Bolin in a Compose layout: give him a pose; a tap, or a new value of hops, makes him hop. */
@Composable
fun BolinView(pose: Bolin.Pose, modifier: Modifier = Modifier, hops: Int = 0, onTap: () -> Unit = {}) {
    val context = LocalContext.current
    // A crash guard (the chat is the first page: a crash here would also stop the app's own updater): a mark is set
    // before Bolin starts and cleared after his first frame. Found set at the next start, 3D stays off: his picture.
    val prefs = remember { context.getSharedPreferences("bolin", Context.MODE_PRIVATE) }
    val scene = remember {
        if (prefs.getBoolean("starting", false)) null
        else {
            prefs.edit().putBoolean("starting", true).commit()
            runCatching { BolinScene(context) }.getOrNull()?.also { it.onFirstFrame = { prefs.edit().putBoolean("starting", false).apply() } }
        }
    }
    if (scene == null) {
        androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(R.drawable.goblin_head), "Bolin",
            modifier.clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { onTap() })
        return
    }
    LaunchedEffect(pose) { scene.show(pose) }
    LaunchedEffect(hops) { if (hops > 0) scene.react("happy") }   // a turn ended: a happy hop
    AndroidView(factory = { scene.view },
        modifier = modifier.clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {
            scene.react("happy"); onTap()
        })
}
