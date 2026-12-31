# Balacopapo vs. Discord

Uma comparação direta e honesta entre o **Balacopapo** (self-hosted, código aberto AGPL-3.0) e o **Discord** (serviço proprietário na nuvem).

---

## Tabela Comparativa

| Recurso | Balacopapo | Discord |
|---|---|---|
| **Preço / Assinatura** | **100% gratuito** (sem Nitro ou recursos bloqueados) | Recursos principais de mídia exigem **Nitro** |
| **Controle dos dados / Hospedagem** | **Self-hosted** (seu servidor/NAS/VPS, SQLite próprio) | Nuvem proprietária (sem hospedagem própria) |
| **Telemetria e rastreamento** | **Zero telemetria** | Coleta de telemetria e análise de uso |
| **Qualidade de Stream (Tela)** | **1080p60 / 4K nativo** + P2P direto de alta nitidez (sem cair para 320p) | Grátis limitado a **720p30** (1080p60/4K exige Nitro) |
| **Áudio de Voz & Música** | Opus até **320 kbps estéreo** + presets de voz/áudio + buffer anti-jitter | Padrão 64 kbps (96–384 kbps exige Boosts pagos) |
| **Áudio apenas da janela** | ✅ Nativo (Windows 11 WASAPI + Linux PipeWire) | ✅ Nativo |
| **Controle Remoto da Tela (estilo Parsec)** | ✅ **Embutido** (Mouse 3D, Teclado, **Gamepads 1–4** e Modo Admin UAC) | ❌ Não possui |
| **Mira ao vivo na stream** | ✅ Clique para apontar direto sobre a tela/jogo | ❌ Não possui |
| **Voz P2P + Modo Sobrevivência** | ✅ Rota P2P direta se for menor latência; call sobrevive se o servidor cair | ❌ 100% dependente dos servidores centrais |
| **Envio de arquivos grandes** | **Limite definido por você** + transferência **P2P direta** na DM | 10 MB grátis (50–500 MB exige Nitro) |
| **Bot de Música integrado** | ✅ **YouTube (com cache), Navidrome e DLNA** + Vote-Skip no mini-player | Bots de YouTube frequentemente bloqueados por DMCA |
| **Ponte de Voz com Discord** | ✅ **Embutida** (DAVE E2EE 48 kHz) para migrar sem dividir o grupo | ❌ Não possui |
| **Quadro Branco na Call** | ✅ **Quadro quase infinito** com pressão de caneta, zoom e salvo por 7 dias | Limitado / pago em atividades de terceiros |
| **Minigames na Call** | ✅ **14 atividades integradas** (Gartic 750+ palavras, 21, UNO, Dominó, Xadrez, Damas, Co-op etc.) — todas grátis | Algumas atividades grátis, maioria limitada ou paga |
| **Soundboard** | ✅ Pastas, favoritos, editor WAV no navegador e atalhos globais (sem limite de Nitro) | Limitado fora do servidor sem Nitro |
| **Spoilers (texto e anexos)** | ✅ `||texto||` + botão 1-clique em fotos, vídeos, áudios e arquivos | ✅ `||texto||` + marcação em anexos |
| **Pop-out de chamada / streams** | ✅ Destacar call inteira ou fixar várias streams/câmeras em popups | ✅ Pop-out de chamada |
| **Temas e Papel de Parede** | ✅ 12 temas + criador Claro/Escuro + papel de parede com blur | Temas extras exigem Nitro |
| **Webcam UVC em Hardware** | ✅ Anticintilação 50/60 Hz e trava de FPS no escuro (`balacopapo-camera-uvc`) | ❌ Não possui |
| **OIDC / SSO e Ban IP (OPNsense/Nginx)** | ✅ Nativo para administração própria | ❌ Não possui |
| **Federação entre servidores** | ✅ Conecte várias instâncias independentes | ❌ Ecossistema fechado |
| **Escala de comunidades gigantes** | Pensado para grupos, amigos e comunidades privadas/médias | ✅ Servidores públicos com centenas de milhares de membros |
| **Ecossistema de bots públicos** | API de Grupo (`bp_...`) + Balacopapo Utilidades | ✅ Milhares de bots públicos prontos |
| **App nativo iOS (App Store)** | Web / PWA no iOS (Android é 100% nativo) | ✅ App nativo na App Store |

---

## Quando o Balacopapo brilha mais
- **Grupos de amigos, clãs, times e famílias** que querem qualidade máxima de voz/vídeo (**1080p60**, **320 kbps**, arquivos sem limite de 10 MB) **sem pagar assinatura**.
- Quem joga junto e quer **Controle Remoto + Gamepads 1–4 estilo Parsec**, **Mira na stream**, **Overlay leve** e **Quadro Branco / Minigames** tudo no mesmo app.
- Quem roda homelab/NAS (**TrueNAS, Docker, VPS**) e quer **privacidade total, OIDC/SSO, Navidrome/DLNA** e zero rastreamento.
- Quem quer migrar aos poucos: a **Ponte de Voz com Discord (DAVE)** permite que quem está no Balacopapo converse em tempo real com quem ainda ficou na call do Discord.

## Quando o Discord ainda faz mais sentido
- Comunidades públicas massivas (dezenas de milhares de pessoas) que dependem de descoberta pública global e bots específicos do ecossistema Discord.
- Grupos onde a maioria usa iPhone e faz questão absoluta de um app nativo publicado na App Store (no iOS o Balacopapo roda via PWA).
