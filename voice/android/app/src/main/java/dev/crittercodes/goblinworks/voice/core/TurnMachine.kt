package dev.crittercodes.goblinworks.voice.core

/**
 * One turn of talk, as a pure state machine: the service feeds it what happened and does what it returns.
 *
 *   Idle ──tap──► Listening ──heard──► Idle (message sent; Claude is working)
 *                  │  tap = cancel, mic closes
 *   reply ──► Speaking ──done──► next waiting reply, or Idle;  tap while speaking = stop and listen.
 *
 * A reply that arrives while the mic is open waits until the mic closes, so Claude never talks over the owner.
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
        data class Incoming(val speak: String, val cue: Cue = Cue.ANSWER) : Input
        data object SpeechDone : Input
        data class Connection(val up: Boolean) : Input
        /** Conversation mode: the mic opens again after each answer, like a phone call. */
        data class Conversation(val on: Boolean) : Input
        /** The voice stops (pause, from the app), without opening the mic. */
        data object StopSpeech : Input
    }

    sealed interface Action {
        /** Beep, open the glasses' mic link, start speech recognition. */
        data object StartListening : Action
        /** Stop recognition and close the mic link (always safe to repeat). */
        data object StopListening : Action
        data class Send(val text: String) : Action
        /** Chime, then speak as media. */
        data class Speak(val text: String, val cue: Cue = Cue.ANSWER) : Action
        data object StopSpeaking : Action
        data object SayOffline : Action
        data class Problem(val reason: String) : Action
        data class ConversationChanged(val on: Boolean) : Action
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
    /** Silences in a row while in conversation: one gets a second listen, two end it. */
    private var misses = 0
    /** What was spoken last: only the active session's answer reopens the mic. */
    private var lastCue: Cue? = null
    /** Conversation turned on while something was being said: listen once it is done. */
    private var listenAfter = false
    val waitingToSpeak: Int get() = waiting.size

    fun on(input: Input): List<Action> = when (input) {
        Input.Tap -> when (state) {
            State.IDLE -> startListening()
            State.LISTENING -> if (conversation) endConversation(listOf(Action.StopListening))
                               else { state = State.IDLE; listOf(Action.StopListening) + drain() }
            State.SPEAKING -> { waiting.clear(); listOf(Action.StopSpeaking) + startListening() }
        }
        is Input.Heard -> if (state == State.LISTENING) {
            state = State.IDLE
            misses = 0
            val text = input.text.trim()
            val sent = if (text.isEmpty()) listOf(Action.Problem("Didn't catch that")) else { awaiting++; listOf(Action.Send(text)) }
            listOf(Action.StopListening) + sent + drain()
        } else emptyList()
        is Input.NotHeard -> if (conversation) silence() else endListening(input.reason)
        Input.MicTimeout -> if (conversation) silence() else endListening("Mic closed after the time limit")
        is Input.Incoming -> {
            if (awaiting > 0 && input.cue == Cue.ANSWER) awaiting--
            val text = input.speak.trim()
            when {
                text.isEmpty() -> emptyList()
                state == State.IDLE -> { state = State.SPEAKING; lastCue = input.cue; listOf(Action.Speak(text, input.cue)) }
                else -> { waiting.addLast(Action.Speak(text, input.cue)); emptyList() }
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
        is Input.Connection -> { connected = input.up; if (!input.up) awaiting = 0; emptyList() }
        Input.StopSpeech -> if (state == State.SPEAKING) { state = State.IDLE; waiting.clear(); listOf(Action.StopSpeaking) } else emptyList()
        is Input.Conversation -> when {
            input.on == conversation -> emptyList()
            input.on -> {
                conversation = true; misses = 0
                if (state == State.IDLE) listOf(Action.ConversationChanged(true)) + startListening()
                else { listenAfter = true; listOf(Action.ConversationChanged(true)) }
            }
            else -> {
                conversation = false; listenAfter = false
                val close = if (state == State.LISTENING) { state = State.IDLE; listOf(Action.StopListening) } else emptyList()
                close + Action.ConversationChanged(false)
            }
        }
    }

    private fun startListening(): List<Action> {
        if (!connected) { state = State.IDLE; return listOf(Action.SayOffline) }
        state = State.LISTENING
        return listOf(Action.StartListening)
    }

    private fun endListening(reason: String): List<Action> {
        if (state != State.LISTENING) return emptyList()
        state = State.IDLE
        return listOf(Action.StopListening, Action.Problem(reason)) + drain()
    }

    private fun drain(): List<Action> {
        val next = waiting.removeFirstOrNull() ?: return emptyList()
        state = State.SPEAKING
        lastCue = next.cue
        return listOf(next)
    }

    /** In conversation, nothing was heard: listen once more, or end it after the second silence. */
    private fun silence(): List<Action> {
        if (state != State.LISTENING) return emptyList()
        misses++
        if (misses >= 2) return endConversation(listOf(Action.StopListening))
        return listOf(Action.StopListening) + startListening()
    }

    private fun endConversation(before: List<Action>): List<Action> {
        conversation = false; listenAfter = false; misses = 0
        state = State.SPEAKING
        lastCue = Cue.HUB
        return before + Action.ConversationChanged(false) + Action.Speak("Conversation ended.", Cue.HUB)
    }
}
