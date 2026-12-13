package dev.crittercodes.goblinworks.voice.core

/**
 * One turn of talk, as a pure state machine: the service feeds it what happened and does what it returns.
 *
 *   Idle ──tap──► Listening ──heard──► Idle (message sent; Claude is working)
 *                  │  tap = cancel (its own tone), mic closes; a tap during the stop chime lets the message go
 *   reply ──► Speaking ──done──► next waiting reply, or Idle
 *                  │  tap = stop the voice only (DECISIONS 55): the place and the queue are kept; the next tap talks
 *
 * A reply that arrives while the mic is open waits until the mic closes, so Claude never talks over the owner.
 * In a call (conversation mode) the mic opens again after each answer and waits one long window; "goodbye", "hang up",
 * "that's all", "end the conversation" (core/CallWords.kt), a tap while it listens, or two empty turns end it.
 * Quiet (DECISIONS 56): nothing is spoken; answers are held (a tick each); leaving says how many wait, a tap plays them.
 * A call that feels like a conversation (2026-12-11): the hub speaks each block as Claude writes it (`more`: mid-turn,
 * the mic waits for the turn's end, TurnOver), and in a call he can talk over Claude (BargeIn): it stops at once and
 * his words are the next turn. Outside a call, taps work as before.
 * Round 2 (2026-12-11): a barge tells the hub at once (Barge) and the old turn's answers are dropped until his words
 * are sent; he can also talk while Claude works silently between blocks; a lone stop phrase only stops Claude; a
 * blip of the link to the hub keeps the turn ("ready" says whether it ended meanwhile).
 * Round 3 (2026-12-11): while the session waits on a prompt nothing listens over Claude and no ticks play (a prompt is
 * never answered by voice, DECISIONS 56); starting a call leaves quiet; the screen's mic button in a call cancels only
 * that turn (MicButton), the call button ends the call.
 */
class TurnMachine {
    enum class State { IDLE, LISTENING, SPEAKING }

    /** What plays before the words: the active session's answer, another session's "has an answer", the hub's own. */
    enum class Cue { ANSWER, OTHER_SESSION, HUB }

    sealed interface Input {
        data object Tap : Input
        /** The mic button on the screen: a tap, except that in a call it cancels only this turn (the call goes on). */
        data object MicButton : Input
        data class Heard(val text: String) : Input
        data class NotHeard(val reason: String) : Input
        data object MicTimeout : Input
        /** `seq`: the hub message it reads (0 = none), carried to its Speak so the right one is marked heard. */
        /** `replay`: asked for again (continue, repeat, Play): not a new answer, never held behind a stop. */
        /** `more`: a block spoken as Claude wrote it, mid-turn (a call): not the answer yet, more may follow. */
        data class Incoming(val speak: String, val cue: Cue = Cue.ANSWER, val seq: Long = 0, val replay: Boolean = false, val more: Boolean = false) : Input
        /** The active session's turn ended (the hub says it is idle). */
        data object TurnOver : Input
        /** In a call, he talked over Claude (his words passed the echo guard; the mic is already hearing them). */
        data object BargeIn : Input
        data object SpeechDone : Input
        data class Connection(val up: Boolean) : Input
        /** Conversation mode: the mic opens again after each answer, like a phone call. */
        data class Conversation(val on: Boolean) : Input
        /** The voice stops (pause, from the app), without opening the mic. */
        data object StopSpeech : Input
        /** The glasses (the Bluetooth audio device) went away, or audio is about to come out of the phone's speaker. */
        data object GlassesGone : Input
        /**
         * Quiet mode on/off: from him (button, voice) or, `auto`, a phone call that isn't ours starting/ending. `silent`
         * (off only): nothing said, what was held goes back in line (a call starting says its own words).
         */
        data class Quiet(val on: Boolean, val auto: Boolean = false, val silent: Boolean = false) : Input
        /** The held call link sends no sound: go on with the phone's mic for this call. */
        data object LinkDeaf : Input
        /** The call has sat idle for its time limit: end it (the held call link must not stay open for nothing). */
        data object CallIdle : Input
        /** The hub has stayed down a few seconds (a blip doesn't count): a call can't go on. */
        data object HubGone : Input
        /** Recording has stopped and the stop chime plays: the result follows, a tap now must not discard it. */
        data class MicStopping(val heard: Boolean) : Input
        /** The hub's "ready" after a (re)connect, with the active session's state: idle is the turn's end. */
        data class Ready(val thinking: Boolean) : Input
    }

    sealed interface Action {
        /** Beep, open the glasses' mic link, start speech recognition. */
        data object StartListening : Action
        /** Stop recognition and close the mic link (always safe to repeat). */
        data object StopListening : Action
        /** He cancelled: the short "cancelled" tone, then close the mic link. */
        data object CancelListening : Action
        data class Send(val text: String) : Action
        /** Chime, then speak as media. */
        data class Speak(val text: String, val cue: Cue = Cue.ANSWER, val seq: Long = 0, val more: Boolean = false) : Action
        /** He talked over Claude: the mic that heard him goes on as this turn's listening (no chime, his words kept). */
        data object TakeOverListening : Action
        data object StopSpeaking : Action
        data object SayOffline : Action
        data class Problem(val reason: String) : Action
        data class ConversationChanged(val on: Boolean) : Action
        /** The link to the hub dropped (it was up) / is back: short tones that don't interrupt the voice. */
        data object LinkLost : Action
        data object LinkBack : Action
        data class QuietChanged(val on: Boolean) : Action
        /** An answer was held (quiet, or after a tap stopped the voice): one soft tick (if the setting allows). */
        data object HeldTick : Action
        /**
         * Tell the hub at once: he started talking over Claude (`on`), so what it goes on writing for the old message is
         * not spoken; or (`on` false) it was nothing, no words came.
         */
        data class Barge(val on: Boolean) : Action
    }

    companion object {
        const val DEAF_LINK = "I can't hear you over the glasses' call link. I'll use the phone's mic for this call."
    }

    var state = State.IDLE
        private set
    var connected = false
        private set
    /** Sent messages with no reply yet (for the screen: "thinking…"). */
    var awaiting = 0
        private set
    private val waiting = ArrayDeque<Action.Speak>()
    var conversation = false
        private set
    /** Ever connected: the first connect plays no "back" tone. */
    private var wasUp = false
    /** What was spoken last: only the active session's answer reopens the mic. */
    private var lastCue: Cue? = null
    /** A block came mid-turn (a call) and the turn has not ended: the mic waits for TurnOver, not for the voice to stop. */
    private var liveTurn = false
    /** Conversation turned on while something was being said: listen once it is done. */
    private var listenAfter = false
    /** The stop chime is playing: the mic has finished and its result is on the way. */
    private var closing = false
    /** The stop chime is playing after nothing was heard: a tap now means "talk", not "cancel". */
    private var closingEmpty = false
    /** Left quiet with answers held: the next tap plays them. */
    private var playOnTap = false
    /** In a call: turns in a row with nothing said. Two end the call. */
    private var emptyTurns = 0
    /** The deaf-link notice was said in this call. */
    private var deafSaid = false
    /**
     * He talked over Claude (round 2): Claude's answers to the old message are dropped, from the barge until his new
     * words are sent (or, after a lone stop phrase, until that turn ends). The hub mutes them too ({type:"barge"}).
     */
    private var barged = false
    /**
     * A barge while Claude worked silently (not while it talked): what it changed, put back if no words came (a voice
     * nearby, a noise), so the call goes back to waiting for Claude instead of turning to him.
     */
    private var idleUndo: Triple<Boolean, Int, Int>? = null
    /** Claude's turn is going on, as far as the phone knows: his words sent or a block came, and no turn's end since. */
    private var turnOpen = false
    var quiet = false
        private set
    /** Quiet came from a phone call (it ends with the call); false once he turns it on himself. */
    private var quietAuto = false
    /** Answers that came while quiet, in order: a tap after quiet plays them. */
    private val held = ArrayDeque<Action.Speak>()
    val heldCount: Int get() = held.size
    /** In a call the mic waits one long window for him to start (silence alone does not end the turn early). */
    val patientListening: Boolean get() = conversation

    /**
     * In a call, his message is with the session and it is working: a soft tick now and then, so the air isn't dead.
     * Not while it waits on a prompt (`prompt`): that is for his buttons (round 3).
     */
    fun shouldTick(working: Boolean, prompt: Boolean): Boolean = conversation && state == State.IDLE && awaiting > 0 && working && !prompt

    /**
     * In a call, listen for him talking over Claude (round 2): while Claude speaks, and while its turn goes on between
     * blocks (the session works, or a live turn has not ended), so he can talk whenever Claude is busy. Only in a call
     * (the battery); the service adds: only over the held call link, and with Settings → Interrupt by talking on.
     * Never while the session waits on a prompt (`prompt`): his words must not be taken for its answer (round 3).
     */
    fun listensOver(working: Boolean, prompt: Boolean): Boolean =
        conversation && !quiet && !prompt && (state == State.SPEAKING || (state == State.IDLE && (working || liveTurn)))

    /** In a call, neither listening nor speaking: the idle clock runs (2 minutes with nothing awaited, longer if awaited). */
    val idleInCall: Boolean get() = conversation && state == State.IDLE

    fun on(input: Input): List<Action> = when (input) {
        Input.Tap -> when (state) {
            State.IDLE -> if (!quiet && playOnTap && held.isNotEmpty()) { playOnTap = false; release(); drain() } else startListening()
            State.LISTENING -> when {
                closing -> emptyList()  // the message is already on its way: the tap counts as "send"
                closingEmpty -> listOf(Action.StopListening) + startListening()
                conversation -> endConversation(listOf(Action.CancelListening))
                else -> { state = State.IDLE; listOf(Action.CancelListening) + drain() }
            }
            State.SPEAKING -> hold()
        }
        // Round 3: on screen, in a call, it cancels this turn only (a glasses tap there ends the call).
        Input.MicButton -> if (state == State.LISTENING && conversation && !closing && !closingEmpty) {
            state = State.IDLE; emptyTurns = 0
            val unbarge = if (barged) { barged = false; idleUndo?.let { restore(it) }; listOf(Action.Barge(false)) } else emptyList()
            idleUndo = null
            unbarge + Action.CancelListening + drain()
        } else on(Input.Tap)
        is Input.MicStopping -> { if (state == State.LISTENING) { closing = input.heard; closingEmpty = !input.heard }; emptyList() }
        is Input.Heard -> if (state == State.LISTENING) {
            state = State.IDLE
            closing = false; closingEmpty = false
            val undo = idleUndo; idleUndo = null
            val text = input.text.trim()
            // A lone "stop" / "wait" after talking over Claude: it only stopped Claude, as a tap does; nothing is sent.
            // The rest of that turn stays unspoken (`barged` stays); its end gives him the mic (TurnOver).
            // If that turn has ended already (review of round 2), it is his turn now.
            if (barged && StopWords.only(text)) {
                held.addAll(waiting); waiting.clear()
                if (turnOpen) listOf(Action.StopListening)
                else { barged = false; listOf(Action.StopListening) + (if (conversation && held.isEmpty()) startListening() else emptyList()) }
            }
            else if (barged && text.isEmpty()) { barged = false; undo?.let { restore(it) }; listOf(Action.Barge(false), Action.StopListening, Action.Problem("Didn't catch that")) + drain() }
            else if (conversation && CallWords.endsCall(text)) { barged = false; endConversation(listOf(Action.StopListening)) }
            else if (QuietWords.on(text)) listOf(Action.StopListening) + enterQuiet(auto = false)
            else if (quiet && QuietWords.off(text)) listOf(Action.StopListening) + leaveQuiet(auto = false)
            else {
                emptyTurns = 0
                barged = false
                // "continue" / "repeat that" are answered on the phone: nothing to wait for.
                val sent = if (text.isEmpty()) listOf(Action.Problem("Didn't catch that"))
                           else { if (Playback.command(text) == null) { awaiting++; turnOpen = true }; listOf(Action.Send(text)) }
                // His message is out: what was held behind a tap plays now, oldest first.
                if (sent.first() is Action.Send && !quiet) { playOnTap = false; release() }
                listOf(Action.StopListening) + sent + drain()
            }
        } else emptyList()
        is Input.NotHeard -> if (conversation) silence() else endListening(input.reason)
        Input.MicTimeout -> if (conversation) silence() else endListening("Mic closed after the time limit")
        Input.GlassesGone -> glassesGone()
        is Input.Quiet -> if (input.on) enterQuiet(input.auto) else leaveQuiet(input.auto, input.silent)
        // The hub stayed down: end the call (its held link must not stay open for nothing).
        // (and, round 2, what was awaited: a blip kept it, this is no blip)
        Input.HubGone -> if (connected) emptyList() else if (!conversation) { awaiting = 0; liveTurn = false; barged = false; turnOpen = false; emptyList() } else {
            awaiting = 0; liveTurn = false; barged = false; turnOpen = false
            val close = if (state == State.LISTENING) listOf(Action.StopListening) else emptyList()
            if (state == State.SPEAKING) close + endCallQuietly() else endConversation(close)
        }
        Input.CallIdle -> if (idleInCall) endConversation(emptyList()) else emptyList()
        Input.LinkDeaf -> if (conversation && state == State.LISTENING && !deafSaid) {
            deafSaid = true; emptyTurns = 0; listenAfter = true
            state = State.SPEAKING; lastCue = Cue.HUB
            listOf(Action.StopListening, Action.Speak(DEAF_LINK, Cue.HUB))
        } else emptyList()
        // Claude's answer to the message he talked over: dropped (it is in the chat), never queued behind his words.
        is Input.Incoming -> if (barged && input.cue == Cue.ANSWER && !input.replay) { if (input.more) turnOpen = true; emptyList() } else {
            if (input.cue == Cue.ANSWER && !input.replay) {
                if (input.more) { liveTurn = true; turnOpen = true } else { liveTurn = false; if (awaiting > 0) awaiting-- }
            }
            val text = input.speak.trim()
            val speak = Action.Speak(text, input.cue, input.seq, input.more)
            when {
                text.isEmpty() -> emptyList()
                quiet && input.cue == Cue.HUB -> emptyList()
                // A replay is his own request ("repeat that", Play): it beats quiet.
                quiet && input.replay && state == State.IDLE -> { state = State.SPEAKING; lastCue = input.cue; listOf(speak) }
                quiet && input.replay -> { waiting.addLast(speak); emptyList() }
                quiet -> { held.addLast(speak); listOf(Action.HeldTick) }
                // Answers held behind a tap stay held: a new one joins them, in order.
                held.isNotEmpty() && !input.replay && input.cue != Cue.HUB -> { held.addLast(speak); listOf(Action.HeldTick) }
                state == State.IDLE -> { state = State.SPEAKING; lastCue = input.cue; listOf(speak) }
                else -> { waiting.addLast(speak); emptyList() }
            }
        }
        Input.SpeechDone -> if (state == State.SPEAKING) {
            state = State.IDLE
            val next = drain()
            when {
                next.isNotEmpty() -> next
                listenAfter && conversation -> { listenAfter = false; startListening() }
                // After an answer, this session's or another's, the mic opens again; the hub's own words don't. A block
                // said mid-turn doesn't: Claude is still working, the turn's end opens it (TurnOver).
                conversation && lastCue != Cue.HUB && !liveTurn -> startListening()
                else -> emptyList()
            }
        } else emptyList()
        is Input.Ready -> if (!input.thinking) on(Input.TurnOver) else emptyList()
        // The turn he stopped with a lone stop phrase has ended: his turn (as after any answer in a call).
        Input.TurnOver -> if (barged.also { turnOpen = false } && state == State.LISTENING) {
            // He is answering a barge as the turn ends: a noise put back later must not bring the ended turn back.
            idleUndo = idleUndo?.let { (live, wait, empty) -> Triple(false, if (live && wait > 0) wait - 1 else wait, empty) }
            emptyList()
        } else if (barged) {
            barged = false; liveTurn = false
            if (conversation && state == State.IDLE && waiting.isEmpty() && held.isEmpty()) startListening() else emptyList()
        } else if (liveTurn) {
            // The turn ended with all of it heard as Claude wrote it: that was the answer.
            liveTurn = false
            if (awaiting > 0) awaiting--
            // Answers held behind a tap keep the mic closed (his next tap plays them), as outside a call.
            if (conversation && state == State.IDLE && waiting.isEmpty() && held.isEmpty()) startListening() else emptyList()
        } else emptyList()
        Input.BargeIn -> if (state == State.SPEAKING && conversation) {
            state = State.LISTENING
            closing = false; closingEmpty = false; emptyTurns = 0
            // The answer he cut off counts as done: the old turn's end must not open the mic before his new one is answered.
            if (liveTurn) { liveTurn = false; if (awaiting > 0) awaiting-- }
            // The rest of what Claude was saying is dropped (it is in the chat); another session's line, or the hub's, is held.
            waiting.removeAll { it.cue == Cue.ANSWER }
            held.addAll(waiting); waiting.clear()
            barged = true; idleUndo = null
            listOf(Action.StopSpeaking, Action.Barge(true), Action.TakeOverListening)
        } else if (state == State.IDLE && conversation) {
            // Round 2: he talked while Claude worked silently between blocks: the same as talking over it.
            state = State.LISTENING
            idleUndo = Triple(liveTurn, awaiting, emptyTurns)
            closing = false; closingEmpty = false; emptyTurns = 0
            if (liveTurn || awaiting > 0) { liveTurn = false; if (awaiting > 0) awaiting-- }
            barged = true
            listOf(Action.Barge(true), Action.TakeOverListening)
        } else emptyList()
        is Input.Connection -> {
            val was = connected
            connected = input.up
            // A blip keeps the turn (round 2): what is awaited and a live turn stay; only the hub gone for good (HubGone)
            // clears them, and "ready" after the reconnect says whether the turn ended meanwhile.
            when {
                input.up && !was && wasUp -> listOf(Action.LinkBack)
                input.up -> { wasUp = true; emptyList() }
                was -> listOf(Action.LinkLost)
                else -> emptyList()
            }
        }
        Input.StopSpeech -> if (state == State.SPEAKING) { state = State.IDLE; waiting.clear(); listOf(Action.StopSpeaking) } else emptyList()
        is Input.Conversation -> when {
            input.on == conversation -> emptyList()
            input.on -> {
                // Round 3: he started a call himself, so quiet ends (nothing said); what it held plays before the mic.
                val unquiet = if (quiet) leaveQuiet(auto = false, silent = true) else emptyList()
                conversation = true; emptyTurns = 0; deafSaid = false
                unquiet + if (state == State.IDLE && waiting.isEmpty()) listOf(Action.ConversationChanged(true)) + startListening()
                else { listenAfter = true; listOf(Action.ConversationChanged(true)) + (if (state == State.IDLE) drain() else emptyList()) }
            }
            else -> {
                conversation = false; listenAfter = false; barged = false; closing = false; closingEmpty = false
                val close = if (state == State.LISTENING) { state = State.IDLE; listOf(Action.StopListening) } else emptyList()
                // What waited for the mic to close (e.g. "Call ended.") is said now.
                close + Action.ConversationChanged(false) + (if (state == State.IDLE) drain() else emptyList())
            }
        }
    }

    /** Stop the voice only: where it stopped is kept, and what waits is held (it plays after his next message). */
    private fun hold(): List<Action> {
        if (state != State.SPEAKING) return emptyList()
        state = State.IDLE
        held.addAll(waiting); waiting.clear()
        return listOf(Action.StopSpeaking)
    }

    /** The held answers go back in line to be spoken. */
    private fun release() { waiting.addAll(held); held.clear() }

    private fun startListening(): List<Action> {
        closing = false; closingEmpty = false
        if (!connected) { state = State.IDLE; return listOf(Action.SayOffline) }
        state = State.LISTENING
        return listOf(Action.StartListening)
    }

    private fun endListening(reason: String): List<Action> {
        if (state != State.LISTENING) return emptyList()
        state = State.IDLE
        closing = false; closingEmpty = false
        return listOf(Action.StopListening, Action.Problem(reason)) + drain()
    }

    private fun drain(): List<Action> {
        val next = waiting.removeFirstOrNull() ?: return emptyList()
        state = State.SPEAKING
        lastCue = next.cue
        return listOf(next)
    }

    /** In conversation, the mic's long window passed with nothing said: listen again, or end the call after two. */
    private fun silence(): List<Action> {
        if (state != State.LISTENING) return emptyList()
        // A barge that heard no words was not him (a cough, a noise): the hub may speak the turn again.
        val unbarge = if (barged) { barged = false; listOf(Action.Barge(false)) } else emptyList()
        idleUndo?.let { (live, wait, empty) ->
            idleUndo = null
            if (unbarge.isNotEmpty()) {
                restore(Triple(live, wait, empty))
                state = State.IDLE; closing = false; closingEmpty = false
                // The turn ended meanwhile: his turn, as after any answer in a call.
                if (!turnOpen && !liveTurn && waiting.isEmpty() && held.isEmpty()) return unbarge + Action.StopListening + startListening()
                return unbarge + Action.StopListening + drain()
            }
        }
        // Something came while the mic waited: say it, rather than leave it behind the mic.
        if (waiting.isNotEmpty()) { state = State.IDLE; closing = false; closingEmpty = false; return unbarge + Action.StopListening + drain() }
        emptyTurns++
        if (emptyTurns >= 2) return unbarge + endConversation(listOf(Action.StopListening))
        return unbarge + Action.StopListening + startListening()
    }

    private fun restore(u: Triple<Boolean, Int, Int>) { liveTurn = u.first; awaiting = u.second; emptyTurns = u.third }

    /** End the call without saying so (something is being said already). */
    private fun endCallQuietly(): List<Action> {
        conversation = false; listenAfter = false; barged = false; closing = false; closingEmpty = false
        return listOf(Action.ConversationChanged(false))
    }

    private fun enterQuiet(auto: Boolean): List<Action> {
        if (quiet) { if (!auto) quietAuto = false; return emptyList() }
        quiet = true; quietAuto = auto
        val out = mutableListOf<Action>()
        if (state == State.LISTENING) { state = State.IDLE; closing = false; out += Action.StopListening }
        out += hold()
        held.addAll(waiting); waiting.clear()
        if (conversation) { conversation = false; listenAfter = false; barged = false; out += Action.ConversationChanged(false) }
        out += Action.QuietChanged(true)
        return out
    }

    private fun leaveQuiet(auto: Boolean, silent: Boolean = false): List<Action> {
        if (!quiet || (auto && !quietAuto)) return emptyList()
        quiet = false; quietAuto = false
        if (silent) { playOnTap = false; release(); return listOf(Action.QuietChanged(false)) }
        val n = held.size
        playOnTap = n > 0
        val said = Action.Speak(when (n) { 0 -> "Quiet is off."; 1 -> "1 answer waiting."; else -> "$n answers waiting." }, Cue.HUB)
        return listOf(Action.QuietChanged(false)) + if (state == State.IDLE) { state = State.SPEAKING; lastCue = Cue.HUB; listOf(said) }
                                                    else { waiting.addLast(said); emptyList() }
    }

    /** No more glasses: never go on out loud from the phone. Stop the voice (the queue is held), close the mic, end the call quietly. */
    private fun glassesGone(): List<Action> {
        val out = mutableListOf<Action>()
        if (state == State.LISTENING) { state = State.IDLE; closing = false; out += Action.StopListening }
        out += hold()
        if (conversation) { conversation = false; listenAfter = false; barged = false; out += Action.ConversationChanged(false) }
        return out
    }

    private fun endConversation(before: List<Action>): List<Action> {
        conversation = false; listenAfter = false; barged = false; closing = false; closingEmpty = false
        state = State.SPEAKING
        lastCue = Cue.HUB
        return before + Action.ConversationChanged(false) + Action.Speak("Call ended.", Cue.HUB)
    }
}
