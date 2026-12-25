package com.backspace.feature.voice

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.SportsEsports
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.voice.BackspaceVoiceEngine
import kotlinx.coroutines.delay
import kotlinx.serialization.json.*
import kotlin.math.hypot
import kotlin.random.Random

private data class AndroidGameMeta(
    val id: String,
    val name: String,
    val description: String,
    val icon: String,
    val isMultiplayer: Boolean,
)

private val ANDROID_GAMES = listOf(
    AndroidGameMeta("tictactoe", "Jogo da Velha", "Duelo rápido clássico 3×3.", "⭕", true),
    AndroidGameMeta("battleship", "Batalha Naval", "Afunde a frota inimiga no radar 8×8.", "🚢", true),
    AndroidGameMeta("checkers", "Damas", "Capturas clássicas e coroação de damas.", "🔴", true),
    AndroidGameMeta("chess", "Xadrez", "Tabuleiro 8×8 completo com xeque.", "♟️", true),
    AndroidGameMeta("tetris", "Tetris", "Encaixe blocos e limpe linhas.", "🧱", false),
    AndroidGameMeta("snake", "Snake", "Coma maçãs e cresça sem bater.", "🐍", false),
    AndroidGameMeta("plane1943", "1943 Avião", "Tiro vertical clássico sobre o oceano.", "✈️", false),
    AndroidGameMeta("tank1990", "Tank 1990", "Batalha clássica de tanques protegendo a base.", "🛡️", false),
)

private data class ActivityInviteInfo(
    val sessionId: String,
    val gameId: String,
    val hostId: String,
    val hostName: String,
)

private data class ActiveSessionInfo(
    val sessionId: String,
    val gameId: String,
    val hostId: String,
    val hostName: String,
    val guestId: String?,
    val guestName: String?,
    val role: String, // "host" | "guest" | "solo"
)

private data class ScoreRow(val userId: String, val userName: String, val score: Int)

@Composable
fun CallActivitiesOverlay(
    voiceEngine: BackspaceVoiceEngine,
    myUserId: String,
    myDisplayName: String,
    onClose: () -> Unit,
) {
    val colors = AetherTheme.colors
    var activeGameId by remember { mutableStateOf<String?>(null) }
    var session by remember { mutableStateOf<ActiveSessionInfo?>(null) }
    var invites by remember { mutableStateOf<Map<String, ActivityInviteInfo>>(emptyMap()) }
    var leaderboard by remember { mutableStateOf<Map<String, List<ScoreRow>>>(emptyMap()) }
    var lastIncomingMove by remember { mutableStateOf<Pair<Long, JsonObject>?>(null) }
    var lastIncomingReset by remember { mutableStateOf(0L) }

    val jsonParser = remember { Json { ignoreUnknownKeys = true } }

    fun publish(obj: JsonObject) {
        voiceEngine.publishActivityData(obj.toString())
    }

    fun reportScore(gameId: String, score: Int) {
        if (score <= 0) return
        val cur = leaderboard[gameId].orEmpty().toMutableList()
        val idx = cur.indexOfFirst { it.userId == myUserId }
        if (idx >= 0) {
            if (score > cur[idx].score) cur[idx] = ScoreRow(myUserId, myDisplayName, score) else return
        } else {
            cur.add(ScoreRow(myUserId, myDisplayName, score))
        }
        cur.sortByDescending { it.score }
        leaderboard = leaderboard + (gameId to cur.take(10))
        publish(buildJsonObject {
            put("type", "activity_score")
            put("gameId", gameId)
            put("userId", myUserId)
            put("userName", myDisplayName)
            put("score", score)
        })
    }

    fun sendMove(payload: JsonObject) {
        val s = session ?: return
        if (s.role == "solo") return
        publish(buildJsonObject {
            put("type", "activity_move")
            put("gameId", s.gameId)
            put("sessionId", s.sessionId)
            put("senderId", myUserId)
            put("payload", payload)
        })
    }

    fun sendReset() {
        val s = session ?: return
        if (s.role == "solo") return
        publish(buildJsonObject {
            put("type", "activity_reset")
            put("gameId", s.gameId)
            put("sessionId", s.sessionId)
            put("senderId", myUserId)
        })
    }

    LaunchedEffect(voiceEngine) {
        voiceEngine.activityMessages.collect { raw ->
            val obj = runCatching { jsonParser.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return@collect
            val type = obj["type"]?.jsonPrimitive?.contentOrNull ?: return@collect
            val gameId = obj["gameId"]?.jsonPrimitive?.contentOrNull ?: return@collect
            when (type) {
                "activity_announce" -> {
                    val sid = obj["sessionId"]?.jsonPrimitive?.contentOrNull ?: return@collect
                    val hid = obj["hostId"]?.jsonPrimitive?.contentOrNull ?: return@collect
                    val hname = obj["hostName"]?.jsonPrimitive?.contentOrNull ?: "Jogador"
                    invites = invites + (sid to ActivityInviteInfo(sid, gameId, hid, hname))
                }
                "activity_join" -> {
                    val sid = obj["sessionId"]?.jsonPrimitive?.contentOrNull ?: return@collect
                    val gid = obj["guestId"]?.jsonPrimitive?.contentOrNull ?: return@collect
                    val gname = obj["guestName"]?.jsonPrimitive?.contentOrNull ?: "Jogador"
                    invites = invites - sid
                    val cur = session
                    if (cur != null && cur.sessionId == sid && cur.role == "host") {
                        session = cur.copy(guestId = gid, guestName = gname)
                    }
                }
                "activity_move" -> {
                    val sid = obj["sessionId"]?.jsonPrimitive?.contentOrNull ?: return@collect
                    val payload = obj["payload"]?.jsonObject ?: return@collect
                    if (session?.sessionId == sid) {
                        lastIncomingMove = System.nanoTime() to payload
                    }
                }
                "activity_reset" -> {
                    val sid = obj["sessionId"]?.jsonPrimitive?.contentOrNull ?: return@collect
                    if (session?.sessionId == sid) {
                        lastIncomingReset = System.nanoTime()
                    }
                }
                "activity_leave" -> {
                    val sid = obj["sessionId"]?.jsonPrimitive?.contentOrNull ?: return@collect
                    invites = invites - sid
                    val cur = session
                    if (cur != null && cur.sessionId == sid) {
                        session = if (cur.role == "host") cur.copy(guestId = null, guestName = null)
                        else cur.copy(role = "solo")
                    }
                }
                "activity_score" -> {
                    val uid = obj["userId"]?.jsonPrimitive?.contentOrNull ?: return@collect
                    val uname = obj["userName"]?.jsonPrimitive?.contentOrNull ?: "Jogador"
                    val sc = obj["score"]?.jsonPrimitive?.intOrNull ?: return@collect
                    val cur = leaderboard[gameId].orEmpty().toMutableList()
                    val idx = cur.indexOfFirst { it.userId == uid }
                    if (idx >= 0) {
                        if (sc > cur[idx].score) cur[idx] = ScoreRow(uid, uname, sc)
                    } else {
                        cur.add(ScoreRow(uid, uname, sc))
                    }
                    cur.sortByDescending { it.score }
                    leaderboard = leaderboard + (gameId to cur.take(10))
                }
            }
        }
    }

    val activeMeta = ANDROID_GAMES.firstOrNull { it.id == activeGameId }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = colors.bgBase,
    ) {
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            // Top bar
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.bgChannel)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (activeGameId != null) {
                    IconButton(onClick = {
                        session?.let { s ->
                            if (s.role != "solo") {
                                publish(buildJsonObject {
                                    put("type", "activity_leave")
                                    put("gameId", s.gameId)
                                    put("sessionId", s.sessionId)
                                    put("senderId", myUserId)
                                })
                            }
                        }
                        activeGameId = null
                        session = null
                    }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Voltar", tint = colors.textPrimary)
                    }
                } else {
                    Icon(Icons.Default.SportsEsports, contentDescription = null, tint = colors.accentPrimary)
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = activeMeta?.let { "${it.icon} ${it.name}" } ?: "Atividades da Call",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = colors.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    session?.takeIf { it.role != "solo" }?.let { s ->
                        Text(
                            text = if (s.guestName != null) "${s.hostName} x ${s.guestName}" else "Aguardando alguém da call entrar...",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                IconButton(onClick = onClose) {
                    Icon(Icons.Default.Close, contentDescription = "Fechar", tint = colors.textSecondary)
                }
            }

            if (activeGameId == null) {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    if (invites.isNotEmpty()) {
                        item {
                            Text(
                                "PARTIDAS ABERTAS NA CALL",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.accentMint,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                        invites.values.forEach { inv ->
                            val gm = ANDROID_GAMES.firstOrNull { it.id == inv.gameId }
                            item(key = inv.sessionId) {
                                Surface(
                                    color = colors.accentMint.copy(alpha = 0.14f),
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Row(
                                        modifier = Modifier.padding(12.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                "${gm?.icon ?: "🎮"} ${gm?.name ?: inv.gameId}",
                                                fontWeight = FontWeight.SemiBold,
                                                color = colors.textPrimary,
                                            )
                                            Text(
                                                "Criada por ${inv.hostName}",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = colors.textSecondary,
                                            )
                                        }
                                        Button(onClick = {
                                            invites = invites - inv.sessionId
                                            activeGameId = inv.gameId
                                            session = ActiveSessionInfo(
                                                sessionId = inv.sessionId,
                                                gameId = inv.gameId,
                                                hostId = inv.hostId,
                                                hostName = inv.hostName,
                                                guestId = myUserId,
                                                guestName = myDisplayName,
                                                role = "guest",
                                            )
                                            publish(buildJsonObject {
                                                put("type", "activity_join")
                                                put("gameId", inv.gameId)
                                                put("sessionId", inv.sessionId)
                                                put("guestId", myUserId)
                                                put("guestName", myDisplayName)
                                            })
                                        }) {
                                            Text("Entrar")
                                        }
                                    }
                                }
                            }
                        }
                    }

                    item {
                        Text(
                            "MULTIJOGADOR 1V1 (ONLINE OU BOT)",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.textSecondary,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    ANDROID_GAMES.filter { it.isMultiplayer }.forEach { game ->
                        item(key = game.id) {
                            Surface(
                                color = colors.bgElevated,
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        Text(game.icon, fontSize = 24.sp)
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(game.name, fontWeight = FontWeight.Bold, color = colors.textPrimary)
                                            Text(game.description, style = MaterialTheme.typography.bodySmall, color = colors.textSecondary)
                                        }
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Button(
                                            modifier = Modifier.weight(1f),
                                            onClick = {
                                                val sid = "${game.id}:${System.currentTimeMillis()}:${Random.nextInt(1000, 9999)}"
                                                activeGameId = game.id
                                                session = ActiveSessionInfo(sid, game.id, myUserId, myDisplayName, null, null, "host")
                                                publish(buildJsonObject {
                                                    put("type", "activity_announce")
                                                    put("gameId", game.id)
                                                    put("sessionId", sid)
                                                    put("hostId", myUserId)
                                                    put("hostName", myDisplayName)
                                                })
                                            },
                                        ) { Text("Jogar 1v1") }
                                        OutlinedButton(
                                            onClick = {
                                                activeGameId = game.id
                                                session = ActiveSessionInfo("solo:${game.id}", game.id, myUserId, myDisplayName, null, null, "solo")
                                            },
                                        ) { Text("Contra Bot") }
                                    }
                                }
                            }
                        }
                    }

                    item {
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "ARCADE RETRÔ (RANKING AO VIVO NA CALL)",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.textSecondary,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    ANDROID_GAMES.filter { !it.isMultiplayer }.forEach { game ->
                        val top = leaderboard[game.id]?.firstOrNull()
                        item(key = game.id) {
                            Surface(
                                color = colors.bgElevated,
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    modifier = Modifier.padding(14.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Text(game.icon, fontSize = 24.sp)
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(game.name, fontWeight = FontWeight.Bold, color = colors.textPrimary)
                                        Text(game.description, style = MaterialTheme.typography.bodySmall, color = colors.textSecondary)
                                        if (top != null) {
                                            Text("🏆 ${top.userName}: ${top.score}", style = MaterialTheme.typography.labelSmall, color = colors.accentAmber)
                                        }
                                    }
                                    Button(onClick = {
                                        activeGameId = game.id
                                        session = ActiveSessionInfo("solo:${game.id}", game.id, myUserId, myDisplayName, null, null, "solo")
                                    }) { Text("Jogar") }
                                }
                            }
                        }
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    item {
                        when (activeGameId) {
                            "tictactoe" -> AndroidTicTacToeGame(
                                session = session,
                                incomingMove = lastIncomingMove,
                                incomingReset = lastIncomingReset,
                                onSendMove = ::sendMove,
                                onSendReset = ::sendReset,
                            )
                            "battleship" -> AndroidBattleshipGame(
                                session = session,
                                incomingMove = lastIncomingMove,
                                incomingReset = lastIncomingReset,
                                onSendMove = ::sendMove,
                                onSendReset = ::sendReset,
                            )
                            "checkers" -> AndroidCheckersGame(
                                session = session,
                                incomingMove = lastIncomingMove,
                                incomingReset = lastIncomingReset,
                                onSendMove = ::sendMove,
                                onSendReset = ::sendReset,
                            )
                            "chess" -> AndroidChessGame(
                                session = session,
                                incomingMove = lastIncomingMove,
                                incomingReset = lastIncomingReset,
                                onSendMove = ::sendMove,
                                onSendReset = ::sendReset,
                            )
                            "tetris" -> AndroidTetrisGame(onScore = { reportScore("tetris", it) })
                            "snake" -> AndroidSnakeGame(onScore = { reportScore("snake", it) })
                            "plane1943" -> AndroidPlane1943Game(onScore = { reportScore("plane1943", it) })
                            "tank1990" -> AndroidTank1990Game(onScore = { reportScore("tank1990", it) })
                        }
                    }
                    val scores = leaderboard[activeGameId].orEmpty()
                    if (activeMeta?.isMultiplayer == false && scores.isNotEmpty()) {
                        item {
                            Surface(
                                color = colors.bgElevated,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text("RANKING DA CALL", style = MaterialTheme.typography.labelSmall, color = colors.textSecondary, fontWeight = FontWeight.Bold)
                                    scores.forEachIndexed { i, row ->
                                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                            Text("${i + 1}. ${row.userName}", color = colors.textPrimary, style = MaterialTheme.typography.bodySmall)
                                            Text("${row.score}", color = colors.accentAmber, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.bodySmall)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AndroidTicTacToeGame(
    session: ActiveSessionInfo?,
    incomingMove: Pair<Long, JsonObject>?,
    incomingReset: Long,
    onSendMove: (JsonObject) -> Unit,
    onSendReset: () -> Unit,
) {
    val colors = AetherTheme.colors
    var board by remember { mutableStateOf(List<String?>(9) { null }) }
    var turn by remember { mutableStateOf("X") }
    val isSolo = session == null || session.role == "solo"
    val myMark = if (session?.role == "guest") "O" else "X"
    val waiting = session?.role == "host" && session.guestId == null

    val wins = listOf(
        listOf(0, 1, 2), listOf(3, 4, 5), listOf(6, 7, 8),
        listOf(0, 3, 6), listOf(1, 4, 7), listOf(2, 5, 8),
        listOf(0, 4, 8), listOf(2, 4, 6),
    )
    val winner = remember(board) {
        wins.firstOrNull { (a, b, c) -> board[a] != null && board[a] == board[b] && board[a] == board[c] }
            ?.let { board[it[0]] }
            ?: if (board.all { it != null }) "draw" else null
    }
    val myTurn = winner == null && !waiting && (if (isSolo) turn == "X" else turn == myMark)

    LaunchedEffect(incomingMove) {
        val obj = incomingMove?.second ?: return@LaunchedEffect
        val idx = obj["index"]?.jsonPrimitive?.intOrNull ?: return@LaunchedEffect
        val mark = obj["mark"]?.jsonPrimitive?.contentOrNull ?: return@LaunchedEffect
        if (idx in 0..8 && board[idx] == null) {
            board = board.toMutableList().also { it[idx] = mark }
            turn = if (mark == "X") "O" else "X"
        }
    }
    LaunchedEffect(incomingReset) {
        if (incomingReset > 0L) {
            board = List(9) { null }
            turn = "X"
        }
    }
    LaunchedEffect(isSolo, winner, turn) {
        if (isSolo && winner == null && turn == "O") {
            delay(320)
            val empty = board.indices.filter { board[it] == null }
            val pick = empty.firstOrNull { idx ->
                val test = board.toMutableList().also { it[idx] = "O" }
                wins.any { (a, b, c) -> test[a] == "O" && test[b] == "O" && test[c] == "O" }
            } ?: empty.firstOrNull { idx ->
                val test = board.toMutableList().also { it[idx] = "X" }
                wins.any { (a, b, c) -> test[a] == "X" && test[b] == "X" && test[c] == "X" }
            } ?: if (board[4] == null) 4 else empty.randomOrNull()
            if (pick != null) {
                board = board.toMutableList().also { it[pick] = "O" }
                turn = "X"
            }
        }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            val status = when {
                waiting -> "Aguardando oponente..."
                winner == "draw" -> "Empate!"
                winner != null -> if (winner == myMark) "Você venceu!" else "Você perdeu!"
                myTurn -> "Sua vez ($myMark)"
                else -> "Vez do oponente..."
            }
            Text(status, fontWeight = FontWeight.SemiBold, color = colors.textPrimary)
            TextButton(onClick = {
                board = List(9) { null }
                turn = "X"
                if (!isSolo) onSendReset()
            }) { Text("Reiniciar") }
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (r in 0..2) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (c in 0..2) {
                        val idx = r * 3 + c
                        val cell = board[idx]
                        Box(
                            modifier = Modifier
                                .size(92.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(colors.bgElevated)
                                .border(1.dp, Color.White.copy(alpha = 0.08f), RoundedCornerShape(14.dp))
                                .clickable(enabled = myTurn && cell == null) {
                                    board = board.toMutableList().also { it[idx] = myMark }
                                    turn = if (myMark == "X") "O" else "X"
                                    if (!isSolo) {
                                        onSendMove(buildJsonObject {
                                            put("index", idx)
                                            put("mark", myMark)
                                        })
                                    }
                                },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = cell.orEmpty(),
                                fontSize = 36.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (cell == "X") colors.accentPrimary else colors.accentAmber,
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun randomFleet8x8(): MutableList<Int> {
    val g = MutableList(64) { 0 }
    for (len in listOf(4, 3, 3, 2, 2)) {
        var placed = false
        repeat(150) {
            if (placed) return@repeat
            val h = Random.nextBoolean()
            val r = Random.nextInt(if (h) 8 else 9 - len)
            val c = Random.nextInt(if (h) 9 - len else 8)
            val cells = (0 until len).map { (r + if (h) 0 else it) * 8 + (c + if (h) it else 0) }
            if (cells.all { g[it] == 0 }) {
                cells.forEach { g[it] = 1 }
                placed = true
            }
        }
    }
    return g
}

@Composable
private fun AndroidBattleshipGame(
    session: ActiveSessionInfo?,
    incomingMove: Pair<Long, JsonObject>?,
    incomingReset: Long,
    onSendMove: (JsonObject) -> Unit,
    onSendReset: () -> Unit,
) {
    val colors = AetherTheme.colors
    val isSolo = session == null || session.role == "solo"
    val waiting = session?.role == "host" && session.guestId == null
    var myBoard by remember { mutableStateOf(randomFleet8x8().toList()) }
    var enemyBoard by remember { mutableStateOf(if (isSolo) randomFleet8x8().toList() else List(64) { 0 }) }
    var myTurn by remember { mutableStateOf(session?.role != "guest") }
    var winner by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(incomingMove) {
        val obj = incomingMove?.second ?: return@LaunchedEffect
        val kind = obj["kind"]?.jsonPrimitive?.contentOrNull ?: return@LaunchedEffect
        val idx = obj["index"]?.jsonPrimitive?.intOrNull ?: return@LaunchedEffect
        if (idx !in 0..63) return@LaunchedEffect
        if (kind == "shot") {
            val hit = myBoard[idx] == 1
            val next = myBoard.toMutableList().also { it[idx] = if (hit) 3 else 2 }
            val defeated = next.none { it == 1 }
            myBoard = next
            onSendMove(buildJsonObject {
                put("kind", "result")
                put("index", idx)
                put("hit", hit)
                put("defeated", defeated)
            })
            if (defeated) winner = "opponent"
            myTurn = true
        } else if (kind == "result") {
            val hit = obj["hit"]?.jsonPrimitive?.booleanOrNull ?: false
            val defeated = obj["defeated"]?.jsonPrimitive?.booleanOrNull ?: false
            enemyBoard = enemyBoard.toMutableList().also { it[idx] = if (hit) 3 else 2 }
            if (defeated) winner = "me"
        }
    }
    LaunchedEffect(incomingReset) {
        if (incomingReset > 0L) {
            myBoard = randomFleet8x8()
            enemyBoard = if (isSolo) randomFleet8x8() else List(64) { 0 }
            myTurn = session?.role != "guest"
            winner = null
        }
    }
    LaunchedEffect(isSolo, myTurn, winner) {
        if (isSolo && !myTurn && winner == null) {
            delay(320)
            val candidates = myBoard.indices.filter { myBoard[it] == 0 || myBoard[it] == 1 }
            val pick = candidates.randomOrNull()
            if (pick != null) {
                val next = myBoard.toMutableList().also { it[pick] = if (myBoard[pick] == 1) 3 else 2 }
                myBoard = next
                if (next.none { it == 1 }) winner = "opponent"
            }
            myTurn = true
        }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            val status = when {
                waiting -> "Aguardando oponente..."
                winner == "me" -> "Você venceu!"
                winner == "opponent" -> "Você perdeu!"
                myTurn -> "Sua vez de atirar"
                else -> "Vez do oponente..."
            }
            Text(status, fontWeight = FontWeight.SemiBold, color = colors.textPrimary)
            TextButton(onClick = {
                myBoard = randomFleet8x8()
                enemyBoard = if (isSolo) randomFleet8x8() else List(64) { 0 }
                myTurn = session?.role != "guest"
                winner = null
                if (!isSolo) onSendReset()
            }) { Text("Reiniciar") }
        }
        Text("Radar Inimigo", style = MaterialTheme.typography.labelSmall, color = colors.textSecondary)
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            for (r in 0..7) {
                Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    for (c in 0..7) {
                        val idx = r * 8 + c
                        val cell = enemyBoard[idx]
                        Box(
                            modifier = Modifier
                                .size(34.dp)
                                .clip(RoundedCornerShape(6.dp))
                                .background(
                                    when (cell) {
                                        3 -> colors.accentPeach
                                        2 -> Color.White.copy(alpha = 0.12f)
                                        else -> Color(0xFF0C3559)
                                    },
                                )
                                .clickable(enabled = winner == null && !waiting && myTurn && cell != 2 && cell != 3) {
                                    if (isSolo) {
                                        val hit = cell == 1
                                        val next = enemyBoard.toMutableList().also { it[idx] = if (hit) 3 else 2 }
                                        enemyBoard = next
                                        if (next.none { it == 1 }) winner = "me" else myTurn = false
                                    } else {
                                        myTurn = false
                                        onSendMove(buildJsonObject {
                                            put("kind", "shot")
                                            put("index", idx)
                                        })
                                    }
                                },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(if (cell == 3) "✕" else if (cell == 2) "•" else "", color = Color.White, fontSize = 12.sp)
                        }
                    }
                }
            }
        }
        Text("Sua Frota (${myBoard.count { it == 1 }})", style = MaterialTheme.typography.labelSmall, color = colors.textSecondary)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            for (r in 0..7) {
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    for (c in 0..7) {
                        val cell = myBoard[r * 8 + c]
                        Box(
                            modifier = Modifier
                                .size(24.dp)
                                .clip(RoundedCornerShape(4.dp))
                                .background(
                                    when (cell) {
                                        3 -> colors.accentPeach
                                        1 -> colors.accentPrimary.copy(alpha = 0.7f)
                                        2 -> Color.White.copy(alpha = 0.12f)
                                        else -> Color(0xFF092540)
                                    },
                                ),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun AndroidCheckersGame(
    session: ActiveSessionInfo?,
    incomingMove: Pair<Long, JsonObject>?,
    incomingReset: Long,
    onSendMove: (JsonObject) -> Unit,
    onSendReset: () -> Unit,
) {
    val colors = AetherTheme.colors
    fun initCheckers(): List<String?> = List(64) { i ->
        val r = i / 8
        val c = i % 8
        if ((r + c) % 2 == 1) {
            when {
                r < 3 -> "b"
                r > 4 -> "r"
                else -> null
            }
        } else null
    }
    fun sideOf(p: String?) = when (p) { "r", "R" -> "r"; "b", "B" -> "b"; else -> null }
    fun legalMoves(b: List<String?>, side: String): List<Triple<Int, Int, Int?>> {
        val caps = mutableListOf<Triple<Int, Int, Int?>>()
        val norms = mutableListOf<Triple<Int, Int, Int?>>()
        for (i in 0..63) {
            val p = b[i] ?: continue
            if (sideOf(p) != side) continue
            val r = i / 8
            val c = i % 8
            val dirs = if (p == "R" || p == "B") listOf(-1 to -1, -1 to 1, 1 to -1, 1 to 1)
            else if (side == "r") listOf(-1 to -1, -1 to 1) else listOf(1 to -1, 1 to 1)
            for ((dr, dc) in dirs) {
                val nr = r + dr
                val nc = c + dc
                if (nr in 0..7 && nc in 0..7) {
                    val ni = nr * 8 + nc
                    if (b[ni] == null) norms.add(Triple(i, ni, null))
                    else if (sideOf(b[ni]) != side) {
                        val jr = nr + dr
                        val jc = nc + dc
                        if (jr in 0..7 && jc in 0..7 && b[jr * 8 + jc] == null) {
                            caps.add(Triple(i, jr * 8 + jc, ni))
                        }
                    }
                }
            }
        }
        return if (caps.isNotEmpty()) caps else norms
    }
    fun applyM(b: List<String?>, m: Triple<Int, Int, Int?>): List<String?> {
        val next = b.toMutableList()
        var p = next[m.first]
        next[m.first] = null
        m.third?.let { next[it] = null }
        val toR = m.second / 8
        if (p == "r" && toR == 0) p = "R"
        if (p == "b" && toR == 7) p = "B"
        next[m.second] = p
        return next
    }

    val isSolo = session == null || session.role == "solo"
    val mySide = if (session?.role == "guest") "b" else "r"
    val waiting = session?.role == "host" && session.guestId == null
    var board by remember { mutableStateOf(initCheckers()) }
    var turn by remember { mutableStateOf("r") }
    var selected by remember { mutableStateOf<Int?>(null) }

    val moves = remember(board, turn) { legalMoves(board, turn) }
    val winner = if (moves.isEmpty()) (if (turn == "r") "b" else "r") else null
    val myTurn = winner == null && !waiting && (if (isSolo) turn == "r" else turn == mySide)
    val selMoves = remember(moves, selected) { selected?.let { s -> moves.filter { it.first == s } }.orEmpty() }

    LaunchedEffect(incomingMove) {
        val obj = incomingMove?.second ?: return@LaunchedEffect
        val from = obj["from"]?.jsonPrimitive?.intOrNull ?: return@LaunchedEffect
        val to = obj["to"]?.jsonPrimitive?.intOrNull ?: return@LaunchedEffect
        val cap = obj["capture"]?.jsonPrimitive?.intOrNull
        board = applyM(board, Triple(from, to, cap))
        turn = if (turn == "r") "b" else "r"
        selected = null
    }
    LaunchedEffect(incomingReset) {
        if (incomingReset > 0L) { board = initCheckers(); turn = "r"; selected = null }
    }
    LaunchedEffect(isSolo, winner, turn, board) {
        if (isSolo && winner == null && turn == "b") {
            delay(360)
            val botMoves = legalMoves(board, "b")
            botMoves.randomOrNull()?.let {
                board = applyM(board, it)
                turn = "r"
            }
        }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text(
                when {
                    waiting -> "Aguardando oponente..."
                    winner != null -> if (winner == mySide) "Você venceu!" else "Você perdeu!"
                    myTurn -> "Sua vez"
                    else -> "Vez do oponente..."
                },
                fontWeight = FontWeight.SemiBold,
                color = colors.textPrimary,
            )
            TextButton(onClick = { board = initCheckers(); turn = "r"; selected = null; if (!isSolo) onSendReset() }) { Text("Reiniciar") }
        }
        Column {
            for (r in 0..7) {
                Row {
                    for (c in 0..7) {
                        val idx = r * 8 + c
                        val dark = (r + c) % 2 == 1
                        val piece = board[idx]
                        val isTarget = selMoves.any { it.second == idx }
                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .background(
                                    when {
                                        isTarget -> colors.accentMint.copy(alpha = 0.45f)
                                        selected == idx -> colors.accentPrimary.copy(alpha = 0.45f)
                                        dark -> Color(0xFF1E293B)
                                        else -> Color(0xFF475569)
                                    },
                                )
                                .clickable(enabled = myTurn) {
                                    val mv = selMoves.firstOrNull { it.second == idx }
                                    if (mv != null) {
                                        board = applyM(board, mv)
                                        turn = if (turn == "r") "b" else "r"
                                        selected = null
                                        if (!isSolo) {
                                            onSendMove(buildJsonObject {
                                                put("from", mv.first)
                                                put("to", mv.second)
                                                mv.third?.let { put("capture", it) }
                                            })
                                        }
                                    } else if (sideOf(piece) == turn && moves.any { it.first == idx }) {
                                        selected = if (selected == idx) null else idx
                                    } else {
                                        selected = null
                                    }
                                },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (piece != null) {
                                Box(
                                    modifier = Modifier
                                        .size(30.dp)
                                        .clip(CircleShape)
                                        .background(if (sideOf(piece) == "r") Color(0xFFF43F5E) else Color(0xFF18181B))
                                        .border(2.dp, if (sideOf(piece) == "r") Color(0xFFFDA4AF) else Color(0xFF71717A), CircleShape),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    if (piece == "R" || piece == "B") Text("♛", fontSize = 13.sp, color = Color(0xFFFDE047))
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AndroidChessGame(
    session: ActiveSessionInfo?,
    incomingMove: Pair<Long, JsonObject>?,
    incomingReset: Long,
    onSendMove: (JsonObject) -> Unit,
    onSendReset: () -> Unit,
) {
    val colors = AetherTheme.colors
    val glyphs = mapOf(
        "K" to "♔", "Q" to "♕", "R" to "♖", "B" to "♗", "N" to "♘", "P" to "♙",
        "k" to "♚", "q" to "♛", "r" to "♜", "b" to "♝", "n" to "♞", "p" to "♟",
    )
    fun initBoard(): List<String?> = listOf(
        "r", "n", "b", "q", "k", "b", "n", "r",
        "p", "p", "p", "p", "p", "p", "p", "p",
        null, null, null, null, null, null, null, null,
        null, null, null, null, null, null, null, null,
        null, null, null, null, null, null, null, null,
        null, null, null, null, null, null, null, null,
        "P", "P", "P", "P", "P", "P", "P", "P",
        "R", "N", "B", "Q", "K", "B", "N", "R",
    )
    fun sideOf(p: String?) = if (p == null) null else if (p == p.uppercase()) "w" else "b"
    fun applyM(b: List<String?>, from: Int, to: Int): List<String?> {
        val next = b.toMutableList()
        var p = next[from]
        next[from] = null
        val r = to / 8
        if (p == "P" && r == 0) p = "Q"
        if (p == "p" && r == 7) p = "q"
        next[to] = p
        return next
    }
    fun pseudoMoves(b: List<String?>, side: String): List<Pair<Int, Int>> {
        val out = mutableListOf<Pair<Int, Int>>()
        for (i in 0..63) {
            val p = b[i] ?: continue
            if (sideOf(p) != side) continue
            val r = i / 8
            val c = i % 8
            when (p.lowercase()) {
                "p" -> {
                    val dir = if (side == "w") -1 else 1
                    val startR = if (side == "w") 6 else 1
                    val nr = r + dir
                    if (nr in 0..7 && b[nr * 8 + c] == null) {
                        out.add(i to nr * 8 + c)
                        if (r == startR && b[(r + dir * 2) * 8 + c] == null) out.add(i to (r + dir * 2) * 8 + c)
                    }
                    for (dc in listOf(-1, 1)) {
                        val nc = c + dc
                        if (nr in 0..7 && nc in 0..7 && b[nr * 8 + nc] != null && sideOf(b[nr * 8 + nc]) != side) {
                            out.add(i to nr * 8 + nc)
                        }
                    }
                }
                "n" -> for ((dr, dc) in listOf(-2 to -1, -2 to 1, -1 to -2, -1 to 2, 1 to -2, 1 to 2, 2 to -1, 2 to 1)) {
                    val nr = r + dr; val nc = c + dc
                    if (nr in 0..7 && nc in 0..7 && sideOf(b[nr * 8 + nc]) != side) out.add(i to nr * 8 + nc)
                }
                "k" -> for (dr in -1..1) for (dc in -1..1) if (dr != 0 || dc != 0) {
                    val nr = r + dr; val nc = c + dc
                    if (nr in 0..7 && nc in 0..7 && sideOf(b[nr * 8 + nc]) != side) out.add(i to nr * 8 + nc)
                }
                else -> {
                    val dirs = mutableListOf<Pair<Int, Int>>()
                    if (p.lowercase() == "r" || p.lowercase() == "q") dirs.addAll(listOf(-1 to 0, 1 to 0, 0 to -1, 0 to 1))
                    if (p.lowercase() == "b" || p.lowercase() == "q") dirs.addAll(listOf(-1 to -1, -1 to 1, 1 to -1, 1 to 1))
                    for ((dr, dc) in dirs) {
                        var nr = r + dr; var nc = c + dc
                        while (nr in 0..7 && nc in 0..7) {
                            val t = b[nr * 8 + nc]
                            if (t == null) out.add(i to nr * 8 + nc)
                            else { if (sideOf(t) != side) out.add(i to nr * 8 + nc); break }
                            nr += dr; nc += dc
                        }
                    }
                }
            }
        }
        return out
    }
    fun inCheck(b: List<String?>, side: String): Boolean {
        val kIdx = b.indexOf(if (side == "w") "K" else "k")
        if (kIdx < 0) return true
        return pseudoMoves(b, if (side == "w") "b" else "w").any { it.second == kIdx }
    }
    fun legalMoves(b: List<String?>, side: String) = pseudoMoves(b, side).filter { !inCheck(applyM(b, it.first, it.second), side) }

    val isSolo = session == null || session.role == "solo"
    val mySide = if (session?.role == "guest") "b" else "w"
    val waiting = session?.role == "host" && session.guestId == null
    var board by remember { mutableStateOf(initBoard()) }
    var turn by remember { mutableStateOf("w") }
    var selected by remember { mutableStateOf<Int?>(null) }

    val moves = remember(board, turn) { legalMoves(board, turn) }
    val check = remember(board, turn) { inCheck(board, turn) }
    val result = if (moves.isEmpty()) (if (check) (if (turn == "w") "b" else "w") else "draw") else null
    val myTurn = result == null && !waiting && (if (isSolo) turn == "w" else turn == mySide)
    val selMoves = remember(moves, selected) { selected?.let { s -> moves.filter { it.first == s } }.orEmpty() }

    LaunchedEffect(incomingMove) {
        val obj = incomingMove?.second ?: return@LaunchedEffect
        val from = obj["from"]?.jsonPrimitive?.intOrNull ?: return@LaunchedEffect
        val to = obj["to"]?.jsonPrimitive?.intOrNull ?: return@LaunchedEffect
        board = applyM(board, from, to)
        turn = if (turn == "w") "b" else "w"
        selected = null
    }
    LaunchedEffect(incomingReset) {
        if (incomingReset > 0L) { board = initBoard(); turn = "w"; selected = null }
    }
    LaunchedEffect(isSolo, result, turn, board) {
        if (isSolo && result == null && turn == "b") {
            delay(380)
            val botMoves = legalMoves(board, "b")
            val vals = mapOf("p" to 1, "n" to 3, "b" to 3, "r" to 5, "q" to 9, "k" to 100)
            val pick = botMoves.maxByOrNull { (_, to) -> vals[board[to]?.lowercase()] ?: 0 } ?: botMoves.randomOrNull()
            if (pick != null) {
                board = applyM(board, pick.first, pick.second)
                turn = "w"
            }
        }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text(
                when {
                    waiting -> "Aguardando oponente..."
                    result == "draw" -> "Empate!"
                    result != null -> if (result == mySide) "Você venceu!" else "Você perdeu!"
                    myTurn -> if (check) "Sua vez (Xeque!)" else "Sua vez"
                    else -> "Vez do oponente..."
                },
                fontWeight = FontWeight.SemiBold,
                color = colors.textPrimary,
            )
            TextButton(onClick = { board = initBoard(); turn = "w"; selected = null; if (!isSolo) onSendReset() }) { Text("Reiniciar") }
        }
        Column {
            for (r in 0..7) {
                Row {
                    for (c in 0..7) {
                        val idx = r * 8 + c
                        val dark = (r + c) % 2 == 1
                        val piece = board[idx]
                        val isTarget = selMoves.any { it.second == idx }
                        Box(
                            modifier = Modifier
                                .size(41.dp)
                                .background(
                                    when {
                                        isTarget -> colors.accentMint.copy(alpha = 0.45f)
                                        selected == idx -> colors.accentPrimary.copy(alpha = 0.45f)
                                        dark -> Color(0xFF334155)
                                        else -> Color(0xFF94A3B8)
                                    },
                                )
                                .clickable(enabled = myTurn) {
                                    val mv = selMoves.firstOrNull { it.second == idx }
                                    if (mv != null) {
                                        board = applyM(board, mv.first, mv.second)
                                        turn = if (turn == "w") "b" else "w"
                                        selected = null
                                        if (!isSolo) {
                                            onSendMove(buildJsonObject {
                                                put("from", mv.first)
                                                put("to", mv.second)
                                            })
                                        }
                                    } else if (sideOf(piece) == turn && moves.any { it.first == idx }) {
                                        selected = if (selected == idx) null else idx
                                    } else {
                                        selected = null
                                    }
                                },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (piece != null) {
                                Text(
                                    text = glyphs[piece].orEmpty(),
                                    fontSize = 24.sp,
                                    color = if (sideOf(piece) == "w") Color.White else Color(0xFF09090B),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TouchPadControls(
    onUp: () -> Unit,
    onDown: () -> Unit,
    onLeft: () -> Unit,
    onRight: () -> Unit,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    val colors = AetherTheme.colors
    @Composable
    fun PadBtn(label: String, onClick: () -> Unit) {
        Box(
            modifier = Modifier
                .size(48.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(colors.bgElevated)
                .border(1.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(12.dp))
                .clickable(onClick = onClick),
            contentAlignment = Alignment.Center,
        ) { Text(label, color = colors.textPrimary, fontWeight = FontWeight.Bold, fontSize = 16.sp) }
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(24.dp)) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            PadBtn("▲", onUp)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                PadBtn("◀", onLeft)
                PadBtn("▼", onDown)
                PadBtn("▶", onRight)
            }
        }
        if (actionLabel != null && onAction != null) {
            Box(
                modifier = Modifier
                    .size(58.dp)
                    .clip(CircleShape)
                    .background(colors.accentPrimary.copy(alpha = 0.28f))
                    .border(1.dp, colors.accentPrimary, CircleShape)
                    .clickable(onClick = onAction),
                contentAlignment = Alignment.Center,
            ) { Text(actionLabel, fontSize = 20.sp, color = colors.accentPrimary, fontWeight = FontWeight.Bold) }
        }
    }
}

@Composable
private fun AndroidSnakeGame(onScore: (Int) -> Unit) {
    val colors = AetherTheme.colors
    val grid = 16
    var snake by remember { mutableStateOf(listOf(8 to 8, 7 to 8, 6 to 8)) }
    var dir by remember { mutableStateOf(1 to 0) }
    var food by remember { mutableStateOf(12 to 8) }
    var score by remember { mutableStateOf(0) }
    var over by remember { mutableStateOf(false) }

    LaunchedEffect(over) {
        while (!over) {
            delay((165L - (score / 50) * 8L).coerceAtLeast(75L))
            val head = snake.first()
            val next = (head.first + dir.first) to (head.second + dir.second)
            if (next.first !in 0 until grid || next.second !in 0 until grid || next in snake) {
                over = true
                onScore(score)
            } else {
                val ate = next == food
                snake = if (ate) listOf(next) + snake else listOf(next) + snake.dropLast(1)
                if (ate) {
                    score += 10
                    onScore(score)
                    food = (0 until grid).flatMap { x -> (0 until grid).map { y -> x to y } }
                        .filter { it !in snake }.randomOrNull() ?: (0 to 0)
                }
            }
        }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Pontos: $score", fontWeight = FontWeight.Bold, color = colors.textPrimary)
            IconButton(onClick = { snake = listOf(8 to 8, 7 to 8, 6 to 8); dir = 1 to 0; score = 0; over = false }) {
                Icon(Icons.Default.Refresh, contentDescription = "Reiniciar", tint = colors.textPrimary)
            }
        }
        Box(modifier = Modifier.size(288.dp).clip(RoundedCornerShape(10.dp)).background(Color(0xFF0D1410))) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val cell = size.width / grid
                drawCircle(Color(0xFFFF5252), radius = cell * 0.38f, center = Offset((food.first + 0.5f) * cell, (food.second + 0.5f) * cell))
                snake.forEachIndexed { i, (x, y) ->
                    drawRect(if (i == 0) Color(0xFF69F0AE) else Color(0xFF00C853), Offset(x * cell + 1f, y * cell + 1f), Size(cell - 2f, cell - 2f))
                }
            }
            if (over) {
                Box(modifier = Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.65f)), contentAlignment = Alignment.Center) {
                    Text("Fim de Jogo", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 20.sp)
                }
            }
        }
        TouchPadControls(
            onUp = { if (dir.second == 0) dir = 0 to -1 },
            onDown = { if (dir.second == 0) dir = 0 to 1 },
            onLeft = { if (dir.first == 0) dir = -1 to 0 },
            onRight = { if (dir.first == 0) dir = 1 to 0 },
        )
    }
}

@Composable
private fun AndroidTetrisGame(onScore: (Int) -> Unit) {
    val colors = AetherTheme.colors
    val cols = 10
    val rows = 18
    val shapes = listOf(
        listOf(listOf(1, 1, 1, 1)),
        listOf(listOf(1, 1), listOf(1, 1)),
        listOf(listOf(0, 1, 0), listOf(1, 1, 1)),
        listOf(listOf(1, 0, 0), listOf(1, 1, 1)),
        listOf(listOf(0, 0, 1), listOf(1, 1, 1)),
        listOf(listOf(0, 1, 1), listOf(1, 1, 0)),
        listOf(listOf(1, 1, 0), listOf(0, 1, 1)),
    )
    val palette = listOf(Color(0xFF00E5FF), Color(0xFFFFD600), Color(0xFFB388FF), Color(0xFFFF9100), Color(0xFF448AFF), Color(0xFF00E676), Color(0xFFFF5252))

    var board by remember { mutableStateOf(List(rows) { List<Color?>(cols) { null } }) }
    var shape by remember { mutableStateOf(shapes[0]) }
    var pColor by remember { mutableStateOf(palette[0]) }
    var px by remember { mutableStateOf(3) }
    var py by remember { mutableStateOf(0) }
    var score by remember { mutableStateOf(0) }
    var over by remember { mutableStateOf(false) }

    fun collides(s: List<List<Int>>, nx: Int, ny: Int): Boolean {
        for (r in s.indices) for (c in s[r].indices) if (s[r][c] == 1) {
            val x = nx + c; val y = ny + r
            if (x !in 0 until cols || y >= rows) return true
            if (y >= 0 && board[y][x] != null) return true
        }
        return false
    }
    fun spawn() {
        val idx = Random.nextInt(shapes.size)
        shape = shapes[idx]; pColor = palette[idx]; px = (cols - shape[0].size) / 2; py = 0
        if (collides(shape, px, py)) { over = true; onScore(score) }
    }
    fun lock() {
        val mut = board.map { it.toMutableList() }.toMutableList()
        for (r in shape.indices) for (c in shape[r].indices) if (shape[r][c] == 1 && py + r in 0 until rows) {
            mut[py + r][px + c] = pColor
        }
        val remaining = mut.filter { row -> row.any { it == null } }.toMutableList()
        val cleared = rows - remaining.size
        repeat(cleared) { remaining.add(0, MutableList(cols) { null }) }
        board = remaining
        if (cleared > 0) {
            score += listOf(0, 100, 300, 500, 800).getOrElse(cleared) { cleared * 200 }
            onScore(score)
        }
        spawn()
    }

    LaunchedEffect(over) {
        while (!over) {
            delay(460L)
            if (!collides(shape, px, py + 1)) py++ else lock()
        }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Pontos: $score", fontWeight = FontWeight.Bold, color = colors.textPrimary)
            IconButton(onClick = { board = List(rows) { List(cols) { null } }; score = 0; over = false; spawn() }) {
                Icon(Icons.Default.Refresh, contentDescription = "Reiniciar", tint = colors.textPrimary)
            }
        }
        Box(modifier = Modifier.size(200.dp, 360.dp).clip(RoundedCornerShape(10.dp)).background(Color(0xFF0F1219))) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val cell = size.width / cols
                for (r in 0 until rows) for (c in 0 until cols) {
                    board[r][c]?.let { drawRect(it, Offset(c * cell + 1f, r * cell + 1f), Size(cell - 2f, cell - 2f)) }
                }
                for (r in shape.indices) for (c in shape[r].indices) if (shape[r][c] == 1) {
                    drawRect(pColor, Offset((px + c) * cell + 1f, (py + r) * cell + 1f), Size(cell - 2f, cell - 2f))
                }
            }
            if (over) {
                Box(modifier = Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.65f)), contentAlignment = Alignment.Center) {
                    Text("Fim de Jogo", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                }
            }
        }
        TouchPadControls(
            onUp = {
                val rot = List(shape[0].size) { c -> List(shape.size) { r -> shape[shape.size - 1 - r][c] } }
                if (!collides(rot, px, py)) shape = rot
            },
            onDown = { if (!over && !collides(shape, px, py + 1)) py++ },
            onLeft = { if (!over && !collides(shape, px - 1, py)) px-- },
            onRight = { if (!over && !collides(shape, px + 1, py)) px++ },
            actionLabel = "⤓",
            onAction = {
                if (!over) {
                    while (!collides(shape, px, py + 1)) py++
                    lock()
                }
            },
        )
    }
}

@Composable
private fun AndroidPlane1943Game(onScore: (Int) -> Unit) {
    val colors = AetherTheme.colors
    var playerX by remember { mutableStateOf(0.5f) }
    var playerY by remember { mutableStateOf(0.84f) }
    var bullets by remember { mutableStateOf(emptyList<Offset>()) }
    var enemies by remember { mutableStateOf(emptyList<Offset>()) }
    var hp by remember { mutableStateOf(5) }
    var score by remember { mutableStateOf(0) }
    var over by remember { mutableStateOf(false) }

    LaunchedEffect(over) {
        var tick = 0
        while (!over) {
            delay(33L)
            tick++
            val nextB = bullets.map { Offset(it.x, it.y - 0.04f) }.filter { it.y > 0f }.toMutableList()
            if (tick % 6 == 0) nextB.add(Offset(playerX, playerY - 0.05f))
            val nextE = enemies.map { Offset(it.x, it.y + 0.015f) }.filter { it.y < 1.05f }.toMutableList()
            if (tick % 26 == 0) nextE.add(Offset(Random.nextFloat() * 0.84f + 0.08f, 0f))

            val deadE = mutableSetOf<Int>()
            val deadB = mutableSetOf<Int>()
            for (bi in nextB.indices) for (ei in nextE.indices) {
                if (ei !in deadE && hypot(nextB[bi].x - nextE[ei].x, nextB[bi].y - nextE[ei].y) < 0.07f) {
                    deadE.add(ei); deadB.add(bi); score += 50; onScore(score)
                }
            }
            val hitPlayer = nextE.indices.filter { it !in deadE && hypot(nextE[it].x - playerX, nextE[it].y - playerY) < 0.08f }
            if (hitPlayer.isNotEmpty()) {
                deadE.addAll(hitPlayer)
                hp--
                if (hp <= 0) { over = true; onScore(score) }
            }
            bullets = nextB.filterIndexed { i, _ -> i !in deadB }
            enemies = nextE.filterIndexed { i, _ -> i !in deadE }
        }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Pontos: $score · ${"♥".repeat(hp.coerceAtLeast(0))}", fontWeight = FontWeight.Bold, color = colors.textPrimary)
            IconButton(onClick = { playerX = 0.5f; playerY = 0.84f; bullets = emptyList(); enemies = emptyList(); hp = 5; score = 0; over = false }) {
                Icon(Icons.Default.Refresh, contentDescription = "Reiniciar", tint = colors.textPrimary)
            }
        }
        Box(modifier = Modifier.size(280.dp, 340.dp).clip(RoundedCornerShape(10.dp)).background(Color(0xFF0C3559))) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                bullets.forEach { drawCircle(Color(0xFFFFF176), 5f, Offset(it.x * size.width, it.y * size.height)) }
                enemies.forEach { drawRect(Color(0xFFFF7043), Offset(it.x * size.width - 14f, it.y * size.height - 10f), Size(28f, 20f)) }
                drawRect(Color(0xFF4FC3F7), Offset(playerX * size.width - 16f, playerY * size.height - 12f), Size(32f, 24f))
            }
            if (over) {
                Box(modifier = Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.65f)), contentAlignment = Alignment.Center) {
                    Text("Fim de Jogo", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 20.sp)
                }
            }
        }
        TouchPadControls(
            onUp = { playerY = (playerY - 0.08f).coerceAtLeast(0.1f) },
            onDown = { playerY = (playerY + 0.08f).coerceAtMost(0.92f) },
            onLeft = { playerX = (playerX - 0.09f).coerceAtLeast(0.08f) },
            onRight = { playerX = (playerX + 0.09f).coerceAtMost(0.92f) },
        )
    }
}

@Composable
private fun AndroidTank1990Game(onScore: (Int) -> Unit) {
    val colors = AetherTheme.colors
    val grid = 11
    var px by remember { mutableStateOf(4) }
    var py by remember { mutableStateOf(10) }
    var pDir by remember { mutableStateOf(0) } // 0=up,1=right,2=down,3=left
    var enemies by remember { mutableStateOf(listOf(0 to 0, 5 to 0, 10 to 0)) }
    var shells by remember { mutableStateOf(emptyList<Triple<Int, Int, Int>>()) }
    var score by remember { mutableStateOf(0) }
    var over by remember { mutableStateOf(false) }

    val dx = listOf(0, 1, 0, -1)
    val dy = listOf(-1, 0, 1, 0)

    LaunchedEffect(over) {
        var tick = 0
        while (!over) {
            delay(180L)
            tick++
            val movedShells = shells.map { (x, y, d) -> Triple(x + dx[d], y + dy[d], d) }
                .filter { (x, y, _) -> x in 0 until grid && y in 0 until grid }
            val hitCoords = mutableSetOf<Pair<Int, Int>>()
            val nextEnemies = enemies.filter { e ->
                val hit = movedShells.any { it.first == e.first && it.second == e.second }
                if (hit) { hitCoords.add(e); score += 100; onScore(score) }
                !hit
            }.toMutableList()
            shells = movedShells.filter { (x, y, _) -> (x to y) !in hitCoords }

            if (tick % 4 == 0) {
                for (i in nextEnemies.indices) {
                    val (ex, ey) = nextEnemies[i]
                    val ny = (ey + 1).coerceAtMost(grid - 1)
                    nextEnemies[i] = ex to ny
                    if (ex == 5 && ny == grid - 1) { over = true; onScore(score) }
                }
            }
            if (nextEnemies.size < 3 && tick % 10 == 0) {
                nextEnemies.add(listOf(0, 5, 10).random() to 0)
            }
            enemies = nextEnemies
        }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Pontos: $score", fontWeight = FontWeight.Bold, color = colors.textPrimary)
            IconButton(onClick = { px = 4; py = 10; pDir = 0; enemies = listOf(0 to 0, 5 to 0, 10 to 0); shells = emptyList(); score = 0; over = false }) {
                Icon(Icons.Default.Refresh, contentDescription = "Reiniciar", tint = colors.textPrimary)
            }
        }
        Box(modifier = Modifier.size(286.dp).clip(RoundedCornerShape(10.dp)).background(Color(0xFF111318))) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val cell = size.width / grid
                // Base eagle at bottom center (5, 10)
                drawRect(Color(0xFFFFD54F), Offset(5 * cell + 3f, 10 * cell + 3f), Size(cell - 6f, cell - 6f))
                // Player tank
                drawRect(Color(0xFFFBC02D), Offset(px * cell + 2f, py * cell + 2f), Size(cell - 4f, cell - 4f))
                // Enemy tanks
                enemies.forEach { (ex, ey) -> drawRect(Color(0xFFE53935), Offset(ex * cell + 2f, ey * cell + 2f), Size(cell - 4f, cell - 4f)) }
                // Shells
                shells.forEach { (sx, sy, _) -> drawCircle(Color.White, 5f, Offset((sx + 0.5f) * cell, (sy + 0.5f) * cell)) }
            }
            if (over) {
                Box(modifier = Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.65f)), contentAlignment = Alignment.Center) {
                    Text("Base Destruída!", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 20.sp, textAlign = TextAlign.Center)
                }
            }
        }
        TouchPadControls(
            onUp = { pDir = 0; py = (py - 1).coerceAtLeast(0) },
            onDown = { pDir = 2; py = (py + 1).coerceAtMost(grid - 1) },
            onLeft = { pDir = 3; px = (px - 1).coerceAtLeast(0) },
            onRight = { pDir = 1; px = (px + 1).coerceAtMost(grid - 1) },
            actionLabel = "🔥",
            onAction = {
                if (!over) shells = shells + Triple(px + dx[pDir], py + dy[pDir], pDir)
            },
        )
    }
}
