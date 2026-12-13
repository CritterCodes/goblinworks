package dev.crittercodes.goblinworks.voice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent

object Notifications {
    const val SERVICE_ID = 1
    private const val SERVICE_CHANNEL = "service"
    private const val MESSAGE_CHANNEL = "messages"
    /** Answers while quiet: shown, without sound or a pop-up. */
    private const val QUIET_CHANNEL = "messages-quiet"
    /** On the intent that opens the app: the session to show. */
    const val EXTRA_SESSION = "session"
    /**
     * A request code per session, so one session's buttons never overwrite another's (no hash collisions), kept in
     * the app's preferences so they stay the same across restarts.
     */
    @Synchronized
    private fun codeOf(context: Context, session: String?): Int {
        val p = context.getSharedPreferences("notification-codes", Context.MODE_PRIVATE)
        val key = "s:" + (session ?: "")
        p.getInt(key, 0).let { if (it > 0) return it }
        val next = p.getInt("next", 1)
        p.edit().putInt(key, next).putInt("next", next + 1).apply()
        return next
    }

    fun channels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(SERVICE_CHANNEL, "Listening for taps", NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(NotificationChannel(MESSAGE_CHANNEL, "Messages from Claude", NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel(QUIET_CHANNEL, "Messages from Claude while quiet", NotificationManager.IMPORTANCE_LOW))
    }

    private fun openApp(context: Context) = PendingIntent.getActivity(
        context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE,
    )

    private fun toService(context: Context, code: Int, action: String) = PendingIntent.getService(
        context, code, Intent(context, VoiceService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE,
    )

    /** What the service's notification shows. */
    data class ServiceView(val text: String, val inCall: Boolean = false, val quiet: Boolean = false, val speaking: Boolean = false,
                           val refused: Boolean = false)

    /** The app's Settings, where he pairs again (the hub refused this phone's key). */
    private fun pairIntent(context: Context) = PendingIntent.getActivity(
        context, 7, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(EXTRA_OPEN, "settings"),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /**
     * The controls on the service's notification: Talk (Stop while Claude speaks), End call (in a call), Quiet, Exit;
     * Pair first when the hub refused this phone's key (nothing else works until then).
     */
    private fun serviceActions(context: Context, v: ServiceView): List<Notification.Action> = buildList {
        if (v.refused) {
            add(Notification.Action.Builder(null, "Pair", pairIntent(context)).build())
            add(Notification.Action.Builder(null, "Exit", toService(context, 1, VoiceService.ACTION_STOP)).build())
            return@buildList
        }
        add(Notification.Action.Builder(null, if (v.speaking) "Stop" else "Talk", toService(context, 2, VoiceService.ACTION_TAP)).build())
        if (v.inCall) add(Notification.Action.Builder(null, "End call", toService(context, 3, VoiceService.ACTION_END_CALL)).build())
        add(Notification.Action.Builder(null, if (v.quiet) "Quiet off" else "Quiet", toService(context, 4, VoiceService.ACTION_QUIET)).build())
        add(Notification.Action.Builder(null, "Exit", toService(context, 1, VoiceService.ACTION_STOP)).build())
    }

    fun service(context: Context, v: ServiceView): Notification =
        Notification.Builder(context, SERVICE_CHANNEL)
            .setContentTitle(if (v.quiet) "Goblinworks Voice · Quiet" else "Goblinworks Voice")
            .setContentText(v.text)
            .setSmallIcon(R.drawable.ic_mic)
            .setContentIntent(openApp(context))
            .setActions(*serviceActions(context, v).toTypedArray())
            .setOngoing(true)
            .build()

    fun updateService(context: Context, v: ServiceView) = safely("service") {
        context.getSystemService(NotificationManager::class.java).notify(SERVICE_ID, service(context, v))
    }

    // ---- answers: one conversation per session (IDEAS 8, 2026-12-11) ----

    /** The RemoteInput key of an answer's Reply action. */
    const val KEY_REPLY = "reply"
    /** To the receiver: the session's answers were read (Mark as read, for Android Auto) or swiped away. */
    const val ACTION_SEEN = "dev.crittercodes.goblinworks.voice.SEEN"
    /** To the receiver: Reply, his words in RemoteInput KEY_REPLY. */
    const val ACTION_REPLY = "dev.crittercodes.goblinworks.voice.REPLY"
    /** Answers and prompts are told apart by tag, so their ids (hashes of the session) never meet (review 1). */
    private const val ANSWER_TAG = "answer"
    private const val PROMPT_TAG = "prompt"
    /** On the intent that opens the app: a page to show ("settings", from the Pair button). */
    const val EXTRA_OPEN = "open"

    /** The recent lines of each session's answer notification; guarded by this object's lock (service and backup check). */
    private val threads = dev.crittercodes.goblinworks.voice.core.NotifyThreads()
    /** What each session's notification last showed: its Play answer, Remote Control link and quiet, for a re-post. */
    private data class Shown(val rcUrl: String?, val seq: Long, val play: Boolean, val quiet: Boolean)
    private val shown = HashMap<String, Shown>()
    private val pushedShortcuts = HashSet<String>()

    private val claude: android.app.Person = android.app.Person.Builder().setName("Claude").setKey("claude").setImportant(true).build()
    private val me: android.app.Person = android.app.Person.Builder().setName("You").setKey("me").build()

    private fun answerId(session: String?) = 2000 + ((session ?: "").hashCode() and 0xffff)

    /**
     * Claude answered in a session: one notification per session, a conversation with Claude titled with the session's
     * name, its recent answers (and his replies) kept together until he opens or hears that session. A tap opens
     * Goblinworks on it (DECISIONS 56); Reply sends typed words to that session; Play reads the answer aloud (`play`
     * and `seq` > 0: the service is running); "Open in Claude" when its Remote Control link is known. `quiet`: no
     * sound, no pop-up.
     */
    @Synchronized
    fun answer(context: Context, session: String?, speak: String, text: String, rcUrl: String?, seq: Long = 0,
               quiet: Boolean = false, play: Boolean = true) {
        if (!Settings(context).notifyAnswers) return
        threads.add(session, dev.crittercodes.goblinworks.voice.core.NotifyThreads.Line(
            true, dev.crittercodes.goblinworks.voice.core.NotifyThreads.answerText(speak, text), System.currentTimeMillis(), seq))
        val s = Shown(rcUrl ?: shown[session ?: ""]?.rcUrl, seq, play && seq > 0, quiet)
        shown[session ?: ""] = s
        postAnswers(context, session, s, alert = true)
    }

    /**
     * He replied from the notification: his words join the conversation, saying where they are (sent, held, not sent),
     * and the notification is posted again, which also ends the system's "sending" spinner. Silent. Blank: the spinner only.
     */
    @Synchronized
    fun replied(context: Context, session: String, id: String, text: String, r: dev.crittercodes.goblinworks.voice.core.NotifyThreads.Reply) {
        val s = shown[session] ?: Shown(null, 0, false, true)
        if (text.isNotBlank()) threads.add(session, dev.crittercodes.goblinworks.voice.core.NotifyThreads.Line(
            false, dev.crittercodes.goblinworks.voice.core.NotifyThreads.replyText(text, r, session), System.currentTimeMillis(), id = id))
        postAnswers(context, session, s, alert = false)
    }

    /** A held reply went, or never will: its line says so, if it is still shown. Silent. */
    @Synchronized
    fun replyNow(context: Context, session: String, id: String, text: String, r: dev.crittercodes.goblinworks.voice.core.NotifyThreads.Reply) {
        if (!threads.update(session, id, dev.crittercodes.goblinworks.voice.core.NotifyThreads.replyText(text, r, session))) return
        postAnswers(context, session, shown[session] ?: Shown(null, 0, false, true), alert = false)
    }

    /** He opened or heard the session: its answers' notification goes, and its conversation starts again. */
    @Synchronized
    fun seen(context: Context, session: String?) {
        threads.clear(session); shown.remove(session ?: "")
        context.getSystemService(NotificationManager::class.java).cancel(ANSWER_TAG, answerId(session))
    }

    /** The notification was swiped away: forget its lines (nothing to cancel). */
    @Synchronized
    fun dismissed(session: String?) { threads.clear(session); shown.remove(session ?: "") }

    /**
     * A notification Android won't take (a bad style, a shortcut it refuses, the system's own limits) must never take
     * the app down with it (2026-12-11): it is skipped, said in the log.
     */
    private fun safely(what: String, f: () -> Unit) {
        try { f() } catch (e: Exception) { android.util.Log.w("goblinworks", "notification ($what) not shown", e) }
    }

    private fun postAnswers(context: Context, session: String?, s: Shown, alert: Boolean) = safely("answer") { postAnswersNow(context, session, s, alert) }

    private fun postAnswersNow(context: Context, session: String?, s: Shown, alert: Boolean) {
        val lines = threads.lines(session)
        if (lines.isEmpty()) { context.getSystemService(NotificationManager::class.java).cancel(ANSWER_TAG, answerId(session)); return }
        val code = codeOf(context, session) % 4_000
        val tap = PendingIntent.getActivity(context, 100 + code,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(EXTRA_SESSION, session),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val inClaude = s.rcUrl?.let { PendingIntent.getActivity(context, 5000 + code,
            Intent(Intent.ACTION_VIEW, android.net.Uri.parse(it)), PendingIntent.FLAG_IMMUTABLE) }
        val style = Notification.MessagingStyle(me)
            .setConversationTitle(session ?: "Goblinworks")
            .setGroupConversation(false)
        for (l in lines) style.addMessage(Notification.MessagingStyle.Message(l.text, l.at, if (l.fromClaude) claude else null))
        val n = Notification.Builder(context, if (s.quiet) QUIET_CHANNEL else MESSAGE_CHANNEL)
            .setContentTitle(if (session != null) "Claude · $session" else "Goblinworks")
            .setContentText(lines.last().text)
            .setStyle(style)
            .setSmallIcon(R.drawable.ic_mic)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setContentIntent(tap)
            .setDeleteIntent(seenIntent(context, session, 60_000 + code, swiped = true))
            .setAutoCancel(true)
            // A new answer alerts (on its channel); his own reply only redraws the conversation.
            .setOnlyAlertOnce(!alert)
            .apply { if (session != null && conversationShortcut(context, session)) setShortcutId(shortcutId(session)) }
            // Three buttons show: Reply, Play, Open in Claude. Mark as read is for Android Auto (and a watch).
            .apply { if (session != null) addAction(replyAction(context, session, code)) }
            .apply { if (s.play) addAction(Notification.Action.Builder(null, "Play", playIntent(context, s.seq)).build()) }
            .apply { if (inClaude != null) addAction(Notification.Action.Builder(null, "Open in Claude", inClaude).build()) }
            .apply {
                addAction(Notification.Action.Builder(null, "Mark as read", seenIntent(context, session, 50_000 + code, swiped = false))
                    .setSemanticAction(Notification.Action.SEMANTIC_ACTION_MARK_AS_READ).addExtras(noUi()).build())
            }
            .build()
        context.getSystemService(NotificationManager::class.java).notify(ANSWER_TAG, answerId(session), n)
    }

    private fun shortcutId(session: String) = dev.crittercodes.goblinworks.voice.core.NotifyThreads.shortcutId(session)

    /**
     * A long-lived conversation shortcut for the session, pushed once per run of the app: Android 11+ shows the
     * notification as a conversation (and Android Auto and Wear read it out) only when it names one. False if it failed.
     */
    private fun conversationShortcut(context: Context, session: String): Boolean {
        val id = shortcutId(session)
        if (id in pushedShortcuts) return true
        return runCatching {
            val open = Intent(context, MainActivity::class.java).setAction(Intent.ACTION_VIEW)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(EXTRA_SESSION, session)
            val info = android.content.pm.ShortcutInfo.Builder(context, id)
                .setShortLabel(session)
                .setLongLabel("Claude · $session")
                .setIcon(android.graphics.drawable.Icon.createWithResource(context, R.mipmap.ic_launcher))
                .setIntent(open)
                .setLongLived(true)
                .setPerson(claude)
                .setCategories(setOf(android.content.pm.ShortcutInfo.SHORTCUT_CATEGORY_CONVERSATION))
                .build()
            context.getSystemService(android.content.pm.ShortcutManager::class.java).pushDynamicShortcut(info)
            pushedShortcuts += id
        }.isSuccess
    }

    /** Reply: his words, typed on the notification (or spoken to a watch or the car), to this session. */
    private fun replyAction(context: Context, session: String, code: Int): Notification.Action {
        val input = android.app.RemoteInput.Builder(KEY_REPLY).setLabel("Reply to $session").build()
        // Mutable: the system adds his words to the intent. To a receiver, never starting the service (review 1: he may
        // have pressed Exit, and from a car or a watch Android would refuse it the mic): held until it is on.
        val pi = PendingIntent.getBroadcast(context, 40_000 + code,
            Intent(context, NotificationReceiver::class.java).setAction(ACTION_REPLY).putExtra(EXTRA_SESSION, session),
            PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Action.Builder(null, "Reply", pi)
            .addRemoteInput(input)
            .setSemanticAction(Notification.Action.SEMANTIC_ACTION_REPLY)
            .addExtras(noUi())
            .build()
    }

    /** "Opens no screen", as AndroidX writes it (the platform's builder has no setter): Android Auto asks for it. */
    private fun noUi() = android.os.Bundle().apply { putBoolean("android.support.action.showsUserInterface", false) }

    private fun seenIntent(context: Context, session: String?, code: Int, swiped: Boolean) = PendingIntent.getBroadcast(
        context, code,
        Intent(context, NotificationReceiver::class.java).setAction(ACTION_SEEN).putExtra(EXTRA_SESSION, session)
            .putExtra(NotificationReceiver.EXTRA_SWIPED, swiped),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /**
     * A permission prompt or one of Claude's questions (DECISIONS 56): Approve / Deny (or the question's options) right
     * on the notification, each needing the phone unlocked, so nobody answers from the lock screen. A tap opens the
     * session's chat. One per session, replaced by its next prompt, gone when the prompt is.
     */
    fun prompt(context: Context, session: String, p: dev.crittercodes.goblinworks.voice.core.Protocol.Prompt, quiet: Boolean = false) =
        safely("prompt") { promptNow(context, session, p, quiet) }

    private fun promptNow(context: Context, session: String, p: dev.crittercodes.goblinworks.voice.core.Protocol.Prompt, quiet: Boolean) {
        val code = codeOf(context, session) % 4_000
        val tap = PendingIntent.getActivity(context, 20_000 + code,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(EXTRA_SESSION, session),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val body = dev.crittercodes.goblinworks.voice.core.Prompts.body(p).ifBlank { "Open the chat to see it" }
        val all = dev.crittercodes.goblinworks.voice.core.Prompts.buttons(p)
        // A notification shows three actions at most: the first options, then Cancel / Deny.
        val shown = if (all.size > 3) all.take(2) + all.last() else all
        val n = Notification.Builder(context, if (quiet) QUIET_CHANNEL else MESSAGE_CHANNEL)
            .setContentTitle(dev.crittercodes.goblinworks.voice.core.Prompts.title(session, p))
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setSmallIcon(R.drawable.ic_mic)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .apply {
                shown.forEachIndexed { i, (label, choice) ->
                    addAction(Notification.Action.Builder(null, label, answerIntent(context, session, p.id, choice, code * 10 + i))
                        .setAuthenticationRequired(true).build())
                }
            }
            .build()
        context.getSystemService(NotificationManager::class.java).notify(PROMPT_TAG, promptId(session), n)
    }

    /**
     * An answer the hub refused (or the app held back) for want of this phone's own key: the prompt's notification stays,
     * and this one says so, with **Upgrade this phone's key** (Settings › Server).
     */
    fun keyNeeded(context: Context) = safely("keyNeeded") {
        val n = Notification.Builder(context, MESSAGE_CHANNEL)
            .setContentTitle("Not sent: this needs this phone's own key")
            .setContentText("The prompt still waits. Upgrade this phone's key, or pair again.")
            .setSmallIcon(R.drawable.ic_mic)
            .setContentIntent(pairIntent(context))
            .addAction(Notification.Action.Builder(null, "Upgrade this phone's key", pairIntent(context)).build())
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .build()
        context.getSystemService(NotificationManager::class.java).notify("phone-key", 9001, n)
    }

    fun cancelPrompt(context: Context, session: String) =
        context.getSystemService(NotificationManager::class.java).cancel(PROMPT_TAG, promptId(session))

    // ---- Bolin's proposals and requests (DECISIONS 66) ----

    private const val PROPOSAL_TAG = "proposal"
    private const val NUDGE_TAG = "nudge"
    private fun proposalId(id: String) = 6000 + (id.hashCode() and 0xffff)

    /** A request code for a proposal's intents, never one used before (a counter, kept; 200 000 up, apart from the rest). */
    @Synchronized
    private fun nextProposalCode(context: Context): Int {
        val prefs = context.getSharedPreferences("notification-codes", Context.MODE_PRIVATE)
        val n = prefs.getInt("proposal-next", 0)
        prefs.edit().putInt("proposal-next", (n + 1) % 1_000_000).apply()
        return 200_000 + n
    }

    /**
     * Bolin asks the owner's OK on a message for a session: "Bolin asks your OK", the session, the message and why, with
     * Bolin's head, and Approve / Deny (each needing the phone unlocked, as a prompt's). A tap opens the Inbox. One
     * per proposal, gone when it is answered (here or elsewhere) or expires.
     */
    fun proposal(context: Context, p: dev.crittercodes.goblinworks.voice.core.Protocol.Proposal, quiet: Boolean = false) =
        safely("proposal") { proposalNow(context, p, quiet) }

    private fun proposalNow(context: Context, p: dev.crittercodes.goblinworks.voice.core.Protocol.Proposal, quiet: Boolean) {
        val P = dev.crittercodes.goblinworks.voice.core.Proposals
        // Each intent its own (review, 2026-12-12): a request code never used before, and the proposal in its data, so
        // FLAG_UPDATE_CURRENT can never turn an older notification's button into an answer to a newer proposal.
        // (the tap only opens the Inbox, the same for every proposal; no data on it: the activity reads data as a pairing link)
        val tap = PendingIntent.getActivity(context, nextProposalCode(context),
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(EXTRA_OPEN, "waiting"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        // Approve only when he can read all of it here; otherwise he reads it in the Inbox and answers there.
        val fits = P.fitsNotification(p)
        val body = if (fits) listOfNotNull(P.body(p), P.why(p)).joinToString("\n") else "${p.session} · too long to show here: open the Inbox to read it all and answer"
        val head = runCatching { android.graphics.drawable.Icon.createWithResource(context, R.drawable.goblin_head) }.getOrNull()
        val n = Notification.Builder(context, if (quiet) QUIET_CHANNEL else MESSAGE_CHANNEL)
            .setContentTitle(P.title(p))
            .setContentText(if (fits) P.body(p) else "for ${p.session} · open the Inbox to read it")
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setSmallIcon(R.drawable.ic_mic)
            .apply { if (head != null) setLargeIcon(head) }
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .apply {
                if (fits) for ((label, choice) in P.buttons) {
                    val pi = PendingIntent.getService(context, nextProposalCode(context),
                        Intent(context, VoiceService::class.java).setAction(VoiceService.ACTION_ANSWER)
                            .setData(android.net.Uri.parse(P.answerUri(p.session, p.id, choice)))
                            .putExtra(EXTRA_SESSION, p.session).putExtra(VoiceService.EXTRA_PROMPT, p.id).putExtra(VoiceService.EXTRA_CHOICE, choice),
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                    addAction(Notification.Action.Builder(null, label, pi).setAuthenticationRequired(true).build())
                }
            }
            .build()
        context.getSystemService(NotificationManager::class.java).notify(PROPOSAL_TAG, proposalId(p.id), n)
    }

    fun cancelProposal(context: Context, id: String) =
        context.getSystemService(NotificationManager::class.java).cancel(PROPOSAL_TAG, proposalId(id))

    /** Bolin sent a session a small request: "Bolin asked demo: …", silent (the quiet channel), a tap opens his tab. */
    fun nudge(context: Context, n: dev.crittercodes.goblinworks.voice.core.Protocol.Frame.Nudge) = safely("nudge") {
        val code = n.id.hashCode() and 0xfff
        val tap = PendingIntent.getActivity(context, 80_000 + code,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(EXTRA_SESSION, n.from),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val text = dev.crittercodes.goblinworks.voice.core.Proposals.nudgeText(n)
        val head = runCatching { android.graphics.drawable.Icon.createWithResource(context, R.drawable.goblin_head) }.getOrNull()
        val built = Notification.Builder(context, QUIET_CHANNEL)
            .setContentTitle("${n.from.replaceFirstChar { it.uppercase() }} asked ${n.session}")
            .setContentText(n.request)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_mic)
            .apply { if (head != null) setLargeIcon(head) }
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .build()
        context.getSystemService(NotificationManager::class.java).notify(NUDGE_TAG, 7000 + (n.id.hashCode() and 0xffff), built)
    }

    private fun promptId(session: String) = 3000 + (session.hashCode() and 0xffff)

    private fun answerIntent(context: Context, session: String, id: String, choice: String, code: Int) = PendingIntent.getService(
        context, 30_000 + code,
        Intent(context, VoiceService::class.java).setAction(VoiceService.ACTION_ANSWER)
            .putExtra(EXTRA_SESSION, session).putExtra(VoiceService.EXTRA_PROMPT, id).putExtra(VoiceService.EXTRA_CHOICE, choice),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun playIntent(context: Context, seq: Long) = PendingIntent.getService(
        context, 10_000 + (seq % 100_000).toInt(),
        Intent(context, VoiceService::class.java).setAction(VoiceService.ACTION_PLAY).putExtra(VoiceService.EXTRA_SEQ, seq),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
}
