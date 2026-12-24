---
description: Versões reais do projeto Balacopapo e armadilhas recorrentes de CI, lint, i18n, build e ambiente Windows.
---

# Balacopapo — Regras, Versões e Armadilhas de CI

> **Regra viva:** Sempre que encontrar uma nova armadilha de CI, build, lint, i18n ou divergência de versão, atualize este arquivo imediatamente.

## 1. Versões Reais da Stack (não confie na tabela desatualizada do `CLAUDE.md`)

- **Node.js:** `>=22.12.0` (CI testa matriz **Node 22 e 24**; `.nvmrc` / Docker usam Node 24)
- **pnpm:** `10.34.3` (`packageManager` travado no `package.json`; CI usa `pnpm install --frozen-lockfile`)
- **TypeScript:** `^5.7.2` (`web`, `desktop`), `^5.4.0` (`server`)
- **Server (`@backspace/server`):**
  - **Fastify:** `^5.12.9` (**Fastify 5**, não 4 como diz `CLAUDE.md`)
  - **Drizzle ORM:** `^0.45.4` / `drizzle-kit`: `^0.31.11`
  - **SQLite:** `better-sqlite3` `^13.2.0` (`ignoredBuiltDependencies` no pnpm)
  - **LiveKit Server SDK:** `^2.20.1`
- **Web (`@backspace/web`):**
  - **React:** `^18.3.1`, **Vite:** `^8.4.1`, **Tailwind CSS:** `^3.4.15`, **Zustand:** `^5.1.0`
  - **LiveKit Client:** `^2.26.2`, `@livekit/components-react`: `^2.9.26`
  - **i18next:** `27.2.12`, `react-i18next`: `18.0.3`
  - **Vitest:** `^4.1.12`
- **Desktop (`@backspace/desktop`):**
  - **Electron:** `^43.9.1`, `electron-builder`: `^26.18.0`
  - **uiohook-napi:** `^1.5.5` (com patch em `patches/uiohook-napi@1.5.5.patch`)
  - **@vencord/venmic:** `7.2.5` (optionalDependency, Linux)
- **Lint:**
  - **ESLint:** `^10.17.0` + `typescript-eslint` `^8.75.0` + `eslint-plugin-react-hooks` `^7.1.1`

---

## 2. Checklist Obrigatório Antes de Dar Commit/Push (Portas de CI)

O workflow `.github/workflows/ci.yml` bloqueia merge nos seguintes checks — **todos** devem passar localmente antes de concluir uma tarefa:

1. **Build completo (`shared` → `server` → `web` + check de i18n):**
   ```powershell
   pnpm build
   ```
   - Inclui `node scripts/check-i18n.mjs` dentro do build de `@backspace/web`.
2. **Tamanho do precache Workbox (falha se qualquer chunk passar de 90% do limite):**
   ```powershell
   node scripts/check-precache-size.mjs
   ```
3. **Typecheck do Desktop (NÃO roda no `pnpm build`!):**
   ```powershell
   pnpm --filter @backspace/desktop build:ts
   ```
4. **Typecheck dos testes E2E do Server (`tsconfig.e2e.json` NÃO roda no `pnpm build`!):**
   ```powershell
   pnpm --filter @backspace/server typecheck:e2e
   ```
5. **ESLint estrito (`--max-warnings 0 --pass-on-unpruned-suppressions`):**
   ```powershell
   pnpm lint
   ```
   - **Armadilha:** Qualquer warning novo quebra o CI. Se você corrigir um arquivo que tinha supressões em `eslint-suppressions.json`, rode `pnpm lint:prune` ou garanta que não há violações novas.
6. **Testes em todos os pacotes (inclui E2E de federação):**
   ```powershell
   pnpm -r test
   ```
7. **Dockerfile (`build-image`):**
   - O `Dockerfile` copia arquivos e diretórios **explicitamente um a um**. Se adicionar um novo script/arquivo em `scripts/` ou na raiz usado no build, precisa adicioná-lo no `Dockerfile` também, senão o job `Build container image` falha no CI mesmo com tudo passando localmente.

---

## 3. Armadilhas Recorrentes

- **i18n (`scripts/check-i18n.mjs`):**
  - Nunca coloque strings visíveis ao usuário hardcoded em componentes novos ou alterados; adicione as chaves em **todos** os catálogos de idioma exigidos pelo `check-i18n.mjs` (ex.: `en`, `pt-BR`, etc.), senão o build falha.
  - Sempre rode `pnpm check:i18n` após mexer em textos/labels.
- **`@backspace/shared` precisa ser compilado antes do typecheck dos outros pacotes:**
  - Sempre rode `pnpm build:shared` se alterou tipos/constantes em `packages/shared`.
- **Importação de `@backspace/shared`:**
  - Cuidado com imports internos (`@backspace/shared/src/...`) vs barrel (`@backspace/shared`) — verifique compatibilidade com `tsc` e `Dockerfile`.
- **Windows / PowerShell 5.1:**
  - Não use `&&` no PowerShell 5.1 (use `;` e verifique `$LASTEXITCODE`).
  - Se `git log` / `git diff` falhar com `cannot spawn less`, use `git --no-pager ...` ou `git config --global core.pager ""`.
  - No Windows, comandos `pnpm install`/`add`/`remove` devem rodar fora do sandbox quando aplicável.
  - `uiohook-napi` no `postinstall` pode avisar que pulou o rebuild nativo sem build tools — isso não afeta `server`, `web` nem `build:ts` do `desktop`.
- **Interop Backspace ↔ Balacopapo:**
  - Usuários podem entrar na mesma call usando o client oficial do **Backspace** (que não tem recursos exclusivos do Balacopapo como P2P screen share, `codec_caps`, etc.). Sempre garanta fallback seguro e compatibilidade de protocolo para clientes sem suporte às extensões do Balacopapo.

- **No raw `vw`/`vh` units in `packages/web/src/`**: `src/platform/viewportTokens.test.ts` scans all production web files and fails CI on raw `100vw`/`100vh` (breaks interface scaling). Use `100%` or `var(--app-vw)` / `var(--app-vh)`.

- **Never change `versionName` fallback in `clients/android/app/build.gradle.kts` independently of `package.json`**: `packages/server/test/version-consistency.test.ts` asserts that `package.json`, Rust, Tauri, Inno Setup, and Android `build.gradle.kts` all share the exact same fallback version (`1.3.0`). Release workflows pass `-PversionName` from the git tag.
