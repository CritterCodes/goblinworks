package dev.crittercodes.goblinworks.voice.core

import java.net.URI

/**
 * The server address and token, and the checks on them. The token goes only in an Authorization header,
 * never in a URL, and plain ws:// is allowed only to a private or Tailscale address (Tailscale encrypts it);
 * anywhere else needs wss://.
 */
data class ServerSettings(val url: String, val token: String,
                          /** This phone's own key (DECISIONS 80), or null: paired before phone keys, not upgraded yet. */
                          val phoneKey: String? = null) {
    val authHeader: String get() = "Bearer $token"
    /** Sent beside the token on the socket and the board's calls, when this phone has its own key. */
    val phoneKeyHeader: Pair<String, String>? get() = phoneKey?.let { PhoneKey.HEADER to it }
    /** The same server's HTTP base, for the backup check (GET /messages). */
    val httpBase: String get() = url.replaceFirst(Regex("^ws"), "http").removeSuffix("/ws").trimEnd('/')
}

object Pairing {
    sealed interface Result {
        data class Ok(val settings: ServerSettings) : Result
        data class Bad(val reason: String) : Result
    }

    private val TOKEN = Regex("^[A-Za-z0-9_-]{32,256}$")

    /** goblinvoice://pair?server=ws%3A%2F%2F100.x.y.z%3A8790%2Fws&token=… (made by `npm run pair`). */
    fun parseLink(link: String): Result {
        val uri = try { URI(link.trim()) } catch (_: Exception) { return Result.Bad("not a link") }
        if (uri.scheme != "goblinvoice" || uri.host != "pair") return Result.Bad("not a Goblinworks Voice pairing link")
        val params = (uri.rawQuery ?: "").split('&').mapNotNull {
            val i = it.indexOf('=')
            if (i <= 0) null else it.substring(0, i) to java.net.URLDecoder.decode(it.substring(i + 1), "UTF-8")
        }.toMap()
        val key = params["key"]
        if (key != null && !PhoneKey.valid(key)) return Result.Bad("The phone key in the link is not a valid one: run npm run pair again")
        return check(params["server"] ?: "", params["token"] ?: "", key)
    }

    fun check(url: String, token: String, phoneKey: String? = null): Result {
        val t = token.trim()
        if (!TOKEN.matches(t)) return Result.Bad("The token must be at least 32 letters and digits")
        val u = url.trim()
        val uri = try { URI(u) } catch (_: Exception) { return Result.Bad("The server address is not a valid URL") }
        val host = uri.host ?: return Result.Bad("The server address has no host")
        when (uri.scheme) {
            "wss" -> {}
            "ws" -> if (!isPrivateHost(host)) return Result.Bad("Plain ws:// only to a Tailscale or private address; use wss:// for $host")
            else -> return Result.Bad("The server address must start with ws:// or wss://")
        }
        if (uri.userInfo != null || uri.rawQuery != null) return Result.Bad("No user, password or query in the server address")
        return Result.Ok(ServerSettings(u, t, phoneKey?.takeIf { PhoneKey.valid(it) }))
    }

    fun isPrivateHost(host: String): Boolean {
        val h = host.lowercase().trim('[', ']')
        if (h == "localhost" || h.endsWith(".ts.net")) return true
        val p = h.split('.').map { it.toIntOrNull() ?: return false }
        if (p.size != 4 || p.any { it !in 0..255 }) return false
        return p[0] == 10 || p[0] == 127 ||
            (p[0] == 100 && p[1] in 64..127) ||   // Tailscale (CGNAT 100.64.0.0/10)
            (p[0] == 172 && p[1] in 16..31) ||
            (p[0] == 192 && p[1] == 168)
    }
}
