#!/usr/bin/env bash
# Balacopapo — Instalador / Atualizador 1-comando para qualquer distro Linux
# (CachyOS/Arch, Linux Mint, Ubuntu, Debian, Fedora KDE, openSUSE, Bazzite, etc.)
#
# Uso:
#   curl -fsSL https://raw.githubusercontent.com/RichardDavid7/balacopapo/main/scripts/install-linux.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/RichardDavid7/balacopapo/main/scripts/install-linux.sh | bash -s -- --alpha
#   curl -fsSL https://raw.githubusercontent.com/RichardDavid7/balacopapo/main/scripts/install-linux.sh | bash -s -- --uninstall

set -euo pipefail

REPO="RichardDavid7/balacopapo"
CHANNEL="stable"
UNINSTALL=0
EXTRA_ARGS=()

for arg in "$@"; do
  case "$arg" in
    --alpha|--prerelease)
      CHANNEL="alpha"
      ;;
    --uninstall|--remove)
      UNINSTALL=1
      ;;
    *)
      EXTRA_ARGS+=("$arg")
      ;;
  esac
done

if [ "$UNINSTALL" -eq 1 ]; then
  if [ -x "$HOME/.local/opt/balacopapo/uninstall.sh" ]; then
    exec "$HOME/.local/opt/balacopapo/uninstall.sh"
  elif [ -x "/opt/balacopapo/uninstall.sh" ]; then
    exec sudo /opt/balacopapo/uninstall.sh
  else
    echo "[Balacopapo] Nenhuma instalacao encontrada em ~/.local/opt/balacopapo ou /opt/balacopapo."
    exit 1
  fi
fi

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) ASSET_ARCH="x86_64" ;;
  aarch64|arm64) ASSET_ARCH="arm64" ;;
  *)
    echo "[Balacopapo] Arquitetura nao suportada: $ARCH" >&2
    exit 1
    ;;
esac

if ! command -v curl >/dev/null 2>&1; then
  echo "[Balacopapo] Erro: 'curl' e necessario para baixar o instalador." >&2
  exit 1
fi

API_URL="https://api.github.com/repos/${REPO}/releases/latest"
if [ "$CHANNEL" = "alpha" ]; then
  API_URL="https://api.github.com/repos/${REPO}/releases?per_page=10"
fi

echo "[Balacopapo] Buscando versao mais recente (${CHANNEL})..."
RELEASE_JSON="$(curl -fsSL -H "Accept: application/vnd.github+json" "$API_URL")"

# Security (HIGH-C4): parse structured `assets[].browser_download_url` instead of
# grepping the raw release JSON (which includes arbitrary markdown body text), and
# verify the downloaded `.run` installer against `SHA256SUMS-desktop.txt`.
parse_assets() {
  if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
data = json.load(sys.stdin)
releases = data if isinstance(data, list) else [data]
repo = sys.argv[1]
arch = sys.argv[2]
prefix = f"https://github.com/{repo}/releases/download/"
suffix = f"-linux-{arch}.run"
for rel in releases:
    if rel.get("draft"):
        continue
    run_url = ""
    sha_url = ""
    for a in rel.get("assets") or []:
        u = a.get("browser_download_url") or ""
        n = a.get("name") or ""
        if not u.startswith(prefix):
            continue
        if n.endswith(suffix) and not run_url:
            run_url = u
        elif n in ("SHA256SUMS-desktop.txt", "SHA256SUMS.txt") and not sha_url:
            sha_url = u
    if run_url:
        print(run_url)
        print(sha_url)
        sys.exit(0)
' "$REPO" "$ASSET_ARCH"
  elif command -v jq >/dev/null 2>&1; then
    printf '%s' "$RELEASE_JSON" | jq -r --arg repo "$REPO" --arg suffix "-linux-${ASSET_ARCH}.run" '
      (if type == "array" then . else [.] end)
      | map(select(.draft | not))
      | map({
          run: ([.assets[]? | select((.browser_download_url | startswith("https://github.com/" + $repo + "/releases/download/")) and (.name | endswith($suffix))) | .browser_download_url][0] // ""),
          sha: ([.assets[]? | select((.browser_download_url | startswith("https://github.com/" + $repo + "/releases/download/")) and (.name == "SHA256SUMS-desktop.txt" or .name == "SHA256SUMS.txt")) | .browser_download_url][0] // "")
        })
      | map(select(.run != ""))
      | .[0] // empty
      | "\(.run)\n\(.sha)"
    '
  else
    echo "[Balacopapo] Erro: 'python3' ou 'jq' e necessario para validar os assets da release com seguranca." >&2
    exit 1
  fi
}

PARSED_URLS="$(printf '%s' "$RELEASE_JSON" | parse_assets)"
DOWNLOAD_URL="$(printf '%s\n' "$PARSED_URLS" | sed -n '1p')"
CHECKSUM_URL="$(printf '%s\n' "$PARSED_URLS" | sed -n '2p')"

if [ -z "$DOWNLOAD_URL" ]; then
  echo "[Balacopapo] Nao foi possivel encontrar o instalador .run para linux-${ASSET_ARCH} nesta release." >&2
  echo "[Balacopapo] Verifique manualmente em: https://github.com/${REPO}/releases" >&2
  exit 1
fi

if [ -z "$CHECKSUM_URL" ]; then
  echo "[Balacopapo] Erro: manifesto SHA256SUMS-desktop.txt ausente na release — abortando por seguranca." >&2
  exit 1
fi

if ! command -v sha256sum >/dev/null 2>&1; then
  echo "[Balacopapo] Erro: 'sha256sum' e necessario para verificar a integridade do instalador." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/balacopapo-webinstall.XXXXXX")"
chmod 0700 "$TMP_DIR"
trap 'rm -rf "$TMP_DIR"' EXIT

ASSET_BASENAME="$(basename "$DOWNLOAD_URL")"
INSTALLER_FILE="${TMP_DIR}/${ASSET_BASENAME}"
CHECKSUMS_FILE="${TMP_DIR}/SHA256SUMS-desktop.txt"

echo "[Balacopapo] Baixando checksums: $(basename "$CHECKSUM_URL")"
curl -fsSL "$CHECKSUM_URL" -o "$CHECKSUMS_FILE"

EXPECTED_SHA="$(awk -v target="$ASSET_BASENAME" '{
  name = $2;
  sub(/^\*/, "", name);
  sub(/^.*\//, "", name);
  if (name == target && $1 ~ /^[0-9a-fA-F]{64}$/) { print tolower($1); exit 0; }
}' "$CHECKSUMS_FILE")"

if [ -z "$EXPECTED_SHA" ]; then
  echo "[Balacopapo] Erro: hash SHA-256 para ${ASSET_BASENAME} nao encontrado em SHA256SUMS-desktop.txt." >&2
  exit 1
fi

echo "[Balacopapo] Baixando: ${ASSET_BASENAME}"
curl -fL --progress-bar "$DOWNLOAD_URL" -o "$INSTALLER_FILE"

ACTUAL_SHA="$(sha256sum "$INSTALLER_FILE" | awk '{print tolower($1)}')"
if [ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]; then
  echo "[Balacopapo] Erro: falha na verificacao SHA-256 (esperado ${EXPECTED_SHA}, obtido ${ACTUAL_SHA})." >&2
  exit 1
fi
echo "[Balacopapo] Integridade SHA-256 verificada com sucesso."
chmod 0755 "$INSTALLER_FILE"

echo "[Balacopapo] Executando instalador..."
bash "$INSTALLER_FILE" --yes "${EXTRA_ARGS[@]}"
