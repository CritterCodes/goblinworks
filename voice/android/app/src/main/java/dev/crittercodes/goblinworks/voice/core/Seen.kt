package dev.crittercodes.goblinworks.voice.core

/**
 * What the app has seen of the hub's message log: the last message shown, the last one notified, and the log's name.
 * The service and the backup check (CatchUpWorker) share these marks, so one answer is notified once.
 */
object Seen {
    data class Marks(val log: String?, val lastSeq: Long, val notifiedSeq: Long)

    /** A message is notified only if neither the service nor the backup check has notified it already. */
    fun shouldNotify(seq: Long, notifiedSeq: Long): Boolean = seq > notifiedSeq

    /**
     * The hub named its log. Another name than the one known: the log was made again and its numbers start at 1,
     * so the old counts would hide every new answer: start from 0. The first name heard is just remembered.
     */
    fun onLog(m: Marks, id: String): Marks = if (m.log != null && m.log != id) Marks(id, 0, 0) else m.copy(log = id)
}
