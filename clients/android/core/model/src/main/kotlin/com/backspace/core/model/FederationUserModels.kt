package com.backspace.core.model

import kotlinx.serialization.Serializable

@Serializable
data class UserFederationRegistryEntry(
    val origin: String = "",
    val label: String = "",
    val username: String = "",
    val remoteUserId: String = "",
    val status: String = "disconnected", // "connected" | "disconnected" | "unreachable" | "auth_expired"
    val addedAt: Long = 0L,
    val lastConnectedAt: Long? = null,
    val disconnectedAt: Long? = null,
    val errorMessage: String? = null,
)

@Serializable
data class UserFederationRegistryResponse(
    val registry: List<UserFederationRegistryEntry> = emptyList(),
    val updatedAt: Long = 0L,
)

@Serializable
data class UserFederationRegistryPutResponse(
    val ok: Boolean = true,
    val updatedAt: Long = 0L,
)

@Serializable
data class FederationCredentialResponse(
    val origin: String = "",
    val secret: String = "",
    val provisioned: Boolean = false,
)

@Serializable
data class FederationOwnedSpaceRef(
    val id: String = "",
    val name: String = "",
)

@Serializable
data class FederationIdentityDeleteResult(
    val success: Boolean = false,
    val error: String? = null,
    val ownedSpaces: List<FederationOwnedSpaceRef> = emptyList(),
)

@Serializable
data class FederationIdentityDeleteResponse(
    val results: Map<String, FederationIdentityDeleteResult> = emptyMap(),
)
