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
 * "that's all", "end the conversation" (core/CallWords.kt), a tap while it listens, or that window in silence end it.
 */
class TurnMachine {
    enum class State { IDLE, LISTENING, SPEAKING }

    /** What plays before the words: the active session's answer, another session's "has an answer", the hub's own. */
    enum class Cue { ANSWER, OTHER_SESSION, HUB }

    sealed interface Input {
        data object Tap : Input
        data class Heard(val text: String) : Input
        data class NotHeard(val reason: String) : Input
        data object MicTimeout : Input
        /** `seq`: the hub message it reads (0 = none), carried to its Speak so the right one is marked heard. */
        data class Incoming(val speak: String, val cue: Cue = Cue.ANSWER, val seq: Long = 0) : Input
        data object SpeechDone : Input
        data class Connection(val up: Boolean) : Input
        /** Conversation mode: the mic opens again after each answer, like a phone call. */
        data class Conversation(val on: Boolean) : Input
        /** The voice stops (pause, from the app), without opening the mic. */
        data object StopSpeech : Input
        /** The glasses (the Bluetooth audio device) went away, or audio is about to come out of the phone's speaker. */
        data object GlassesGone : Input
        /** Recording has stopped and the stop chime plays: the result follows, a tap now must not discard it. */
        data object MicStopping : Input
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
        data class Speak(val text: String, val cue: Cue = Cue.ANSWER, val seq: Long = 0) : Action
        data object StopSpeaking : Action
        data object SayOffline : Action
        data class Problem(val reason: String) : Action
        data class ConversationChanged(val on: Boolean) : Action
        /** The link to the hub dropped (it was up) / is back: short tones that don't interrupt the voice. */
        data object LinkLost : Action
        data object LinkBack : Action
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
    /** Conversation turned on while something was being said: listen once it is done. */
    private var listenAfter = false
    /** The stop chime is playing: the mic has finished and its result is on the way. */
    private var closing = false
    val waitingToSpeak: Int get() = waiting.size
    /** In a call the mic waits one long window for him to start (silence alone does not end the turn early). */
    val patientListening: Boolean get() = conversation

    /** In a call, his message is with the session and it is working: a soft tick now and then, so the air isn't dead. */
    fun shouldTick(working: Boolean): Boolean = conversation && state == State.IDLE && awaiting > 0 && working

    fun on(input: Input): List<Action> = when (input) {
        Input.Tap -> when (state) {
            State.IDLE -> startListening()
            State.LISTENING -> when {
                closing -> emptyList()  // the message is already on its way: the tap counts as "send"
                conversation -> endConversation(listOf(Action.CancelListening))
                else -> { state = State.IDLE; listOf(Action.CancelListening) + drain() }
            }
            State.SPEAKING -> hold()
        }
        Input.MicStopping -> { if (state == State.LISTENING) closing = true; emptyList() }
        is Input.Heard -> if (state == State.LISTENING) {
            state = State.IDLE
            closing = false
            val text = input.text.trim()
            if (conversation && CallWords.endsCall(text)) endConversation(listOf(Action.StopListening))
            else {
                val sent = if (text.isEmpty()) listOf(Action.Problem("Didn't catch that")) else { awaiting++; listOf(Action.Send(text)) }
                listOf(Action.StopListening) + sent + drain()
            }
        } else emptyList()
        is Input.NotHeard -> if (conversation) silence() else endListening(input.reason)
        Input.MicTimeout -> if (conversation) silence() else endListening("Mic closed after the time limit")
        Input.GlassesGone -> glassesGone()
        is Input.Incoming -> {
            if (awaiting > 0 && input.cue == Cue.ANSWER) awaiting--
            val text = input.speak.trim()
            when {
                text.isEmpty() -> emptyList()
                state == State.IDLE -> { state = State.SPEAKING; lastCue = input.cue; listOf(Action.Speak(text, input.cue, input.seq)) }
                else -> { waiting.addLast(Action.Speak(text, input.cue, input.seq)); emptyList() }
            }
        }
        Input.SpeechDone -> if (state == State.SPEAKING) {
            state = State.IDLE
            val next = drain()
            when {
                next.isNotEmpty() -> next
                listenAfter && conversation -> { listenAfter = false; startListening() }
                conversation && lastCue == Cue.ANSWER -> startListening()
                else -> emptyList()
            }
        } else emptyList()
        is Input.Connection -> {
            val was = connected
            connected = input.up
            if (!input.up) awaiting = 0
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
                conversation = true
                if (state == State.IDLE) listOf(Action.ConversationChanged(true)) + startListening()
                else { listenAfter = true; listOf(Action.ConversationChanged(true)) }
            }
            else -> {
                conversation = false; listenAfter = false; closing = false
                val close = if (state == State.LISTENING) { state = State.IDLE; listOf(Action.StopListening) } else emptyList()
                close + Action.ConversationChanged(false)
            }
        }
    }

    /** Stop the voice only: where it stopped and what waits are kept (they play after his next message). */
    private fun hold(): List<Action> {
        if (state != State.SPEAKING) return emptyList()
        state = State.IDLE
        return listOf(Action.StopSpeaking)
    }

    private fun startListening(): List<Action> {
        closing = false
        if (!connected) { state = State.IDLE; return listOf(Action.SayOffline) }
        state = State.LISTENING
        return listOf(Action.StartListening)
    }

    private fun endListening(reason: String): List<Action> {
        if (state != State.LISTENING) return emptyList()
        state = State.IDLE
        closing = false
        return listOf(Action.StopListening, Action.Problem(reason)) + drain()
    }

    private fun drain(): List<Action> {
        val next = waiting.removeFirstOrNull() ?: return emptyList()
        state = State.SPEAKING
        lastCue = next.cue
        return listOf(next)
    }

    /** In conversation, the mic's one long window passed with nothing said: the call ends. */
    private fun silence(): List<Action> {
        if (state != State.LISTENING) return emptyList()
        return endConversation(listOf(Action.StopListening))
    }

    /** No more glasses: never go on out loud from the phone. Stop the voice (the queue is held), close the mic, end the call quietly. */
    private fun glassesGone(): List<Action> {
        val out = mutableListOf<Action>()
        if (state == State.LISTENING) { state = State.IDLE; closing = false; out += Action.StopListening }
        out += hold()
        if (conversation) { conversation = false; listenAfter = false; out += Action.ConversationChanged(false) }
        return out
    }

    private fun endConversation(before: List<Action>): List<Action> {
        conversation = false; listenAfter = false; closing = false
        state = State.SPEAKING
        lastCue = Cue.HUB
        return before + Action.ConversationChanged(false) + Action.Speak("Conversation ended.", Cue.HUB)
    }
}
