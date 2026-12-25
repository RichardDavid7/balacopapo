package com.backspace.core.model

/**
 * Resolves wire mention tokens (`<@userId>` and `<@&roleId>`) to readable
 * `@Name` labels for notifications, previews, and reply quotes so raw numeric
 * Snowflake IDs are never shown to users.
 */
object MentionFormatter {
    private val ROLE_MENTION_REGEX = Regex("<@&([^>\\s]+)>")
    private val USER_MENTION_REGEX = Regex("<@!?([^>&\\s]+)>")

    fun resolvePlainText(
        content: String,
        userNamesById: Map<String, String>,
        roleNamesById: Map<String, String> = emptyMap(),
    ): String {
        if (!content.contains("<@")) return content
        val afterRoles = ROLE_MENTION_REGEX.replace(content) { match ->
            val roleId = match.groupValues[1]
            val roleName = roleNamesById[roleId]?.takeIf { it.isNotBlank() }?.removePrefix("@")
            if (roleName != null) "@$roleName" else "@cargo"
        }
        return USER_MENTION_REGEX.replace(afterRoles) { match ->
            val userId = match.groupValues[1]
            val userName = userNamesById[userId]?.takeIf { it.isNotBlank() }?.removePrefix("@")
            if (userName != null) "@$userName" else "@usuário"
        }
    }
}
