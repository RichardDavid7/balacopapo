package com.backspace.core.designsystem

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private const val WAVE_CRESCENT_FILL_PATH =
    "M 58 1325 C 58 1325, 46.53 1291.89, 36 1245 C 30 1218.28, 21.85 1187.65, 17 1156 " +
        "C 9.56 1107.45, 5.67 1057.16, 5 1020 C 2.63 888.82, 26.6 759.53, 73 640 " +
        "C 153.92 431.53, 305.73 251.16, 503 137 C 588.5 87.52, 683.37 50.35, 785 28 " +
        "C 983.98 -15.76, 1197.92 1.05, 1390 83 C 1461.59 113.54, 1528.75 152.42, 1591 199 " +
        "C 1556.53 183.16, 1518.53 174.15, 1483 162 C 1434.94 145.56, 1393.96 134.29, 1355 128 " +
        "C 1332.13 124.31, 1302.67 123.64, 1276 122 C 1212.13 118.07, 1161.33 117.52, 1143 121 " +
        "C 1124.67 124.48, 1062.41 135.7, 980 162 C 1030.32 142.09, 792.34 204.91, 632 397 " +
        "C 592.74 444.03, 565.53 491.46, 541 541 C 529.22 564.79, 514.55 589.82, 505 616 " +
        "C 491 654.38, 475.96 695.42, 468 737 C 457.8 790.25, 454.14 840.39, 455 895 " +
        "C 456.67 919, 452.33 941, 454 965 C 455.3 974.39, 457.96 990.72, 458 991 " +
        "L 340 1230 L 170 1350 L 58 1325 Z"

private const val WAVE_CRESCENT_MONO_PATH =
    "M 458 991 C 458 991, 449 997, 449 997 C 449 997, 440.98 1002.97, 430 1011 " +
        "C 407.15 1027.72, 371.65 1053.62, 370 1055 C 368.82 1055.99, 350.19 1070.33, 328 1088 " +
        "C 294.1 1115, 252 1149, 252 1149 C 252 1149, 206.19 1187.55, 173 1217 " +
        "C 153.85 1234, 108 1278, 108 1278 C 108 1278, 58 1325, 58 1325 " +
        "C 58 1325, 46.53 1291.89, 36 1245 C 30 1218.28, 21.85 1187.65, 17 1156 " +
        "C 9.56 1107.45, 5.67 1057.16, 5 1020 C 2.63 888.82, 26.6 759.53, 73 640 " +
        "C 153.92 431.53, 305.73 251.16, 503 137 C 588.5 87.52, 683.37 50.35, 785 28 " +
        "C 983.98 -15.76, 1197.92 1.05, 1390 83 C 1461.59 113.54, 1528.75 152.42, 1591 199 " +
        "C 1556.53 183.16, 1518.53 174.15, 1483 162 C 1434.94 145.56, 1393.96 134.29, 1355 128 " +
        "C 1332.13 124.31, 1302.67 123.64, 1276 122 C 1212.13 118.07, 1161.33 117.52, 1143 121 " +
        "C 1124.67 124.48, 1062.41 135.7, 980 162 C 1030.32 142.09, 792.34 204.91, 632 397 " +
        "C 592.74 444.03, 565.53 491.46, 541 541 C 529.22 564.79, 514.55 589.82, 505 616 " +
        "C 491 654.38, 475.96 695.42, 468 737 C 457.8 790.25, 454.14 840.39, 455 895 " +
        "C 456.67 919, 452.33 941, 454 965 C 455.3 974.39, 457.96 990.72, 458 991 Z"

private const val WAVE_BRIDGE_PATH =
    "M 1942 1328 L 1935 1245 L 1811 1368 L 1852 1384 Z"

private const val WAVE_CURL_PATH =
    "M 58 1325 C 126.5 1525.84, 256.57 1699.94, 431 1821 " +
        "C 631.67 1960.28, 866.76 2009.47, 1075 1994 C 1182.24 1986.03, 1286.77 1960.78, 1382 1921 " +
        "C 1437.59 1897.78, 1492.13 1868.71, 1545 1834 C 1602.64 1796.15, 1655.78 1752.98, 1704 1705 " +
        "C 1713.69 1695.35, 1722.87 1685.85, 1732 1676 C 1790.78 1612.56, 1842.01 1540.15, 1884 1460 " +
        "C 1906.38 1417.27, 1925.72 1372.92, 1942 1327 C 1527.94 1473.11, 1223.08 1413.07, 1136 1257 " +
        "C 1075.83 1149.16, 1097.91 956.67, 1216 887 C 1315.69 828.18, 1434.29 879.62, 1477 903 " +
        "C 1543.45 939.37, 1593.55 998.5, 1622 1069 C 1621.31 982.6, 1597.44 903.5, 1547 842 " +
        "C 1508.8 795.42, 1407.55 728.8, 1243 713 C 862.29 676.44, 404.75 986.58, 58 1325 Z"

private const val WAVE_FACET_PATH =
    "M 1942 1328 C 1942 1328, 1874.42 1351.01, 1850 1358 C 1843.47 1359.87, 1825 1365, 1825 1365 " +
        "C 1825 1365, 1811 1368, 1811 1368 C 1818.81 1375.1, 1906.57 1204.31, 1920 1186 " +
        "C 1933.43 1167.69, 1959 1088, 1959 1088 C 1959 1088, 1987 985, 1987 985 " +
        "C 1988.57 989.16, 1990.73 1017.6, 1991 1021 C 1994.7 1067.55, 1994.34 1125.95, 1963.19 1255.78 " +
        "C 1963.19 1255.78, 1942 1328, 1942 1328 Z"

private const val WAVE_RIBBON_PATH =
    "M 1592 199 C 1359.42 120.69, 1099.56 158.68, 905 313 C 734 448.63, 576.65 707.7, 649 1006 " +
        "C 720.76 1301.87, 992.98 1497.56, 1274 1513 C 1589.45 1530.33, 1890.05 1319.17, 1987 994 " +
        "C 1969.36 1092.42, 1934.02 1186.45, 1882 1272 C 1844.77 1333.23, 1800.61 1387.93, 1751 1435 " +
        "C 1621.06 1558.29, 1439.91 1644.45, 1240.64 1653.06 C 1128.56 1657.91, 1022.71 1639.2, 929 1602 " +
        "C 708.08 1514.31, 557.36 1330.18, 489 1140 C 436.79 994.76, 425.51 828.94, 470 671 " +
        "C 491.93 593.15, 527.86 516.24, 578 444 C 639.12 355.93, 717.52 281.68, 808 226 " +
        "C 881.86 180.55, 964.84 147, 1054 128 C 1199.47 97.01, 1342.16 112.35, 1443 143 " +
        "C 1470.11 151.24, 1503.21 163.02, 1534 175 C 1553.74 182.68, 1572.75 190.54, 1592 199 Z"

private class BalacopapoWavePaths(
    val crescentFill: Path,
    val crescentMono: Path,
    val waveBridge: Path,
    val waveCurl: Path,
    val facet: Path,
    val ribbon: Path,
)

@Composable
private fun rememberBalacopapoWavePaths(): BalacopapoWavePaths = remember {
    BalacopapoWavePaths(
        crescentFill = PathParser().parsePathString(WAVE_CRESCENT_FILL_PATH).toPath(),
        crescentMono = PathParser().parsePathString(WAVE_CRESCENT_MONO_PATH).toPath(),
        waveBridge = PathParser().parsePathString(WAVE_BRIDGE_PATH).toPath(),
        waveCurl = PathParser().parsePathString(WAVE_CURL_PATH).toPath(),
        facet = PathParser().parsePathString(WAVE_FACET_PATH).toPath(),
        ribbon = PathParser().parsePathString(WAVE_RIBBON_PATH).toPath(),
    )
}

/**
 * Badge oficial Obsidian + Onda Aether do Balacopapo (`assets/brand/app-icon.svg`),
 * renderizado 100% vetorial em Compose para telas de Login, Hub e Sobre.
 */
@Composable
fun BalacopapoBrandBadge(
    size: Dp = 56.dp,
    modifier: Modifier = Modifier,
) {
    val paths = rememberBalacopapoWavePaths()

    Canvas(modifier = modifier.size(size)) {
        val dim = this.size.minDimension
        val s = dim / 256f
        val corner = CornerRadius(57.27f * s, 57.27f * s)

        // Fundo Obsidian com brilho ciano/menta e reflexo superior
        drawRoundRect(
            brush = Brush.linearGradient(
                colorStops = arrayOf(
                    0.0f to Color(0xFF252836),
                    0.56f to Color(0xFF141620),
                    1.0f to Color(0xFF0A0B11),
                ),
                start = Offset(128f * s, 0f),
                end = Offset(128f * s, 256f * s),
            ),
            size = Size(dim, dim),
            cornerRadius = corner,
        )
        drawRoundRect(
            brush = Brush.radialGradient(
                colorStops = arrayOf(
                    0.0f to Color(0xFF67E8F9).copy(alpha = 0.16f),
                    0.68f to Color(0xFF67E8F9).copy(alpha = 0.04f),
                    1.0f to Color.Transparent,
                ),
                center = Offset(124f * s, 130f * s),
                radius = 108f * s,
            ),
            size = Size(dim, dim),
            cornerRadius = corner,
        )
        drawRoundRect(
            brush = Brush.radialGradient(
                colorStops = arrayOf(
                    0.0f to Color(0xFF6EE7B7).copy(alpha = 0.10f),
                    1.0f to Color.Transparent,
                ),
                center = Offset(136f * s, 242f * s),
                radius = 110f * s,
            ),
            size = Size(dim, dim),
            cornerRadius = corner,
        )
        drawRoundRect(
            brush = Brush.linearGradient(
                colorStops = arrayOf(
                    0.0f to Color.White.copy(alpha = 0.12f),
                    1.0f to Color.Transparent,
                ),
                start = Offset(128f * s, 0f),
                end = Offset(128f * s, 112f * s),
            ),
            size = Size(dim, dim),
            cornerRadius = corner,
        )
        val rimInset = 1.25f * s
        drawRoundRect(
            brush = Brush.linearGradient(
                colorStops = arrayOf(
                    0.0f to Color.White.copy(alpha = 0.50f),
                    0.45f to Color(0xFFCBD5E1).copy(alpha = 0.20f),
                    1.0f to Color(0xFF64748B).copy(alpha = 0.08f),
                ),
                start = Offset(128f * s, 0f),
                end = Offset(128f * s, 256f * s),
            ),
            topLeft = Offset(rimInset, rimInset),
            size = Size(dim - rimInset * 2f, dim - rimInset * 2f),
            cornerRadius = CornerRadius(56.02f * s, 56.02f * s),
            style = Stroke(width = 1.5f * s),
        )

        // Emblema da Onda Aether em coordenadas 2000x2000
        withTransform({
            translate(left = 37.547f * s, top = 36.369f * s)
            scale(scaleX = 0.090634f * s, scaleY = 0.090634f * s, pivot = Offset.Zero)
        }) {
            val crescentBrush = Brush.linearGradient(
                colorStops = arrayOf(
                    0.0f to Color(0xFFCBD5E1),
                    0.52f to Color(0xFF64748B),
                    1.0f to Color(0xFF334155),
                ),
                start = Offset(180f, 90f),
                end = Offset(1280f, 1260f),
            )
            drawPath(path = paths.crescentFill, brush = crescentBrush)

            val waveBrush = Brush.linearGradient(
                colorStops = arrayOf(
                    0.0f to Color(0xFFCFFAFE),
                    0.36f to Color(0xFF67E8F9),
                    0.78f to Color(0xFF6EE7B7),
                    1.0f to Color(0xFF2DD4BF),
                ),
                start = Offset(1480f, 740f),
                end = Offset(480f, 1960f),
            )
            drawPath(path = paths.waveBridge, brush = waveBrush)
            drawPath(path = paths.waveCurl, brush = waveBrush)

            val facetBrush = Brush.linearGradient(
                colors = listOf(Color(0xFF475569), Color(0xFF1E293B)),
                start = Offset(1960f, 990f),
                end = Offset(1840f, 1370f),
            )
            drawPath(path = paths.facet, brush = facetBrush)

            val ribbonBrush = Brush.linearGradient(
                colorStops = arrayOf(
                    0.0f to Color(0xFFFFFFFF),
                    0.28f to Color(0xFFE2E8F0),
                    0.66f to Color(0xFFA5B4FC),
                    1.0f to Color(0xFF6366F1),
                ),
                start = Offset(620f, 220f),
                end = Offset(1760f, 1560f),
            )
            drawPath(path = paths.ribbon, brush = ribbonBrush)
            drawPath(
                path = paths.ribbon,
                color = Color.White.copy(alpha = 0.28f),
                style = Stroke(width = 16f),
            )
        }
    }
}

/**
 * Marca monocromática da Onda Aether (`assets/brand/mark-mono-light.svg`),
 * equivalente ao componente `BackspaceMark.tsx` da web.
 */
@Composable
fun BalacopapoWaveMark(
    size: Dp = 24.dp,
    tint: Color = LocalAetherColors.current.textPrimary,
    modifier: Modifier = Modifier,
) {
    val paths = rememberBalacopapoWavePaths()

    Canvas(modifier = modifier.size(size)) {
        val s = this.size.minDimension / 256f
        withTransform({
            translate(left = 7.396f * s, top = 5.825f * s)
            scale(scaleX = 0.120846f * s, scaleY = 0.120846f * s, pivot = Offset.Zero)
        }) {
            drawPath(path = paths.crescentMono, color = tint.copy(alpha = 0.58f))
            drawPath(path = paths.waveCurl, color = tint.copy(alpha = 0.82f))
            drawPath(path = paths.facet, color = tint.copy(alpha = 0.45f))
            drawPath(path = paths.ribbon, color = tint)
        }
    }
}
