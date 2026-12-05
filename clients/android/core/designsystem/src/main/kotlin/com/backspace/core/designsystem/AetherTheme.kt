package com.backspace.core.designsystem

import android.content.Context
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Paleta oficial Aether Drift espelhando `packages/web/src/styles/globals.css`.
 */
@Immutable
data class AetherColors(
    val bgBase: Color = Color(11, 11, 16),
    val bgChannel: Color = Color(26, 26, 35),
    val bgChat: Color = Color(19, 19, 26),
    val bgElevated: Color = Color(37, 37, 48),
    val bgInput: Color = Color(17, 17, 24),
    val borderHard: Color = Color(34, 34, 44),
    val borderSoft: Color = Color(42, 42, 54),
    val glassBg: Color = Color(20, 20, 26, 140),
    val glassBorder: Color = Color(255, 255, 255, 18),
    val accentPrimary: Color = Color(124, 108, 246),
    val accentPrimaryHover: Color = Color(107, 92, 224),
    val accentMint: Color = Color(134, 239, 172),
    val accentPeach: Color = Color(252, 165, 165),
    val accentAmber: Color = Color(252, 211, 77),
    val accentSky: Color = Color(125, 211, 252),
    val textPrimary: Color = Color(239, 239, 239),
    val textSecondary: Color = Color(160, 160, 170),
    val textTertiary: Color = Color(92, 92, 104),
    val interactiveMuted: Color = Color(58, 58, 68),
    val statusOnline: Color = Color(134, 239, 172),
    val statusIdle: Color = Color(252, 211, 77),
    val statusDnd: Color = Color(252, 165, 165),
    val statusOffline: Color = Color(58, 58, 68),
)

enum class AetherThemePreset(
    val id: String,
    val displayName: String,
    val colors: AetherColors,
) {
    AETHER_DRIFT(
        id = "aether_drift",
        displayName = "Aether Drift",
        colors = AetherColors(),
    ),
    MIDNIGHT_OLED(
        id = "midnight_oled",
        displayName = "Midnight OLED",
        colors = AetherColors(
            bgBase = Color(0, 0, 0),
            bgChannel = Color(14, 14, 18),
            bgChat = Color(7, 7, 10),
            bgElevated = Color(24, 24, 32),
            bgInput = Color(10, 10, 14),
            borderHard = Color(28, 28, 36),
            borderSoft = Color(38, 38, 48),
            glassBg = Color(12, 12, 16, 170),
            glassBorder = Color(255, 255, 255, 24),
            accentPrimary = Color(139, 124, 255),
            accentPrimaryHover = Color(118, 102, 238),
            accentMint = Color(110, 231, 183),
            accentPeach = Color(251, 146, 156),
            accentAmber = Color(253, 224, 71),
            accentSky = Color(125, 211, 252),
            textPrimary = Color(248, 248, 252),
            textSecondary = Color(168, 168, 182),
            textTertiary = Color(104, 104, 118),
            interactiveMuted = Color(50, 50, 62),
            statusOnline = Color(110, 231, 183),
            statusIdle = Color(253, 224, 71),
            statusDnd = Color(251, 146, 156),
            statusOffline = Color(74, 74, 88),
        ),
    ),
    NORD_FROST(
        id = "nord_frost",
        displayName = "Nord Frost",
        colors = AetherColors(
            bgBase = Color(26, 31, 41),
            bgChannel = Color(40, 46, 59),
            bgChat = Color(32, 38, 49),
            bgElevated = Color(54, 62, 78),
            bgInput = Color(30, 36, 47),
            borderHard = Color(52, 61, 77),
            borderSoft = Color(67, 76, 94),
            glassBg = Color(36, 42, 54, 160),
            glassBorder = Color(216, 222, 233, 24),
            accentPrimary = Color(94, 129, 172),
            accentPrimaryHover = Color(79, 113, 156),
            accentMint = Color(163, 190, 140),
            accentPeach = Color(218, 124, 132),
            accentAmber = Color(235, 203, 139),
            accentSky = Color(136, 192, 208),
            textPrimary = Color(236, 239, 244),
            textSecondary = Color(184, 194, 210),
            textTertiary = Color(124, 136, 156),
            interactiveMuted = Color(76, 86, 106),
            statusOnline = Color(163, 190, 140),
            statusIdle = Color(235, 203, 139),
            statusDnd = Color(218, 124, 132),
            statusOffline = Color(76, 86, 106),
        ),
    ),
    ROSE_PINE(
        id = "rose_pine",
        displayName = "Rosé Pine",
        colors = AetherColors(
            bgBase = Color(25, 23, 36),
            bgChannel = Color(38, 35, 58),
            bgChat = Color(31, 29, 46),
            bgElevated = Color(52, 48, 76),
            bgInput = Color(28, 26, 41),
            borderHard = Color(48, 44, 71),
            borderSoft = Color(64, 61, 82),
            glassBg = Color(31, 29, 46, 160),
            glassBorder = Color(235, 188, 186, 26),
            accentPrimary = Color(186, 98, 130),
            accentPrimaryHover = Color(164, 82, 112),
            accentMint = Color(156, 207, 216),
            accentPeach = Color(235, 111, 146),
            accentAmber = Color(246, 193, 119),
            accentSky = Color(196, 167, 231),
            textPrimary = Color(228, 226, 246),
            textSecondary = Color(168, 164, 194),
            textTertiary = Color(115, 111, 140),
            interactiveMuted = Color(82, 79, 103),
            statusOnline = Color(156, 207, 216),
            statusIdle = Color(246, 193, 119),
            statusDnd = Color(235, 111, 146),
            statusOffline = Color(82, 79, 103),
        ),
    ),
    EMERALD_MATRIX(
        id = "emerald_matrix",
        displayName = "Emerald Matrix",
        colors = AetherColors(
            bgBase = Color(7, 15, 12),
            bgChannel = Color(16, 31, 25),
            bgChat = Color(11, 22, 18),
            bgElevated = Color(24, 46, 37),
            bgInput = Color(10, 20, 16),
            borderHard = Color(24, 48, 39),
            borderSoft = Color(34, 64, 52),
            glassBg = Color(12, 26, 20, 160),
            glassBorder = Color(110, 231, 183, 28),
            accentPrimary = Color(16, 152, 104),
            accentPrimaryHover = Color(13, 130, 89),
            accentMint = Color(110, 231, 183),
            accentPeach = Color(251, 133, 152),
            accentAmber = Color(252, 211, 77),
            accentSky = Color(94, 234, 212),
            textPrimary = Color(234, 247, 240),
            textSecondary = Color(152, 186, 171),
            textTertiary = Color(92, 128, 113),
            interactiveMuted = Color(42, 74, 61),
            statusOnline = Color(110, 231, 183),
            statusIdle = Color(252, 211, 77),
            statusDnd = Color(251, 133, 152),
            statusOffline = Color(54, 82, 70),
        ),
    );

    companion object {
        fun fromId(id: String?): AetherThemePreset =
            entries.firstOrNull { it.id.equals(id, ignoreCase = true) } ?: AETHER_DRIFT
    }
}

object AetherThemePresetStore {
    private const val PREFS_NAME = "balacopapo_appearance"
    private const val KEY_THEME_PRESET = "theme_preset"

    private val _currentPreset = MutableStateFlow(AetherThemePreset.AETHER_DRIFT)
    val currentPreset: StateFlow<AetherThemePreset> = _currentPreset.asStateFlow()

    @Volatile
    private var initialized: Boolean = false

    fun initialize(context: Context) {
        if (initialized) return
        synchronized(this) {
            if (initialized) return
            val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val savedId = prefs.getString(KEY_THEME_PRESET, null)
            _currentPreset.value = AetherThemePreset.fromId(savedId)
            initialized = true
        }
    }

    fun selectPreset(context: Context, preset: AetherThemePreset) {
        synchronized(this) {
            initialized = true
            _currentPreset.value = preset
            context.applicationContext
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_THEME_PRESET, preset.id)
                .apply()
        }
    }
}

val LocalAetherColors = staticCompositionLocalOf { AetherColors() }

object AetherTheme {
    val colors: AetherColors
        @Composable get() = LocalAetherColors.current
}

@Composable
fun BackspaceAetherTheme(
    content: @Composable () -> Unit,
) {
    val context = LocalContext.current
    remember(context) {
        AetherThemePresetStore.initialize(context)
        true
    }
    val activePreset by AetherThemePresetStore.currentPreset.collectAsState()
    val aetherColors = activePreset.colors
    val materialScheme = darkColorScheme(
        primary = aetherColors.accentPrimary,
        onPrimary = aetherColors.textPrimary,
        background = aetherColors.bgBase,
        onBackground = aetherColors.textPrimary,
        surface = aetherColors.bgChannel,
        onSurface = aetherColors.textPrimary,
        surfaceVariant = aetherColors.bgElevated,
        onSurfaceVariant = aetherColors.textSecondary,
        error = aetherColors.accentPeach,
        outline = aetherColors.borderSoft,
    )

    CompositionLocalProvider(LocalAetherColors provides aetherColors) {
        MaterialTheme(
            colorScheme = materialScheme,
            content = content,
        )
    }
}
