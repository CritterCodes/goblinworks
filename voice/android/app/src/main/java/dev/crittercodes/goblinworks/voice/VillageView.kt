package dev.crittercodes.goblinworks.voice

import android.annotation.SuppressLint
import android.graphics.Color as AndroidColor
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import dev.crittercodes.goblinworks.voice.core.Village

/*
 * The goblin village as the world (DECISIONS 83, app 0.30.0): the page in assets/village, in a WebView behind
 * Chat · Bolin · Ops. The page holds no token and makes no network call (network loads are blocked here as well): the
 * app hands it its bundle and the hub's events through [VillageHost] (evaluateJavascript), and a tap comes back through
 * the one bridge method, `GoblinBridge.tap(json)`. If the WebView can't be made (no WebView on the phone, one being
 * updated), the page fails to load or its renderer dies, [VillageWorld] says so (onFailed) and the drawn world
 * (WorldView.kt) shows instead.
 */

/** The app's side of the page: what it was last handed, whether it may move, and the one way calls reach it. */
class VillageHost {
    private var web: WebView? = null
    private var ready = false
    private var bundle: String? = null
    private var sent: String? = null
    private var running = false

    /** The app's bundle (Village.bundle); sent only when it changed, since a snapshot clears the events in flight. */
    fun bundle(json: String) { bundle = json; flush() }

    /** New hub events (the `events` array of GET /events), shown as they come; none while the world is paused. */
    fun events(json: String) { val w = web ?: return; if (ready && running) w.evaluateJavascript(Village.eventsCall(json), null) }

    /** Moving or still: still (no frames drawn) while a sheet covers the world, the app is away or the screen is off. */
    fun running(on: Boolean) {
        running = on
        val w = web ?: return
        if (on) w.onResume() else w.onPause()
        if (ready) w.evaluateJavascript(Village.runningCall(on), null)
    }

    internal fun attach(w: WebView) { web = w; ready = false; sent = null }
    internal fun detach(w: WebView) { if (web === w) { web = null; ready = false; sent = null } }
    internal fun loaded() { ready = true; web?.evaluateJavascript(Village.runningCall(running), null); flush() }

    private fun flush() {
        val w = web ?: return
        val b = bundle ?: return
        if (!ready || b == sent) return
        sent = b
        w.evaluateJavascript(Village.hubCall(b), null)
    }
}

/** The page's one way back: a tap's card as JSON. Called on the WebView's own thread: handed to the main thread. */
private class Bridge(private val onTap: (String) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    @JavascriptInterface
    fun tap(json: String?) {
        if (json == null || json.length > 2_000) return
        main.post { onTap(json) }
    }
}

/**
 * The village, filling [modifier]. [onTap]: a tap's card (Village.tap reads it); [onFailed]: it can't show here — the
 * caller shows the drawn world instead (and need not try again this run).
 */
/** The page's console errors this run, and whether its one check was sent (CrashCapture.note → the hub's crash list). */
private val console = java.util.Collections.synchronizedList(mutableListOf<String>())
private var diagSent = false
private fun note(ctx: android.content.Context, text: String) = CrashCapture.note(ctx, "village", text)

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun VillageWorld(host: VillageHost, onTap: (String) -> Unit, onFailed: () -> Unit, modifier: Modifier = Modifier) {
    val tap by rememberUpdatedState(onTap)
    val failed by rememberUpdatedState(onFailed)
    AndroidView(modifier = modifier, factory = { ctx ->
        val w = try { WebView(ctx) } catch (e: Throwable) {
            // no WebView on this phone (or one being updated): the drawn world instead
            Log.w("Village", "no WebView: ${e.message}")
            Handler(Looper.getMainLooper()).post { failed() }
            return@AndroidView View(ctx)
        }
        w.setBackgroundColor(AndroidColor.parseColor("#526D40"))
        w.isVerticalScrollBarEnabled = false; w.isHorizontalScrollBarEnabled = false
        w.overScrollMode = View.OVER_SCROLL_NEVER
        w.settings.apply {
            javaScriptEnabled = true
            // the page is the app's own asset: it reads nothing else and reaches nothing
            blockNetworkLoads = true
            allowFileAccess = false
            allowContentAccess = false
            domStorageEnabled = false
            databaseEnabled = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            setSupportZoom(false)
            builtInZoomControls = false
            mediaPlaybackRequiresUserGesture = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            safeBrowsingEnabled = false   // nothing to check: no address but the app's own page is ever loaded
        }
        w.addJavascriptInterface(Bridge { tap(it) }, Village.BRIDGE)
        w.webChromeClient = object : android.webkit.WebChromeClient() {
            override fun onConsoleMessage(m: android.webkit.ConsoleMessage): Boolean {
                if (m.messageLevel() == android.webkit.ConsoleMessage.MessageLevel.ERROR && console.size < 10)
                    console.add("${m.message().take(300)} @${m.sourceId().substringAfterLast('/')}:${m.lineNumber()}")
                return true
            }
        }
        w.webViewClient = object : WebViewClient() {
            // never navigate away from the village: a link or a redirect is refused
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true
            override fun onPageFinished(view: WebView, url: String?) {
                view.evaluateJavascript(Village.READY_CHECK) { ok -> if (ok == "true") host.loaded() else { note(ctx, "ready check: $ok; console: $console"); failed() } }
                // once a run, 6 s on: what the page sees (sizes, frames drawn, errors), on the hub's crash list
                if (!diagSent) { diagSent = true; view.postDelayed({ view.evaluateJavascript(Village.DIAG) { d -> note(ctx, "village check: $d; console: $console") } }, 6_000) }
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) failed()
            }
            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
                if (request.isForMainFrame) failed()
            }
            // the renderer died (killed for memory, or crashed): the app goes on with the drawn world
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                host.detach(view)
                failed()
                return true
            }
        }
        host.attach(w)
        w.loadUrl(Village.URL)
        w
    }, onRelease = { v ->
        (v as? WebView)?.let { host.detach(it); it.removeJavascriptInterface(Village.BRIDGE); it.destroy() }
    })
}
