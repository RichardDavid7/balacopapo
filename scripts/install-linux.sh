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

DOWNLOAD_URL="$(printf '%s' "$RELEASE_JSON" | grep -oE "https://github\.com/${REPO}/releases/download/[^\"]+-linux-${ASSET_ARCH}\.run" | head -n 1 || true)"

if [ -z "$DOWNLOAD_URL" ]; then
  echo "[Balacopapo] Nao foi possivel encontrar o instalador .run para linux-${ASSET_ARCH} nesta release." >&2
  echo "[Balacopapo] Verifique manualmente em: https://github.com/${REPO}/releases" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/balacopapo-webinstall.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

INSTALLER_FILE="${TMP_DIR}/balacopapo-installer.run"
echo "[Balacopapo] Baixando: $(basename "$DOWNLOAD_URL")"
curl -fL --progress-bar "$DOWNLOAD_URL" -o "$INSTALLER_FILE"
chmod 0755 "$INSTALLER_FILE"

echo "[Balacopapo] Executando instalador..."
bash "$INSTALLER_FILE" --yes "${EXTRA_ARGS[@]}"
