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

    // ── MessageEmbed, DmMessage.embeds & LinkEmbedHelper ──

    @Test
    fun `message embed decodes server JSON payload and preserves legacy compatibility`() {
        val serverJson = """
            {
              "id": "emb-1",
              "messageId": "msg-10",
              "dmMessageId": null,
              "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
              "embedType": "video",
              "provider": "youtube",
              "title": "Demo Video",
              "description": "Descricao de teste",
              "image": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
              "embedUrl": "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
              "width": 1280,
              "height": 720,
              "color": "#FF0000",
              "createdAt": 1730000000000
            }
        """.trimIndent()
        val decoded = json.decodeFromString<MessageEmbed>(serverJson)
        assertEquals("emb-1", decoded.id)
        assertEquals("msg-10", decoded.messageId)
        assertNull(decoded.dmMessageId)
        assertEquals("video", decoded.embedType)
        assertEquals("video", decoded.effectiveType)
        assertEquals("youtube", decoded.provider)
        assertEquals("youtube", decoded.effectiveProvider)
        assertEquals("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", decoded.image)
        assertEquals("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", decoded.effectiveImage)
        assertEquals("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", decoded.embedUrl)
        assertEquals(1280, decoded.width)
        assertEquals(720, decoded.height)
        assertEquals(1730000000000L, decoded.createdAt)

        val legacy = MessageEmbed(
            id = "legacy-1",
            type = "image",
            siteName = "Example",
            thumbnailUrl = "https://example.com/thumb.png",
        )
        assertEquals("image", legacy.effectiveType)
        assertEquals("Example", legacy.effectiveProvider)
        assertEquals("https://example.com/thumb.png", legacy.effectiveImage)
    }

    @Test
    fun `dm message toChannelMessage preserves embeds`() {
        val dmJson = """
            {
              "id": "dm-msg-1",
              "dmChannelId": "dm-ch-9",
              "userId": "u-1",
              "content": "Veja https://youtu.be/dQw4w9WgXcQ",
              "createdAt": 1730000001000,
              "embeds": [
                {
                  "id": "emb-dm-1",
                  "dmMessageId": "dm-msg-1",
                  "url": "https://youtu.be/dQw4w9WgXcQ",
                  "embedType": "video",
                  "provider": "youtube",
                  "title": "Clip DM",
                  "image": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
                  "embedUrl": "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
                }
              ]
            }
        """.trimIndent()
        val dmMessage = json.decodeFromString<DmMessage>(dmJson)
        assertEquals(1, dmMessage.embeds.size)
        val channelMessage = dmMessage.toChannelMessage()
        assertEquals("dm-ch-9", channelMessage.channelId)
        assertEquals(1, channelMessage.embeds.size)
        assertEquals("emb-dm-1", channelMessage.embeds[0].id)
        assertEquals("dm-msg-1", channelMessage.embeds[0].dmMessageId)
        assertEquals("youtube", channelMessage.embeds[0].effectiveProvider)
    }

    @Test
    fun `link embed helper extracts youtube ids across supported url variants`() {
        assertEquals("dQw4w9WgXcQ", LinkEmbedHelper.extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ", LinkEmbedHelper.extractYouTubeVideoId("https://youtube.com/watch?feature=share&v=dQw4w9WgXcQ&t=42"))
        assertEquals("dQw4w9WgXcQ", LinkEmbedHelper.extractYouTubeVideoId("https://m.youtube.com/watch?v=dQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ", LinkEmbedHelper.extractYouTubeVideoId("https://music.youtube.com/watch?v=dQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ", LinkEmbedHelper.extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?si=test123"))
        assertEquals("dQw4w9WgXcQ", LinkEmbedHelper.extractYouTubeVideoId("https://www.youtube.com/shorts/dQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ", LinkEmbedHelper.extractYouTubeVideoId("https://youtube.com/live/dQw4w9WgXcQ?feature=share"))
        assertEquals("dQw4w9WgXcQ", LinkEmbedHelper.extractYouTubeVideoId("https://www.youtube.com/embed/dQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ", LinkEmbedHelper.extractYouTubeVideoId("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"))

        assertNull(LinkEmbedHelper.extractYouTubeVideoId("https://www.youtube.com/watch?v=tooShort"))
        assertNull(LinkEmbedHelper.extractYouTubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ"))
        assertNull(LinkEmbedHelper.extractYouTubeVideoId("not a url"))
    }

    @Test
    fun `link embed helper validates iframe embed urls strictly`() {
        assertEquals(
            "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
            LinkEmbedHelper.sanitizeIframeEmbedUrl("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"),
        )
        assertEquals(
            "https://player.vimeo.com/video/123456789",
            LinkEmbedHelper.sanitizeIframeEmbedUrl("  https://player.vimeo.com/video/123456789  "),
        )
        assertEquals(
            "https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT",
            LinkEmbedHelper.sanitizeIframeEmbedUrl("https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT"),
        )

        assertNull(LinkEmbedHelper.sanitizeIframeEmbedUrl("http://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"))
        assertNull(LinkEmbedHelper.sanitizeIframeEmbedUrl("https://evil.example.com/embed/dQw4w9WgXcQ"))
        assertNull(LinkEmbedHelper.sanitizeIframeEmbedUrl("https://www.youtube.com@evil.example.com/embed/dQw4w9WgXcQ"))
        assertNull(LinkEmbedHelper.sanitizeIframeEmbedUrl("javascript:alert(1)"))
        assertNull(LinkEmbedHelper.sanitizeIframeEmbedUrl(null))
        assertNull(LinkEmbedHelper.sanitizeIframeEmbedUrl("   "))
    }

    @Test
    fun `link embed helper extracts urls and resolves embeds with enrichment and fallback without duplicates`() {
        val urls = LinkEmbedHelper.extractHttpUrls(
            "Veja (https://youtu.be/dQw4w9WgXcQ), https://cdn.example.com/pic.png! e novamente https://youtu.be/dQw4w9WgXcQ.",
        )
        assertEquals(
            listOf("https://youtu.be/dQw4w9WgXcQ", "https://cdn.example.com/pic.png"),
            urls,
        )

        val serverEmbeds = listOf(
            MessageEmbed(
                id = "srv-yt",
                url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                embedType = "generic",
                title = "Titulo do Servidor",
            ),
        )
        val content = """
            Confira https://youtu.be/dQw4w9WgXcQ
            Convite https://chat.example.com/invite/ABC123
            Foto https://cdn.example.com/photo.webp?w=600
            Video https://cdn.example.com/clip.mp4
            Audio https://cdn.example.com/track.mp3?token=1
            Outro YT https://youtube.com/shorts/abcdefghijk
        """.trimIndent()

        val resolved = LinkEmbedHelper.resolveEmbedsForMessage(content, serverEmbeds)
        assertEquals(5, resolved.size)

        // 1. Server YouTube embed enriched and NOT duplicated by youtu.be link in content
        val first = resolved[0]
        assertEquals("srv-yt", first.id)
        assertEquals("video", first.embedType)
        assertEquals("youtube", first.provider)
        assertEquals("Titulo do Servidor", first.title)
        assertEquals("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", first.embedUrl)
        assertEquals("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", first.image)

        // 2. Fallback image (invite URL skipped)
        assertEquals("image", resolved[1].effectiveType)
        assertEquals("https://cdn.example.com/photo.webp?w=600", resolved[1].effectiveImage)

        // 3. Fallback video
        assertEquals("video", resolved[2].effectiveType)
        assertEquals("https://cdn.example.com/clip.mp4", resolved[2].url)

        // 4. Fallback audio
        assertEquals("audio", resolved[3].effectiveType)
        assertEquals("track.mp3", resolved[3].title)

        // 5. Fallback second YouTube video
        assertEquals("yt:abcdefghijk", resolved[4].id)
        assertEquals("youtube", resolved[4].provider)
        assertEquals("https://www.youtube-nocookie.com/embed/abcdefghijk", resolved[4].embedUrl)
    }
}
