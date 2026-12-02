package com.backspace.feature.voice

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.backspace.core.designsystem.AetherAvatar
import com.backspace.core.designsystem.LocalAetherColors
import kotlin.math.roundToInt

private val AcceptGreen = Color(0xFF22C55E)
private val RejectRed = Color(0xFFEF4444)

@Composable
fun IncomingCallScreen(
    callerName: String,
    callerAvatarUrl: String?,
    onAccept: () -> Unit,
    onReject: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalAetherColors.current
    val pulseTransition = rememberInfiniteTransition(label = "incomingCallPulse")
    val outerPulseScale by pulseTransition.animateFloat(
        initialValue = 1.0f,
        targetValue = 1.55f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1800, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "outerPulseScale",
    )
    val outerPulseAlpha by pulseTransition.animateFloat(
        initialValue = 0.42f,
        targetValue = 0.0f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1800, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "outerPulseAlpha",
    )
    val innerPulseScale by pulseTransition.animateFloat(
        initialValue = 1.0f,
        targetValue = 1.32f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1800, delayMillis = 450, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "innerPulseScale",
    )
    val innerPulseAlpha by pulseTransition.animateFloat(
        initialValue = 0.35f,
        targetValue = 0.0f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1800, delayMillis = 450, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "innerPulseAlpha",
    )

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    colors = listOf(colors.bgBase, colors.bgChannel, colors.bgBase),
                ),
            )
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = 24.dp, vertical = 28.dp),
    ) {
        Column(
            modifier = Modifier.fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            // Cabeçalho discreto
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = colors.bgElevated.copy(alpha = 0.7f),
                border = BorderStroke(1.dp, colors.borderSoft),
            ) {
                Text(
                    text = "Chamada de voz · Balacopapo",
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.textSecondary,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }

            // Centro com anéis pulsantes, avatar e nome do chamador
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Box(
                    modifier = Modifier.size(196.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        modifier = Modifier
                            .size(124.dp)
                            .scale(outerPulseScale)
                            .alpha(outerPulseAlpha)
                            .border(2.dp, colors.accentPrimary, CircleShape)
                            .background(colors.accentPrimary.copy(alpha = 0.16f), CircleShape),
                    )
                    Box(
                        modifier = Modifier
                            .size(124.dp)
                            .scale(innerPulseScale)
                            .alpha(innerPulseAlpha)
                            .border(2.dp, colors.accentMint, CircleShape)
                            .background(colors.accentMint.copy(alpha = 0.12f), CircleShape),
                    )
                    Box(
                        modifier = Modifier
                            .size(120.dp)
                            .border(2.5.dp, colors.accentPrimary.copy(alpha = 0.65f), CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        AetherAvatar(
                            imageUrl = callerAvatarUrl,
                            fallbackLabel = callerName.ifBlank { "Balacopapo" },
                            size = 112.dp,
                        )
                    }
                }

                Spacer(modifier = Modifier.height(22.dp))

                Text(
                    text = callerName.ifBlank { "Chamada recebida" },
                    style = MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary,
                    textAlign = TextAlign.Center,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )

                Spacer(modifier = Modifier.height(8.dp))

                Text(
                    text = "Chamando...",
                    style = MaterialTheme.typography.bodyLarge,
                    color = colors.accentMint,
                )
            }

            // Dois controles deslizáveis independentes na parte inferior
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                SlideActionBar(
                    label = "Deslize para atender →",
                    accentColor = AcceptGreen,
                    icon = Icons.Default.Call,
                    slideRightToConfirm = true,
                    onConfirm = onAccept,
                )
                SlideActionBar(
                    label = "← Deslize para recusar",
                    accentColor = RejectRed,
                    icon = Icons.Default.CallEnd,
                    slideRightToConfirm = false,
                    onConfirm = onReject,
                )
            }
        }
    }
}

@Composable
private fun SlideActionBar(
    label: String,
    accentColor: Color,
    icon: ImageVector,
    slideRightToConfirm: Boolean,
    onConfirm: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val density = LocalDensity.current
    val thumbSizeDp = 56.dp
    val trackPaddingDp = 4.dp
    val thumbSizePx = with(density) { thumbSizeDp.toPx() }
    val horizontalPaddingPx = with(density) { (trackPaddingDp * 2).toPx() }

    var trackWidthPx by remember { mutableFloatStateOf(0f) }
    val maxDragPx = (trackWidthPx - thumbSizePx - horizontalPaddingPx).coerceAtLeast(1f)
    val currentMaxDragPx by rememberUpdatedState(maxDragPx)
    val currentOnConfirm by rememberUpdatedState(onConfirm)

    var rawDragPx by remember { mutableFloatStateOf(0f) }
    var isDragging by remember { mutableStateOf(false) }
    var triggered by remember { mutableStateOf(false) }

    val displayedDragPx by animateFloatAsState(
        targetValue = rawDragPx,
        animationSpec = if (isDragging) {
            snap()
        } else {
            spring(
                dampingRatio = Spring.DampingRatioNoBouncy,
                stiffness = Spring.StiffnessMediumLow,
            )
        },
        label = "slideActionDrag",
    )

    val progress = (displayedDragPx / maxDragPx).coerceIn(0f, 1f)

    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(64.dp)
            .clip(RoundedCornerShape(32.dp))
            .background(accentColor.copy(alpha = 0.18f + (0.14f * progress)))
            .border(
                width = 1.dp,
                color = accentColor.copy(alpha = 0.42f),
                shape = RoundedCornerShape(32.dp),
            )
            .onSizeChanged { size ->
                trackWidthPx = size.width.toFloat()
            }
            .padding(trackPaddingDp),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Medium,
            color = Color.White.copy(alpha = (1f - progress * 0.85f).coerceIn(0.15f, 1f)),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier
                .align(Alignment.Center)
                .padding(horizontal = 64.dp),
        )

        Box(
            modifier = Modifier
                .align(if (slideRightToConfirm) Alignment.CenterStart else Alignment.CenterEnd)
                .offset {
                    val x = if (slideRightToConfirm) {
                        displayedDragPx.roundToInt()
                    } else {
                        -displayedDragPx.roundToInt()
                    }
                    IntOffset(x = x, y = 0)
                }
                .size(thumbSizeDp)
                .clip(CircleShape)
                .background(accentColor)
                .pointerInput(slideRightToConfirm) {
                    detectHorizontalDragGestures(
                        onDragStart = {
                            if (!triggered) {
                                isDragging = true
                            }
                        },
                        onHorizontalDrag = { change, dragAmount ->
                            if (triggered) return@detectHorizontalDragGestures
                            change.consume()
                            val delta = if (slideRightToConfirm) dragAmount else -dragAmount
                            rawDragPx = (rawDragPx + delta).coerceIn(0f, currentMaxDragPx)
                        },
                        onDragEnd = {
                            isDragging = false
                            if (!triggered) {
                                val currentProgress = (rawDragPx / currentMaxDragPx).coerceIn(0f, 1f)
                                if (currentProgress >= 0.72f) {
                                    triggered = true
                                    rawDragPx = currentMaxDragPx
                                    currentOnConfirm()
                                } else {
                                    rawDragPx = 0f
                                }
                            }
                        },
                        onDragCancel = {
                            isDragging = false
                            if (!triggered) {
                                rawDragPx = 0f
                            }
                        },
                    )
                },
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = icon,
                contentDescription = label,
                tint = Color.White,
                modifier = Modifier.size(26.dp),
            )
        }
    }
}
