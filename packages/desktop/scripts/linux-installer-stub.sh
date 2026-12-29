#!/usr/bin/env bash
# Balacopapo — Universal Linux Self-Extracting Installer & Updater (.run)
#
# Installs Balacopapo cleanly into ~/.local/opt/balacopapo (or /opt/balacopapo
# when run as root), creates the Start Menu / application launcher shortcut,
# registers balacopapo:// and backspace:// protocol handlers, installs the app
# icon, and creates an uninstaller.
#
# After installation you can safely delete this .run file.
# Running a newer .run file upgrades the existing installation in-place while
# preserving all user settings (~/.config/Balacopapo).

set -euo pipefail

APP_NAME="Balacopapo"
APP_ID="balacopapo"
VERSION="__BALACOPAPO_VERSION__"
PAYLOAD_SHA256="__BALACOPAPO_SHA256__"
PAYLOAD_SIZE="__BALACOPAPO_SIZE__"
SELF_PATH="$(readlink -f "$0" 2>/dev/null || realpath "$0" 2>/dev/null || printf '%s' "$0")"

NON_INTERACTIVE=0
ACTION="install"
SYSTEM_WIDE=0

if [ "$(id -u)" -eq 0 ]; then
  SYSTEM_WIDE=1
fi

for arg in "$@"; do
  case "$arg" in
    --yes|-y|--silent|--non-interactive)
      NON_INTERACTIVE=1
      ;;
    --uninstall|--remove)
      ACTION="uninstall"
      ;;
    --system)
      SYSTEM_WIDE=1
      ;;
    --user)
      SYSTEM_WIDE=0
      ;;
    --help|-h)
      cat <<EOF
${APP_NAME} ${VERSION} — Instalador Universal Linux

Uso:
  sh "$(basename "$SELF_PATH")" [opcoes]

Opcoes:
  -y, --yes        Instalar ou atualizar sem perguntas interativas
  --uninstall      Remover o ${APP_NAME} instalado (mantem configuracoes do usuario)
  --user           Instalar apenas para o usuario atual (~/.local/opt/${APP_ID})
  --system         Instalar para todos os usuarios (/opt/${APP_ID}, requer root)
  -h, --help       Mostrar esta ajuda
EOF
      exit 0
      ;;
  esac
done

if [ "$SYSTEM_WIDE" -eq 1 ]; then
  if [ "$(id -u)" -ne 0 ]; then
    echo "Erro: --system requer privilegios de administrador (sudo)." >&2
    exit 1
  fi
  INSTALL_DIR="/opt/${APP_ID}"
  BIN_DIR="/usr/local/bin"
  APPS_DIR="/usr/share/applications"
  ICON_BASE="/usr/share/icons/hicolor"
else
  INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/../opt/${APP_ID}"
  # Normalize to clean ~/.local/opt/balacopapo when using default XDG_DATA_HOME
  if [ -z "${XDG_DATA_HOME:-}" ]; then
    INSTALL_DIR="$HOME/.local/opt/${APP_ID}"
  else
    INSTALL_DIR="${XDG_DATA_HOME}/${APP_ID}/app"
  fi
  BIN_DIR="$HOME/.local/bin"
  APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  ICON_BASE="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor"
fi

APPIMAGE_DEST="${INSTALL_DIR}/Balacopapo.AppImage"
LAUNCHER_DEST="${INSTALL_DIR}/launch.sh"
VERSION_FILE="${INSTALL_DIR}/version.txt"
UNINSTALL_DEST="${INSTALL_DIR}/uninstall.sh"
DESKTOP_FILE="${APPS_DIR}/balacopapo.desktop"
ICON_DEST="${ICON_BASE}/256x256/apps/balacopapo.png"

# Detect GUI dialog helper when launched from file manager (no TTY + display active)
UI_MODE="cli"
if [ "$NON_INTERACTIVE" -eq 0 ] && [ ! -t 0 ] && { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; }; then
  if command -v kdialog >/dev/null 2>&1; then
    UI_MODE="kdialog"
  elif command -v zenity >/dev/null 2>&1; then
    UI_MODE="zenity"
  fi
fi

ui_info() {
  local msg="$1"
  case "$UI_MODE" in
    kdialog) kdialog --title "$APP_NAME" --msgbox "$msg" >/dev/null 2>&1 || true ;;
    zenity)  zenity --info --title="$APP_NAME" --text="$msg" --width=420 >/dev/null 2>&1 || true ;;
    *)       echo "[${APP_NAME}] $msg" ;;
  esac
}

ui_error() {
  local msg="$1"
  case "$UI_MODE" in
    kdialog) kdialog --title "$APP_NAME — Erro" --error "$msg" >/dev/null 2>&1 || true ;;
    zenity)  zenity --error --title="$APP_NAME" --text="$msg" --width=420 >/dev/null 2>&1 || true ;;
    *)       echo "[${APP_NAME}] ERRO: $msg" >&2 ;;
  esac
}

ui_confirm() {
  local msg="$1"
  if [ "$NON_INTERACTIVE" -eq 1 ]; then
    return 0
  fi
  case "$UI_MODE" in
    kdialog)
      kdialog --title "$APP_NAME" --yesno "$msg" >/dev/null 2>&1
      return $?
      ;;
    zenity)
      zenity --question --title="$APP_NAME" --text="$msg" --width=420 >/dev/null 2>&1
      return $?
      ;;
    *)
      printf "[%s] %s [S/n]: " "$APP_NAME" "$msg"
      read -r answer || answer="s"
      case "${answer:-s}" in
        n|N|nao|NAO|não|NÃO|no|NO) return 1 ;;
        *) return 0 ;;
      esac
      ;;
  esac
}

stop_installed_processes() {
  # Security (MED-30): never pass unescaped paths to `pkill -f` regex matching.
  # Inspect /proc/<pid>/cmdline directly for exact prefix matches owned by us.
  local my_uid
  my_uid="$(id -u)"
  local pid_dir pid cmd
  for pid_dir in /proc/[0-9]*; do
    [ -d "$pid_dir" ] || continue
    pid="${pid_dir#/proc/}"
    [ "$pid" = "$$" ] && continue
    [ "$(stat -c '%u' "$pid_dir" 2>/dev/null || echo -1)" = "$my_uid" ] || continue
    cmd="$(tr '\0' ' ' < "$pid_dir/cmdline" 2>/dev/null || true)"
    case "$cmd" in
      "${APPIMAGE_DEST}"*|"${INSTALL_DIR}/"*)
        kill -TERM "$pid" 2>/dev/null || true
        ;;
    esac
  done
}

do_uninstall() {
  echo "[${APP_NAME}] Removendo instalacao em ${INSTALL_DIR}..."
  stop_installed_processes
  rm -rf "$INSTALL_DIR"
  rm -f "${BIN_DIR}/balacopapo" "$DESKTOP_FILE" "$ICON_DEST"
  rm -f "${ICON_BASE}/512x512/apps/balacopapo.png" "${ICON_BASE}/128x128/apps/balacopapo.png"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
  command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "$ICON_BASE" >/dev/null 2>&1 || true
  ui_info "${APP_NAME} foi desinstalado com sucesso.\nSuas configuracoes em ~/.config/Balacopapo foram preservadas."
  exit 0
}

if [ "$ACTION" = "uninstall" ]; then
  do_uninstall
fi

EXISTING_VERSION=""
if [ -f "$VERSION_FILE" ]; then
  EXISTING_VERSION="$(cat "$VERSION_FILE" 2>/dev/null || true)"
elif [ -f "$APPIMAGE_DEST" ]; then
  EXISTING_VERSION="instalada"
fi

if [ -n "$EXISTING_VERSION" ]; then
  PROMPT_MSG="O ${APP_NAME} (${EXISTING_VERSION}) ja esta instalado em:\n${INSTALL_DIR}\n\nDeseja atualizar para a versao ${VERSION}?\nSuas configuracoes e sessoes serao preservadas."
else
  PROMPT_MSG="Instalar o ${APP_NAME} ${VERSION} em:\n${INSTALL_DIR}\n\nSera criado um atalho no menu iniciar e registrado o protocolo balacopapo://.\nApos instalar, voce podera apagar este arquivo."
fi

if ! ui_confirm "$PROMPT_MSG"; then
  echo "[${APP_NAME}] Instalacao cancelada."
  exit 0
fi

MARKER_LINE="$(awk '/^__BALACOPAPO_ARCHIVE_BELOW__$/ { print NR + 1; exit 0; }' "$SELF_PATH")"
if [ -z "$MARKER_LINE" ]; then
  ui_error "Arquivo instalador corrompido (marcador de payload nao encontrado)."
  exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/balacopapo-installer.XXXXXX")"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

TMP_APPIMAGE="${TMP_DIR}/Balacopapo.AppImage"
echo "[${APP_NAME}] Extraindo ${APP_NAME} ${VERSION}..."
tail -n "+${MARKER_LINE}" "$SELF_PATH" > "$TMP_APPIMAGE"

if [ -n "$PAYLOAD_SIZE" ] && [ "$PAYLOAD_SIZE" != "__BALACOPAPO_SIZE__" ]; then
  ACTUAL_SIZE="$(wc -c < "$TMP_APPIMAGE" | tr -d '[:space:]')"
  if [ "$ACTUAL_SIZE" != "$PAYLOAD_SIZE" ]; then
    ui_error "Download incompleto ou corrompido (esperado ${PAYLOAD_SIZE} bytes, obtido ${ACTUAL_SIZE})."
    exit 1
  fi
fi

if [ -n "$PAYLOAD_SHA256" ] && [ "$PAYLOAD_SHA256" != "__BALACOPAPO_SHA256__" ] && command -v sha256sum >/dev/null 2>&1; then
  ACTUAL_SHA="$(sha256sum "$TMP_APPIMAGE" | awk '{print $1}')"
  if [ "$ACTUAL_SHA" != "$PAYLOAD_SHA256" ]; then
    ui_error "Falha na verificacao SHA-256 do instalador. Baixe o arquivo novamente."
    exit 1
  fi
fi

chmod 0755 "$TMP_APPIMAGE"

# Gracefully close a running installed instance before replacing the binary
if [ -f "$APPIMAGE_DEST" ]; then
  stop_installed_processes
  sleep 0.5
fi

mkdir -p "$INSTALL_DIR" "$BIN_DIR" "$APPS_DIR" "${ICON_BASE}/256x256/apps"

# Extract application icon from the AppImage so GNOME/KDE/Cinnamon show the real icon
ICON_EXTRACTED=0
(
  cd "$TMP_DIR"
  if "$TMP_APPIMAGE" --appimage-extract "usr/share/icons/hicolor/*/apps/*.png" >/dev/null 2>&1 \
     || "$TMP_APPIMAGE" --appimage-extract "*.png" >/dev/null 2>&1; then
    FOUND_ICON="$(find "$TMP_DIR/squashfs-root" -type f -name '*.png' \( -path '*/256x256/*' -o -path '*/512x512/*' -o -name '*balacopapo*' -o -name '*icon*' \) 2>/dev/null | head -n 1 || true)"
    if [ -z "$FOUND_ICON" ]; then
      FOUND_ICON="$(find "$TMP_DIR/squashfs-root" -maxdepth 2 -type f -name '*.png' 2>/dev/null | head -n 1 || true)"
    fi
    if [ -n "$FOUND_ICON" ] && [ -f "$FOUND_ICON" ]; then
      cp -f "$FOUND_ICON" "$ICON_DEST"
      exit 0
    fi
  fi
  exit 1
) && ICON_EXTRACTED=1 || ICON_EXTRACTED=0

# Atomically install / update the AppImage payload
mv -f "$TMP_APPIMAGE" "${APPIMAGE_DEST}.new"
mv -f "${APPIMAGE_DEST}.new" "$APPIMAGE_DEST"
chmod 0755 "$APPIMAGE_DEST"
printf '%s\n' "$VERSION" > "$VERSION_FILE"

# Create smart launcher wrapper:
# - Keeps APPIMAGE pointing at the installed AppImage so built-in electron-updater
#   updates the installed copy in-place automatically.
# - Automatically falls back to APPIMAGE_EXTRACT_AND_RUN=1 on distros without libfuse2
#   (Ubuntu 24.04+, Linux Mint 22, minimal Fedora/CachyOS setups).
cat > "$LAUNCHER_DEST" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
APPIMAGE_PATH="${SCRIPT_DIR}/Balacopapo.AppImage"

has_fuse2() {
  if [ -e /dev/fuse ] && [ -r /dev/fuse ]; then
    if command -v ldconfig >/dev/null 2>&1; then
      ldconfig -p 2>/dev/null | grep -q 'libfuse\.so\.2' && return 0
    fi
    for p in /usr/lib/libfuse.so.2 /usr/lib64/libfuse.so.2 /lib/x86_64-linux-gnu/libfuse.so.2 /usr/lib/x86_64-linux-gnu/libfuse.so.2; do
      [ -e "$p" ] && return 0
    done
  fi
  return 1
}

if ! has_fuse2; then
  export APPIMAGE_EXTRACT_AND_RUN=1
fi

export APPIMAGE="$APPIMAGE_PATH"
exec "$APPIMAGE_PATH" "$@"
EOF
chmod 0755 "$LAUNCHER_DEST"

ln -sf "$LAUNCHER_DEST" "${BIN_DIR}/balacopapo"

# Write standalone uninstaller safely using printf '%q' (MED-30: no shell injection)
Q_APPIMAGE_DEST=$(printf '%q' "${APPIMAGE_DEST}")
Q_INSTALL_DIR=$(printf '%q' "${INSTALL_DIR}")
Q_BIN_LINK=$(printf '%q' "${BIN_DIR}/balacopapo")
Q_DESKTOP_FILE=$(printf '%q' "${DESKTOP_FILE}")
Q_ICON_DEST=$(printf '%q' "${ICON_DEST}")
Q_APPS_DIR=$(printf '%q' "${APPS_DIR}")
Q_ICON_BASE=$(printf '%q' "${ICON_BASE}")
Q_APP_NAME=$(printf '%q' "${APP_NAME}")

cat > "$UNINSTALL_DEST" <<EOF
#!/usr/bin/env bash
set -euo pipefail
APPIMAGE_DEST=${Q_APPIMAGE_DEST}
INSTALL_DIR=${Q_INSTALL_DIR}
BIN_LINK=${Q_BIN_LINK}
DESKTOP_FILE=${Q_DESKTOP_FILE}
ICON_DEST=${Q_ICON_DEST}
APPS_DIR=${Q_APPS_DIR}
ICON_BASE=${Q_ICON_BASE}
APP_NAME=${Q_APP_NAME}
pkill -TERM -x "Balacopapo" >/dev/null 2>&1 || true
rm -rf "\${INSTALL_DIR}"
rm -f "\${BIN_LINK}" "\${DESKTOP_FILE}" "\${ICON_DEST}"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "\${APPS_DIR}" >/dev/null 2>&1 || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "\${ICON_BASE}" >/dev/null 2>&1 || true
printf '%s desinstalado. Configuracoes em ~/.config/Balacopapo preservadas.\n' "\${APP_NAME}"
EOF
chmod 0755 "$UNINSTALL_DEST"

ICON_FIELD="balacopapo"
if [ "$ICON_EXTRACTED" -eq 1 ] && [ -f "$ICON_DEST" ]; then
  ICON_FIELD="$ICON_DEST"
fi

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=${APP_NAME}
GenericName=Voice, Video & Chat
Comment=Comunicacao por voz, video e texto
Exec="${LAUNCHER_DEST}" %U
Icon=${ICON_FIELD}
Terminal=false
Categories=Network;InstantMessaging;AudioVideo;Chat;
MimeType=x-scheme-handler/balacopapo;x-scheme-handler/backspace;
StartupNotify=true
StartupWMClass=Balacopapo
Keywords=chat;voice;voip;call;balacopapo;
EOF
chmod 0644 "$DESKTOP_FILE"

# Refresh desktop database, icon cache and URL scheme handlers (best effort)
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "$ICON_BASE" >/dev/null 2>&1 || true
if [ "$SYSTEM_WIDE" -eq 0 ] && command -v xdg-mime >/dev/null 2>&1; then
  xdg-mime default balacopapo.desktop x-scheme-handler/balacopapo >/dev/null 2>&1 || true
  xdg-mime default balacopapo.desktop x-scheme-handler/backspace >/dev/null 2>&1 || true
fi

if [ -n "$EXISTING_VERSION" ]; then
  DONE_MSG="${APP_NAME} atualizado para a versao ${VERSION} com sucesso!\n\nO atalho no menu iniciar foi atualizado e voce ja pode apagar este arquivo instalador."
else
  DONE_MSG="${APP_NAME} ${VERSION} instalado com sucesso!\n\nEle ja aparece no menu iniciar do sistema e voce ja pode apagar este arquivo instalador."
fi

if [ "$NON_INTERACTIVE" -eq 0 ] && [ "$UI_MODE" != "cli" ]; then
  if ui_confirm "${DONE_MSG}\n\nDeseja abrir o ${APP_NAME} agora?"; then
    nohup "$LAUNCHER_DEST" >/dev/null 2>&1 &
  fi
else
  echo "[${APP_NAME}] ${DONE_MSG}"
fi

exit 0
__BALACOPAPO_ARCHIVE_BELOW__
