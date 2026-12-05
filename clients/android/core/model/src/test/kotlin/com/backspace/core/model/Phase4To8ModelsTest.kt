package com.backspace.core.model

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Phase4To8ModelsTest {

    private val json = Json { ignoreUnknownKeys = true }

    // ── SearchQueryParser ──

    @Test
    fun `search query parser extracts plain text without filters`() {
        val parsed = SearchQueryParser.parse("  ola   mundo  ")
        assertEquals("ola mundo", parsed.text)
        assertNull(parsed.from)
        assertNull(parsed.has)
        assertNull(parsed.before)
        assertNull(parsed.after)
    }

    @Test
    fun `search query parser parses all supported filters and preserves remaining text`() {
        val parsed = SearchQueryParser.parse(
            "from:@alice has:Image before:2026-05-01 after:2026-01-01 reuniao semanal",
        )
        assertEquals("reuniao semanal", parsed.text)
        assertEquals("alice", parsed.from)
        assertEquals("image", parsed.has)
        assertEquals("2026-05-01", parsed.before)
        assertEquals("2026-01-01", parsed.after)
    }

    @Test
    fun `search query parser handles case insensitivity quotes and empty filter values`() {
        val parsed = SearchQueryParser.parse("""FROM:"@Bob" HAS:LINK from: termo""")
        assertEquals("from: termo", parsed.text)
        assertEquals("Bob", parsed.from)
        assertEquals("link", parsed.has)
    }

    @Test
    fun `search query parser handles blank input`() {
        val parsed = SearchQueryParser.parse("   ")
        assertEquals("", parsed.text)
        assertNull(parsed.from)
        assertNull(parsed.has)
        assertNull(parsed.before)
        assertNull(parsed.after)
    }

    // ── SystemMessageFormatter ──

    @Test
    fun `system message formatter parses valid space invite payload`() {
        val raw = """
            {
              "event": "space_invite",
              "spaceId": "sp-42",
              "inviteCode": "INV123",
              "snapshot": {
                "spaceName": "Clube Dev",
                "instanceName": "Balacopapo",
                "memberCount": 18,
                "description": "Grupo de testes",
                "icon": "icon.png"
              }
            }
        """.trimIndent()

        val card = SystemMessageFormatter.parseSpaceInvite(raw)
        assertNotNull(card)
        val nonNullCard = card!!
        assertEquals("sp-42", nonNullCard.spaceId)
        assertEquals("INV123", nonNullCard.inviteCode)
        assertEquals("Clube Dev", nonNullCard.spaceName)
        assertEquals("Balacopapo", nonNullCard.instanceName)
        assertEquals(18, nonNullCard.memberCount)
        assertEquals("Grupo de testes", nonNullCard.description)
        assertEquals("icon.png", nonNullCard.icon)
    }

    @Test
    fun `system message formatter returns null for invalid or non-invite payloads`() {
        assertNull(SystemMessageFormatter.parseSpaceInvite(null))
        assertNull(SystemMessageFormatter.parseSpaceInvite("texto simples"))
        assertNull(SystemMessageFormatter.parseSpaceInvite("""{"event":"channel_poke","targetDisplayName":"Bob"}"""))
        assertNull(SystemMessageFormatter.parseSpaceInvite("""{"event":"space_invite","spaceId":"sp-1"}"""))
        assertNull(
            SystemMessageFormatter.parseSpaceInvite(
                """{"event":"space_invite","spaceId":"sp-1","inviteCode":"ABC","snapshot":{"spaceName":""}}""",
            ),
        )
    }

    @Test
    fun `system message formatter formats all known system events`() {
        assertEquals(
            "Alice cutucou Bob",
            SystemMessageFormatter.formatSystemText(
                """{"event":"channel_poke","targetDisplayName":"Bob"}""",
                "Alice",
            ),
        )
        assertEquals(
            "Alice adicionou Bob ao Grupo Direto",
            SystemMessageFormatter.formatSystemText(
                """{"event":"member_added","targetDisplayName":"Bob"}""",
                "Alice",
            ),
        )
        assertEquals(
            "Alice removeu Bob do Grupo Direto",
            SystemMessageFormatter.formatSystemText(
                """{"event":"member_removed","targetDisplayName":"Bob","reason":"kick"}""",
                "Alice",
            ),
        )
        assertEquals(
            "Bob saiu do Grupo Direto",
            SystemMessageFormatter.formatSystemText(
                """{"event":"member_removed","targetDisplayName":"Bob","reason":"leave"}""",
                "Alice",
            ),
        )
        assertEquals(
            "Alice transferiu a posse para Bob",
            SystemMessageFormatter.formatSystemText(
                """{"event":"owner_changed","newOwnerDisplayName":"Bob"}""",
                "Alice",
            ),
        )
        assertEquals(
            "Alice alterou o nome do Grupo Direto para \"Time\"",
            SystemMessageFormatter.formatSystemText(
                """{"event":"name_changed","newName":"Time"}""",
                "Alice",
            ),
        )
        assertEquals(
            "Alice removeu o nome do Grupo Direto",
            SystemMessageFormatter.formatSystemText(
                """{"event":"name_changed","newName":""}""",
                "Alice",
            ),
        )
        assertEquals(
            "Alguém alterou o ícone do Grupo Direto",
            SystemMessageFormatter.formatSystemText(
                """{"event":"icon_changed"}""",
                "",
            ),
        )
        assertEquals(
            "Evento do sistema",
            SystemMessageFormatter.formatSystemText("""{"event":"unknown_event"}""", "Alice"),
        )
        assertEquals(
            "Mensagem plain",
            SystemMessageFormatter.formatSystemText("Mensagem plain", "Alice"),
        )
        assertEquals(
            "Evento do sistema",
            SystemMessageFormatter.formatSystemText(null, "Alice"),
        )
    }

    // ── NotificationPolicyHelper ──

    @Test
    fun `notification policy resolves level precedence channel over category over space over default`() {
        val settings = listOf(
            NotificationSetting(spaceId = "sp1", level = "all"),
            NotificationSetting(spaceId = "sp1", categoryId = "cat1", level = "nothing"),
            NotificationSetting(spaceId = "sp1", categoryId = "cat1", channelId = "ch1", level = "mentions"),
        )

        assertEquals("mentions", NotificationPolicyHelper.effectiveLevel(settings, "sp1", "cat1", "ch1"))
        assertEquals("nothing", NotificationPolicyHelper.effectiveLevel(settings, "sp1", "cat1", "ch2"))
        assertEquals("all", NotificationPolicyHelper.effectiveLevel(settings, "sp1", "cat2", "ch3"))
        assertEquals("mentions", NotificationPolicyHelper.effectiveLevel(settings, "sp2", null, "ch4"))
    }

    @Test
    fun `notification policy respects timed mute and mute hierarchy`() {
        val now = 1_000_000L
        val settings = listOf(
            NotificationSetting(spaceId = "sp1", muted = true, mutedUntil = now - 1L),
            NotificationSetting(spaceId = "sp1", categoryId = "cat1", muted = true, mutedUntil = now + 60_000L),
            NotificationSetting(spaceId = "sp2", muted = true, mutedUntil = null),
        )

        assertFalse(NotificationPolicyHelper.isMuted(settings, "sp1", null, "ch0", nowMs = now))
        assertTrue(NotificationPolicyHelper.isMuted(settings, "sp1", "cat1", "ch1", nowMs = now))
        assertTrue(NotificationPolicyHelper.isMuted(settings, "sp2", null, "ch2", nowMs = now))
    }

    @Test
    fun `notification policy evaluates shouldNotifyMessage with levels mutes and suppress flags`() {
        val now = 2_000_000L
        val settings = listOf(
            NotificationSetting(
                spaceId = "sp1",
                level = "mentions",
                suppressEveryone = true,
            ),
            NotificationSetting(
                spaceId = "sp1",
                categoryId = "catAll",
                level = "all",
            ),
            NotificationSetting(
                spaceId = "sp1",
                categoryId = "catMuted",
                muted = true,
                mutedUntil = now + 10_000L,
            ),
            NotificationSetting(
                spaceId = "sp1",
                channelId = "chNothing",
                level = "nothing",
            ),
            NotificationSetting(
                spaceId = "sp1",
                channelId = "chNoDirect",
                suppressDirect = true,
                suppressRoles = true,
            ),
        )

        // Muted category suppresses even direct mentions
        assertFalse(
            NotificationPolicyHelper.shouldNotifyMessage(
                settings = settings,
                spaceId = "sp1",
                categoryId = "catMuted",
                channelId = "ch1",
                isDirectMention = true,
                isEveryoneOrHere = true,
                isRoleMention = true,
                nowMs = now,
            ),
        )

        // Channel with level "nothing" blocks all notifications
        assertFalse(
            NotificationPolicyHelper.shouldNotifyMessage(
                settings = settings,
                spaceId = "sp1",
                categoryId = "catAll",
                channelId = "chNothing",
                isDirectMention = true,
                isEveryoneOrHere = false,
                isRoleMention = false,
                nowMs = now,
            ),
        )

        // Category with level "all" notifies even without mention
        assertTrue(
            NotificationPolicyHelper.shouldNotifyMessage(
                settings = settings,
                spaceId = "sp1",
                categoryId = "catAll",
                channelId = "chRegular",
                isDirectMention = false,
                isEveryoneOrHere = false,
                isRoleMention = false,
                nowMs = now,
            ),
        )

        // Space suppresses @everyone/@here, allows direct and role mentions
        assertFalse(
            NotificationPolicyHelper.shouldNotifyMessage(
                settings = settings,
                spaceId = "sp1",
                categoryId = null,
                channelId = "chGeneral",
                isDirectMention = false,
                isEveryoneOrHere = true,
                isRoleMention = false,
                nowMs = now,
            ),
        )
        assertTrue(
            NotificationPolicyHelper.shouldNotifyMessage(
                settings = settings,
                spaceId = "sp1",
                categoryId = null,
                channelId = "chGeneral",
                isDirectMention = true,
                isEveryoneOrHere = false,
                isRoleMention = false,
                nowMs = now,
            ),
        )
        assertTrue(
            NotificationPolicyHelper.shouldNotifyMessage(
                settings = settings,
                spaceId = "sp1",
                categoryId = null,
                channelId = "chGeneral",
                isDirectMention = false,
                isEveryoneOrHere = false,
                isRoleMention = true,
                nowMs = now,
            ),
        )

        // Channel suppresses direct + roles (and inherits suppressEveryone from space)
        assertFalse(
            NotificationPolicyHelper.shouldNotifyMessage(
                settings = settings,
                spaceId = "sp1",
                categoryId = null,
                channelId = "chNoDirect",
                isDirectMention = true,
                isEveryoneOrHere = true,
                isRoleMention = true,
                nowMs = now,
            ),
        )
    }

    // ── OpusFmtpParser ──

    @Test
    fun `opus fmtp parser distinguishes stereo mono and unknown strictly per RFC 7587`() {
        assertEquals(AudioChannelsMode.UNKNOWN, OpusFmtpParser.detectChannelsMode(null))
        assertEquals(AudioChannelsMode.UNKNOWN, OpusFmtpParser.detectChannelsMode(""))
        assertEquals(AudioChannelsMode.UNKNOWN, OpusFmtpParser.detectChannelsMode("   "))

        assertEquals(
            AudioChannelsMode.MONO,
            OpusFmtpParser.detectChannelsMode("minptime=10;useinbandfec=1"),
        )
        assertEquals(
            AudioChannelsMode.MONO,
            OpusFmtpParser.detectChannelsMode("minptime=10;stereo=1;sprop-stereo=0"),
        )
        assertEquals(
            AudioChannelsMode.MONO,
            OpusFmtpParser.detectChannelsMode("minptime=10;sprop-stereo=10"),
        )

        assertEquals(
            AudioChannelsMode.STEREO,
            OpusFmtpParser.detectChannelsMode("sprop-stereo=1"),
        )
        assertEquals(
            AudioChannelsMode.STEREO,
            OpusFmtpParser.detectChannelsMode("minptime=10; sprop-stereo=1; useinbandfec=1"),
        )
        assertEquals(
            AudioChannelsMode.STEREO,
            OpusFmtpParser.detectChannelsMode("MINPTIME=10;SPROP-STEREO=1"),
        )
    }

    // ── UploadUrlResolver.isSameOriginAsInstance ──

    @Test
    fun `upload url resolver validates same origin strictly across scheme host and port`() {
        val instance = "https://chat.example.com"

        assertTrue(UploadUrlResolver.isSameOriginAsInstance("https://chat.example.com/api/uploads/a.png", instance))
        assertTrue(UploadUrlResolver.isSameOriginAsInstance("https://chat.example.com:443/api/uploads/a.png", instance))
        assertTrue(UploadUrlResolver.isSameOriginAsInstance("HTTPS://CHAT.EXAMPLE.COM/api/soundboard/files/a.wav", instance))
        assertTrue(
            UploadUrlResolver.isSameOriginAsInstance(
                "http://localhost:80/api/uploads/test.png",
                "http://localhost",
            ),
        )

        // Different host / subdomain / scheme / port must be rejected
        assertFalse(UploadUrlResolver.isSameOriginAsInstance("https://evil.example.com/api/uploads/a.png", instance))
        assertFalse(UploadUrlResolver.isSameOriginAsInstance("https://cdn.chat.example.com/a.png", instance))
        assertFalse(UploadUrlResolver.isSameOriginAsInstance("http://chat.example.com/api/uploads/a.png", instance))
        assertFalse(UploadUrlResolver.isSameOriginAsInstance("https://chat.example.com:8443/api/uploads/a.png", instance))

        // Non-HTTP schemes and blank/malformed inputs must be rejected
        assertFalse(UploadUrlResolver.isSameOriginAsInstance("javascript:alert(1)", instance))
        assertFalse(UploadUrlResolver.isSameOriginAsInstance("file:///etc/passwd", instance))
        assertFalse(UploadUrlResolver.isSameOriginAsInstance("ftp://chat.example.com/a.png", instance))
        assertFalse(UploadUrlResolver.isSameOriginAsInstance(null, instance))
        assertFalse(UploadUrlResolver.isSameOriginAsInstance("", instance))
        assertFalse(UploadUrlResolver.isSameOriginAsInstance("https://chat.example.com/a.png", null))
        assertFalse(UploadUrlResolver.isSameOriginAsInstance("not a valid uri ://", instance))
    }

    // ── FederationUserModels serialization ──

    @Test
    fun `federation user models decode server JSON payloads cleanly`() {
        val registryJson = """
            {
              "registry": [
                {
                  "origin": "https://peer.example.org",
                  "label": "Peer",
                  "username": "alice",
                  "remoteUserId": "u-99",
                  "status": "connected",
                  "addedAt": 1700000000000,
                  "lastConnectedAt": 1700000100000,
                  "disconnectedAt": null,
                  "errorMessage": null
                }
              ],
              "updatedAt": 1700000100000
            }
        """.trimIndent()
        val regResp = json.decodeFromString<UserFederationRegistryResponse>(registryJson)
        assertEquals(1700000100000L, regResp.updatedAt)
        assertEquals(1, regResp.registry.size)
        assertEquals("https://peer.example.org", regResp.registry[0].origin)
        assertEquals("connected", regResp.registry[0].status)

        val credJson = """{"origin":"https://peer.example.org","secret":"sec_123","provisioned":true}"""
        val cred = json.decodeFromString<FederationCredentialResponse>(credJson)
        assertEquals("https://peer.example.org", cred.origin)
        assertEquals("sec_123", cred.secret)
        assertTrue(cred.provisioned)

        val deleteJson = """
            {
              "results": {
                "https://peer.example.org": {"success": true},
                "https://other.example.org": {"success": false, "error": "owns_spaces", "ownedSpaces": [{"id":"sp1","name":"Meu Grupo"}]}
              }
            }
        """.trimIndent()
        val delResp = json.decodeFromString<FederationIdentityDeleteResponse>(deleteJson)
        assertEquals(true, delResp.results["https://peer.example.org"]?.success)
        assertEquals("owns_spaces", delResp.results["https://other.example.org"]?.error)
        assertEquals(1, delResp.results["https://other.example.org"]?.ownedSpaces?.size)
    }
}
