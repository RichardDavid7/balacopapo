# Balacopapo Android

Cliente Android nativo (**Kotlin + Jetpack Compose + LiveKit WebRTC nativo**) para instâncias self-hosted do [Balacopapo](https://github.com/RichardDavid7/balacopapo), focado em baixa latência, eficiência de bateria estilo Mumble/Mumla e paridade completa com a versão web.

- **Application ID:** `com.balacopapo.android`
- **Deep Links:** `balacopapo://join/<código>` e `balacopapo://auth?oidc_ticket=<ticket>`

## Recursos Principais
- **Autenticação completa:** login por senha, registro por convite e **OIDC (SSO)** com handoff no navegador + deep link `balacopapo://`.
- **Voz e Vídeo de baixa latência:**
  - `livekit-android` (WebRTC nativo + Opus configurável em hierarquia)
  - `ForegroundService` persistente com controles na notificação (*Mudo / Ensurdecer / Sair*)
  - Roteamento nativo (Bluetooth, Alto-falante, Fone com fio, Auricular), PTT (tela e botões Volume+/Volume-), Buffer contra jitter, Picture-in-Picture (PiP), Screen Share configurável e **Apontar na Stream** (mira arrastável no fullscreen)
  - Soundboard integrado + Chat na chamada + `GlobalVoiceMiniBar`
- **Grupos, Canais, DMs & Administração:**
  - Menu vertical de Configurações (Conta com troca de `@username`, Aparência 5 idiomas, Voz & Vídeo, Privacidade, Conexões, Notificações, Aplicativo/Obtainium)
  - **12 painéis de Administração da Instância** (Geral, Registro & Convites, Federação, Transmissão + Orçamento de upload, Áudio Opus, Soundboard, Armazenamento + Retenção de Grupos, Usuários, OIDC, Ban por IP + feeds OPNsense/Nginx, Atualizações e Telemetria)
  - Administração completa de **Grupos, Canais, Categorias, Cargos (23 permissões) e Retenção de Arquivos** (Grupo / Canal / Mensagem)

## Instalação e Atualizações Automáticas com Obtainium

As GitHub Releases (`v*`) do repositório publicam o APK padronizado `Balacopapo-<tag>-android.apk` + `SHA256SUMS-android.txt` + `obtainium.json`.

### Opção 1 — 1 clique pelo próprio app
Abra **Configurações → Aplicativo e Atualizações → Adicionar / Atualizar pelo Obtainium**.

### Opção 2 — Importar configuração pronta (`obtainium.json`)
Baixe ou importe [obtainium.json](./obtainium.json) diretamente no **Obtainium** (*Importar / Exportar → Importar*).

### Opção 3 — Configuração manual no Obtainium
1. Abra o **Obtainium** → **Adicionar App** → cole `https://github.com/RichardDavid7/balacopapo`.
2. Ative **Incluir pré-releases** (para versões `-alpha`/`-beta`).
3. Ative **Voltar para releases anteriores (Fallback to older releases)** *(necessário porque o monorepo também publica releases de desktop/utilities sem APK)*.
4. Em **Expressão regular para filtrar APKs**, informe:
   ```regex
   Balacopapo-.*-android\.apk$
   ```

## GitHub Actions
- `.github/workflows/android-ci.yml`: roda `check-i18n.mjs`, testes unitários e `assembleDebug` sempre que `clients/android/**` é alterado.
- `.github/workflows/release.yml`: ao enviar uma tag `v*`, compila o APK (assinado se os secrets `ANDROID_KEYSTORE_*` estiverem configurados) e publica na GitHub Release pronto para o Obtainium.

## Build Local
1. Instale **JDK 21** e **Android SDK (API 35)**.
2. Configure `JAVA_HOME` e `ANDROID_HOME`.
3. Execute:
   ```bash
   ./gradlew assembleDebug
   ```
   Saída: `app/build/outputs/apk/debug/app-debug.apk`.
