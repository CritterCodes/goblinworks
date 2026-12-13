package dev.crittercodes.goblinworks.voice

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.crittercodes.goblinworks.voice.core.Workshop

/*
 * The world (DECISIONS 78, app 0.28.0): the app's background, a placeholder workshop drawn from live data. THE SEAM:
 * everything it knows comes in through World(rooms, onPick) — a list of rooms (Workshop.Room: a project, or Bolin's)
 * holding goblins (Workshop.Goblin: a session, its state working / waiting / idle, selected or not) — and everything it
 * does goes out through onPick (Workshop.Pick: a session, Bolin, a room). Since app 0.30.0 the goblin village
 * (VillageView.kt, DECISIONS 83) is the world; this drawn one is its fallback (no WebView, the page failing, or the
 * village turned off in Settings › World).
 */

/** The world's own colours: dark green-black whatever the app's theme (it is a place, not a page). */
object WorldLook {
    val ground = Color(0xFF0A100B)
    val grid = Color(0xFFC4F030).copy(alpha = 0.05f)
    val room = Color(0xFF101912)
    val roomEdge = Color(0xFF223322)
    val header = Color(0xFF172517)
    val ink = Color(0xFFD9E5D2)
    val dim = Color(0xFF7E9479)
    val lime = Color(0xFFC4F030)
    val amber = Color(0xFFFBBF24)
    val idle = Color(0xFF5C665C)
    val pixel = FontFamily.Monospace
}

/**
 * The workshop: Bolin's room across the top, then the projects' rooms two by two on a faint grid. A goblin tapped is
 * picked (Workshop.pick: a session, or Bolin); a room tapped elsewhere picks the room. [empty]: the new user's hint,
 * said while there is no project's room (Workshop.needsHint), Bolin's or not. [contentPadding]: room kept clear at the
 * edges besides the system bars (which the world keeps clear itself, never the keyboard's: no recomposing per keyboard
 * frame) — the floating bar below. [still]: nothing moves (a sheet covers the world); else only working goblins do.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun World(rooms: List<Workshop.Room>, onPick: (Workshop.Pick) -> Unit, modifier: Modifier = Modifier,
          contentPadding: PaddingValues = PaddingValues(0.dp), empty: String = "No projects yet.", still: Boolean = false) {
    Box(modifier.background(WorldLook.ground).drawBehind {
        val step = 24.dp.toPx()
        var x = 0f
        while (x < size.width) { drawLine(WorldLook.grid, Offset(x, 0f), Offset(x, size.height), 1f); x += step }
        var y = 0f
        while (y < size.height) { drawLine(WorldLook.grid, Offset(0f, y), Offset(size.width, y), 1f); y += step }
    }) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).windowInsetsPadding(WindowInsets.systemBars)
            .padding(contentPadding).padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val goblins = rooms.flatMap { it.goblins }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("THE WORKSHOP", color = WorldLook.ink, fontFamily = WorldLook.pixel, fontWeight = FontWeight.Bold, fontSize = 14.sp, letterSpacing = 2.sp)
                Spacer(Modifier.weight(1f))
                val working = goblins.count { it.state == Workshop.State.WORKING }
                val waiting = goblins.count { it.state == Workshop.State.WAITING }
                Text("$working working · $waiting waiting", color = WorldLook.dim, fontFamily = WorldLook.pixel, fontSize = 11.sp)
            }
            rooms.filter { it.chief }.forEach { ChiefRoom(it, onPick) }
            if (Workshop.needsHint(rooms)) Text(empty, color = WorldLook.dim, fontFamily = WorldLook.pixel, fontSize = 12.sp, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = 48.dp))
            for (pair in rooms.filter { !it.chief }.chunked(2)) {
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (r in pair) ProjectRoom(r, onPick, still, Modifier.weight(1f).fillMaxHeight())
                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }
    }
}

/** A room's top: its name in small capitals on a darker strip, a stepped "pixel" edge under it, a count at the right. */
@Composable
private fun RoomHeader(title: String, count: String?, lit: Boolean) {
    Box(Modifier.fillMaxWidth().background(WorldLook.header).drawBehind {
        // the stepped edge: small squares along the bottom, every other one
        val s = 3.dp.toPx()
        var x = 0f; var i = 0
        while (x < size.width) {
            if (i % 2 == 0) drawRect(if (lit) WorldLook.lime.copy(alpha = 0.5f) else WorldLook.roomEdge, Offset(x, size.height - s), Size(s, s))
            x += s; i++
        }
    }.padding(start = 10.dp, end = 10.dp, top = 7.dp, bottom = 9.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title.uppercase(), color = if (lit) WorldLook.lime else WorldLook.ink, fontFamily = WorldLook.pixel, fontWeight = FontWeight.Bold,
                fontSize = 11.sp, letterSpacing = 1.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (count != null) Text(count, color = WorldLook.dim, fontFamily = WorldLook.pixel, fontSize = 10.sp)
        }
    }
}

private val roomShape = RoundedCornerShape(4.dp)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProjectRoom(r: Workshop.Room, onPick: (Workshop.Pick) -> Unit, still: Boolean, modifier: Modifier) {
    Column(modifier.clip(roomShape).background(WorldLook.room).border(if (r.current) 1.5.dp else 1.dp, if (r.current) WorldLook.lime.copy(alpha = 0.7f) else WorldLook.roomEdge, roomShape)
        .clickable { onPick(Workshop.Pick.Room(r.key)) }) {
        RoomHeader(r.name, "${r.goblins.size}", r.current)
        if (r.goblins.isEmpty()) Text("empty", color = WorldLook.dim, fontFamily = WorldLook.pixel, fontSize = 10.sp,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 14.dp))
        else FlowRow(Modifier.fillMaxWidth().padding(8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (g in r.goblins) GoblinBlock(g, Workshop.animates(g, still)) { onPick(Workshop.pick(g)) }
        }
    }
}

private fun colorOf(s: Workshop.State) = when (s) {
    Workshop.State.WORKING -> WorldLook.lime
    Workshop.State.WAITING -> WorldLook.amber
    Workshop.State.IDLE -> WorldLook.idle
}

/**
 * A working goblin's lime glow. Breathing only while [animate] (Workshop.animates), the animation read in the draw phase
 * (drawBehind), so it redraws each frame without recomposing; held still at a steady glow otherwise.
 */
@Composable
private fun Glow(animate: Boolean) {
    val m = Modifier.size(34.dp).blur(8.dp, BlurredEdgeTreatment.Unbounded)
    if (!animate) { Box(m.background(WorldLook.lime.copy(alpha = 0.6f), RoundedCornerShape(3.dp))); return }
    val pulse = rememberInfiniteTransition(label = "work").animateFloat(0.35f, 0.9f,
        infiniteRepeatable(tween(900, easing = LinearEasing), RepeatMode.Reverse), label = "glow")
    Box(m.drawBehind { drawRoundRect(WorldLook.lime.copy(alpha = pulse.value), cornerRadius = androidx.compose.ui.geometry.CornerRadius(3.dp.toPx())) })
}

/** A session: a coloured block (lime glowing and breathing while it works, amber waiting on you, grey idle) and its name. */
@Composable
private fun GoblinBlock(g: Workshop.Goblin, animate: Boolean, onTap: () -> Unit) {
    val c = colorOf(g.state)
    Column(Modifier.width(58.dp).clip(RoundedCornerShape(4.dp)).clickable(onClick = onTap).padding(vertical = 4.dp)
        .alpha(if (g.connected) 1f else 0.5f), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(38.dp), contentAlignment = Alignment.Center) {
            if (g.state == Workshop.State.WORKING) Glow(animate)
            if (g.selected) Box(Modifier.size(36.dp).border(2.dp, WorldLook.ink, RoundedCornerShape(4.dp)))
            Box(Modifier.size(28.dp).background(c, RoundedCornerShape(2.dp))) {
                // two pixel eyes
                Box(Modifier.offset(7.dp, 9.dp).size(4.dp).background(WorldLook.ground))
                Box(Modifier.offset(17.dp, 9.dp).size(4.dp).background(WorldLook.ground))
            }
        }
        Text(g.name, color = if (g.selected) WorldLook.ink else WorldLook.dim, fontFamily = WorldLook.pixel, fontSize = 10.sp,
            fontWeight = if (g.selected) FontWeight.Bold else FontWeight.Normal, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Bolin's room: him (the goblin's head in a ring of his state's colour) and what state he is in. A tap opens his sheet. */
@Composable
private fun ChiefRoom(r: Workshop.Room, onPick: (Workshop.Pick) -> Unit) {
    val g = r.goblins.firstOrNull() ?: return
    val c = colorOf(g.state)
    Column(Modifier.fillMaxWidth().clip(roomShape).background(WorldLook.room).border(1.dp, WorldLook.roomEdge, roomShape)
        .clickable { onPick(Workshop.pick(g)) }) {
        RoomHeader("${r.name}'s room", null, false)
        Row(Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(52.dp).clip(RoundedCornerShape(4.dp)).background(c.copy(alpha = 0.18f)).border(2.dp, c, RoundedCornerShape(4.dp))
                .alpha(if (g.connected) 1f else 0.5f), contentAlignment = Alignment.Center) {
                Image(painterResource(R.drawable.goblin_head), "Bolin", Modifier.size(46.dp))
            }
            Spacer(Modifier.width(12.dp))
            Column {
                Text("Chief of Staff", color = WorldLook.ink, fontFamily = WorldLook.pixel, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                Text(when {
                    !g.connected -> "away"
                    g.state == Workshop.State.WORKING -> "working"
                    g.state == Workshop.State.WAITING -> "has something for you"
                    else -> "idle"
                }, color = c, fontFamily = WorldLook.pixel, fontSize = 11.sp)
            }
        }
    }
}
