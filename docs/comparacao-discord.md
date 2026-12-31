# Balacopapo vs. Plataformas Proprietárias (ex.: Discord)

Uma comparação direta e honesta entre o **Balacopapo** (self-hosted, código aberto AGPL-3.0) e plataformas proprietárias centralizadas na nuvem.

---

## Tabela Comparativa

| Recurso | Balacopapo | Plataforma Proprietária (Nuvem) |
|---|---|---|
| **Preço / Assinatura** | **100% gratuito** (sem planos pagos ou recursos travados) | Recursos principais de vídeo/áudio/anexos exigem **assinatura paga** |
| **Controle dos dados / Hospedagem** | **Self-hosted** (seu próprio servidor, NAS ou VPS) | Nuvem proprietária (sem hospedagem própria) |
| **Telemetria e rastreamento** | **Zero telemetria** | Coleta de telemetria e análise de comportamento |
| **Qualidade de Stream (Tela)** | **1080p60 / 4K nativo** + P2P direto de alta nitidez (sem cair para 320p) | Plano grátis limitado a **720p30** (1080p60/4K exige assinatura) |
| **Áudio de Voz & Música** | Opus até **512 kbps estéreo** em modo Música (sem compressão/filtros, como gravação nativa do sistema) + presets de voz/áudio + buffer anti-jitter | Padrão 64 kbps (taxas maiores exigem níveis pagos do servidor e ainda ficam abaixo) |
| **Áudio apenas da janela** | ✅ Nativo | ✅ Nativo |
| **Controle Remoto da Tela** | ✅ **Embutido** (Mouse 3D, Teclado, **Gamepads 1–4** e Modo Administrador) | ❌ Não possui |
| **Mira ao vivo na stream** | ✅ Clique para apontar direto sobre a tela/jogo | ❌ Não possui |
| **Voz P2P + Modo Sobrevivência** | ✅ Rota P2P direta quando for menor latência; call sobrevive se o servidor cair | ❌ 100% dependente dos servidores centrais |
| **Envio de arquivos grandes** | **Limite definido por você** + transferência **P2P direta** na DM | Limite baixo no plano grátis (maiores exigem assinatura) |
| **Bot de Música integrado** | ✅ **Busca/links online com cache, Subsonic e DLNA** + Vote-Skip no mini-player | Bots externos frequentemente derrubados por restrições |
| **Ponte de Voz para migração** | ✅ **Embutida** (48 kHz estéreo) para migrar sem dividir o grupo | ❌ Não possui |
| **Quadro Branco na Call** | ✅ **Quadro quase infinito** com pressão de caneta, zoom e salvo por 7 dias | Limitado ou pago via extensões |
| **Minigames na Call** | ✅ **14 atividades integradas** (Desenha & Adivinha com 750+ palavras, 21, Cartas, Dominó, Xadrez, Damas, Co-op etc.) — todas grátis | Parte limitada ou paga |
| **Soundboard** | ✅ Pastas, favoritos, editor WAV no navegador e atalhos globais sem paywall | Restrições fora do servidor sem assinatura |
| **Spoilers (texto e anexos)** | ✅ `||texto||` + botão 1-clique em fotos, vídeos, áudios e arquivos | ✅ `||texto||` + marcação em anexos |
| **Pop-out de chamada / streams** | ✅ Destacar call inteira ou fixar várias streams/câmeras em popups | ✅ Pop-out de chamada |
| **Temas e Papel de Parede** | ✅ 12 temas + criador Claro/Escuro + papel de parede com blur | Temas extras exigem assinatura |
| **Webcam UVC em Hardware** | ✅ Anticintilação 50/60 Hz e trava de FPS no escuro | ❌ Não possui |
| **OIDC / SSO e Ban IP com feeds** | ✅ Nativo para administração própria | ❌ Não possui |
| **Federação entre servidores** | ✅ Conecte várias instâncias independentes | ❌ Ecossistema fechado |
| **Escala de comunidades gigantes** | Pensado para grupos, amigos e comunidades privadas/médias | ✅ Servidores públicos com centenas de milhares de membros |
| **Ecossistema de bots públicos** | API de Grupo (`bp_...`) + Balacopapo Utilidades | ✅ Milhares de bots públicos prontos |
| **App nativo em lojas móveis** | Mobile nativo via APK + Web/PWA | ✅ Publicado nas lojas oficiais |

---

## Quando o Balacopapo brilha mais
- **Grupos de amigos, times e famílias** que querem qualidade máxima de voz/vídeo (**1080p60**, **512 kbps estéreo sem compressão**, arquivos sem limite artificial) **sem pagar assinatura**.
- Quem joga junto e quer **Controle Remoto + Gamepads 1–4**, **Mira na stream**, **Overlay leve** e **Quadro Branco / Minigames** tudo no mesmo app.
- Quem roda servidor doméstico/NAS/VPS e quer **privacidade total, OIDC/SSO, mídia local (Subsonic/DLNA)** e zero rastreamento.
- Quem quer migrar aos poucos usando a **Ponte de Voz** sem deixar ninguém de fora.

## Quando uma plataforma proprietária ainda faz mais sentido
- Comunidades públicas massivas (dezenas de milhares de pessoas) que dependem de descoberta global e bots públicos prontos.
- Grupos onde todos exigem instalação exclusiva pelas lojas fechadas de aplicativos móveis.
