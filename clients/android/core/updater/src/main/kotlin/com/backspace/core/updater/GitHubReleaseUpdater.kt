package com.backspace.core.updater

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URLEncoder

@Serializable
data class GitHubAssetDto(
    val name: String = "",
    @SerialName("browser_download_url")
    val downloadUrl: String = "",
)

@Serializable
data class GitHubReleaseDto(
    @SerialName("tag_name")
    val tagName: String = "",
    val name: String = "",
    val draft: Boolean = false,
    val prerelease: Boolean = false,
    @SerialName("html_url")
    val htmlUrl: String = "",
    val assets: List<GitHubAssetDto> = emptyList(),
)

data class UpdateCheckResult(
    val currentVersion: String,
    val latestTag: String,
    val updateAvailable: Boolean,
    val downloadUrl: String,
)

class GitHubReleaseUpdater(
    private val okHttpClient: OkHttpClient,
    private val json: Json = Json { ignoreUnknownKeys = true },
) {
    /**
     * Consulta as releases recentes do monorepo e seleciona a release mais recente
     * que realmente possua um asset `.apk` (ignorando releases de desktop/utilities sem APK).
     */
    suspend fun checkLatestRelease(
        repoSlug: String,
        currentVersion: String,
        includePrerelease: Boolean = true,
    ): UpdateCheckResult? = withContext(Dispatchers.IO) {
        if (repoSlug.isBlank()) return@withContext null
        val listRequest = Request.Builder()
            .url("https://api.github.com/repos/$repoSlug/releases?per_page=25")
            .header("Accept", "application/vnd.github+json")
            .get()
            .build()

        val fromList = runCatching {
            okHttpClient.newCall(listRequest).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                val raw = resp.body?.string().orEmpty()
                val releases = json.decodeFromString(
                    ListSerializer(GitHubReleaseDto.serializer()),
                    raw,
                )
                val eligible = releases.filter { rel ->
                    !rel.draft && (includePrerelease || (!rel.prerelease && !isPrereleaseTag(rel.tagName)))
                }
                val withApk = eligible.filter { rel ->
                    rel.assets.any { it.name.endsWith(".apk", ignoreCase = true) }
                }
                val candidates = if (withApk.isNotEmpty()) withApk else eligible
                val target = candidates.maxWithOrNull(
                    compareBy<GitHubReleaseDto> { parseSemVer(it.tagName) },
                ) ?: candidates.firstOrNull() ?: return@use null

                val apkAsset = target.assets.firstOrNull {
                    it.name.endsWith("-android.apk", ignoreCase = true)
                } ?: target.assets.firstOrNull {
                    it.name.endsWith(".apk", ignoreCase = true)
                }

                val rawDownloadUrl = apkAsset?.downloadUrl?.ifBlank { target.htmlUrl } ?: target.htmlUrl
                UpdateCheckResult(
                    currentVersion = currentVersion,
                    latestTag = target.tagName,
                    updateAvailable = isNewerSemVer(target.tagName, currentVersion),
                    downloadUrl = sanitizeGitHubUpdateUrl(rawDownloadUrl) ?: "",
                )
            }
        }.getOrNull()

        if (fromList != null) return@withContext fromList

        val fallbackRequest = Request.Builder()
            .url("https://api.github.com/repos/$repoSlug/releases/latest")
            .header("Accept", "application/vnd.github+json")
            .get()
            .build()

        runCatching {
            okHttpClient.newCall(fallbackRequest).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                val raw = resp.body?.string().orEmpty()
                val dto = json.decodeFromString(GitHubReleaseDto.serializer(), raw)
                val apkAsset = dto.assets.firstOrNull { it.name.endsWith(".apk", ignoreCase = true) }

                val rawFallbackUrl = apkAsset?.downloadUrl?.ifBlank { dto.htmlUrl } ?: dto.htmlUrl
                UpdateCheckResult(
                    currentVersion = currentVersion,
                    latestTag = dto.tagName,
                    updateAvailable = isNewerSemVer(dto.tagName, currentVersion),
                    downloadUrl = sanitizeGitHubUpdateUrl(rawFallbackUrl) ?: "",
                )
            }
        }.getOrNull()
    }

    private fun sanitizeGitHubUpdateUrl(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        val uri = runCatching { java.net.URI(trimmed) }.getOrNull() ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        val host = uri.host?.lowercase(java.util.Locale.ROOT) ?: return null
        val allowed = host == "github.com" ||
            host == "objects.githubusercontent.com" ||
            host == "release-assets.githubusercontent.com"
        return if (allowed) trimmed else null
    }

    companion object {
        private data class SemVer(
            val major: Int,
            val minor: Int,
            val patch: Int,
            val preRelease: List<String>,
        ) : Comparable<SemVer> {
            override fun compareTo(other: SemVer): Int {
                if (major != other.major) return major.compareTo(other.major)
                if (minor != other.minor) return minor.compareTo(other.minor)
                if (patch != other.patch) return patch.compareTo(other.patch)

                val thisStable = preRelease.isEmpty()
                val otherStable = other.preRelease.isEmpty()
                if (thisStable && otherStable) return 0
                if (thisStable) return 1
                if (otherStable) return -1

                val maxLen = maxOf(preRelease.size, other.preRelease.size)
                for (i in 0 until maxLen) {
                    val a = preRelease.getOrNull(i) ?: return -1
                    val b = other.preRelease.getOrNull(i) ?: return 1
                    val aNum = a.toIntOrNull()
                    val bNum = b.toIntOrNull()
                    val cmp = when {
                        aNum != null && bNum != null -> aNum.compareTo(bNum)
                        aNum != null -> -1
                        bNum != null -> 1
                        else -> comparePreReleaseTag(a, b)
                    }
                    if (cmp != 0) return cmp
                }
                return 0
            }
        }

        private fun comparePreReleaseTag(a: String, b: String): Int {
            val rankA = preReleaseRank(a)
            val rankB = preReleaseRank(b)
            if (rankA != rankB) return rankA.compareTo(rankB)
            return a.lowercase().compareTo(b.lowercase())
        }

        private fun preReleaseRank(tag: String): Int = when (tag.lowercase()) {
            "alpha", "a" -> 1
            "beta", "b" -> 2
            "rc" -> 3
            else -> 4
        }

        private val preReleaseSplitRegex = Regex("""(?<=[A-Za-z])(?=\d)|(?<=\d)(?=[A-Za-z])""")

        private fun parseSemVer(raw: String): SemVer? {
            val cleaned = raw.trim()
                .removePrefix("v")
                .removePrefix("V")
                .substringBefore('+')
                .trim()
            if (cleaned.isEmpty()) return null

            val dashIdx = cleaned.indexOf('-')
            val corePart = if (dashIdx >= 0) cleaned.substring(0, dashIdx) else cleaned
            val prePart = if (dashIdx >= 0) cleaned.substring(dashIdx + 1) else ""

            val nums = corePart.split('.')
            if (nums.isEmpty() || nums.size > 3) return null
            val major = nums[0].toIntOrNull()?.takeIf { it >= 0 } ?: return null
            val minor = if (nums.size >= 2) {
                nums[1].toIntOrNull()?.takeIf { it >= 0 } ?: return null
            } else {
                0
            }
            val patch = if (nums.size >= 3) {
                nums[2].toIntOrNull()?.takeIf { it >= 0 } ?: return null
            } else {
                0
            }

            val preIdentifiers = if (prePart.isBlank()) {
                emptyList()
            } else {
                prePart.split('.', '-')
                    .filter { it.isNotBlank() }
                    .flatMap { token -> preReleaseSplitRegex.split(token) }
                    .filter { it.isNotBlank() }
            }
            return SemVer(major, minor, patch, preIdentifiers)
        }

        fun isPrereleaseTag(raw: String): Boolean {
            val parsed = parseSemVer(raw)
            if (parsed != null) return parsed.preRelease.isNotEmpty()
            return Regex("-(alpha|beta|rc|edge)", RegexOption.IGNORE_CASE).containsMatchIn(raw)
        }

        /**
         * Comparador SemVer rigoroso (removendo prefixo `v`/`V` e metadados `+build`,
         * comparando `major.minor.patch` numericamente e tratando pré-releases `-alpha`,
         * `-beta`, `-rc`: release final `1.0.0` > `1.0.0-alpha` > `0.25.0-alpha`).
         * Retorna `true` somente se `remoteVersion` for estritamente mais nova que `currentVersion`
         * (nunca sugerindo downgrade nem igualdade).
         */
        fun isNewerSemVer(remoteVersion: String, currentVersion: String): Boolean {
            val remote = parseSemVer(remoteVersion) ?: return false
            val current = parseSemVer(currentVersion) ?: return false
            return remote > current
        }

        /**
         * Alias retrocompatível para [isNewerSemVer].
         */
        fun isNewerVersion(remoteTag: String, currentVersion: String): Boolean =
            isNewerSemVer(remoteVersion = remoteTag, currentVersion = currentVersion)

        const val OBTAINIUM_INSTALL_URL = "https://github.com/ImranR98/Obtainium/releases/latest"

        /**
         * Gera o link `obtainium://add/...` pré-configurado para o monorepo do Balacopapo
         * com filtro regex `Balacopapo-.*-android\.apk$` e `fallbackToOlderReleases=true`.
         */
        fun buildObtainiumAddUrl(
            repoSlug: String = "RichardDavid7/balacopapo",
            appId: String = "com.balacopapo.android",
            appName: String = "Balacopapo",
            includePrereleases: Boolean = true,
        ): String {
            val cleanSlug = repoSlug.trim().ifBlank { "RichardDavid7/balacopapo" }
            val author = cleanSlug.substringBefore('/', "RichardDavid7")
            val additional = """{"includePrereleases":$includePrereleases,"fallbackToOlderReleases":true,"verifyLatestTag":false,"sortMethodChoice":"date","apkFilterRegEx":"Balacopapo-.*-android\\.apk$","invertAPKFilter":false,"autoApkFilterByArch":false,"appName":"$appName","appAuthor":"$author"}"""
            val escapedAdditional = additional.replace("\\", "\\\\").replace("\"", "\\\"")
            val configJson = """{"id":"$appId","url":"https://github.com/$cleanSlug","author":"$author","name":"$appName","additionalSettings":"$escapedAdditional"}"""
            val encoded = URLEncoder.encode(configJson, "UTF-8").replace("+", "%20")
            return "obtainium://add/$encoded"
        }
    }
}
