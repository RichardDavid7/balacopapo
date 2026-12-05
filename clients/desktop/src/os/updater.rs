//! Auto-Updater silencioso e nativo (Windows & Linux — Fedora / CachyOS):
//! - Ao abrir o app, limpa qualquer `.old` anterior e aplica imediatamente se já houver
//!   uma atualização baixada em segundo plano na sessão anterior (zero interação).
//! - Com o app aberto, verifica e baixa a nova versão silenciosamente em background.
//!   Quando pronta, exibe apenas um botãozinho discreto (`↑ vX.Y.Z`) para reiniciar e aplicar.

use futures_util::SinkExt;
use iced::Subscription;
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use crate::core::config::{AppConfig, DEFAULT_RELEASES_API, DEFAULT_RELEASES_PAGE};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UpdateCheckState {
    #[allow(dead_code)]
    Idle,
    Checking,
    UpToDate,
    #[allow(dead_code)]
    Downloading {
        version: String,
    },
    /// Atualização já baixada e validada no disco — botãozinho discreto para reiniciar e aplicar.
    ReadyToRestart {
        version: String,
        staged_path: PathBuf,
    },
    /// Fallback quando a release ainda não tem binário direto para este SO.
    AvailableManual {
        version: String,
        release_url: String,
    },
    Failed(String),
}

const MAX_UPDATE_BYTES: usize = 150 * 1024 * 1024;

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    digest: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    prerelease: bool,
    html_url: Option<String>,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

fn is_update_candidate(release: &GithubRelease) -> Option<String> {
    let current = env!("CARGO_PKG_VERSION");
    if is_newer_version(current, &release.tag_name) {
        return Some(release.tag_name.clone());
    }
    if release.tag_name == "desktop-edge" {
        if let Some(build_sha) = option_env!("BALACOPAPO_BUILD_SHA") {
            let trimmed = build_sha.trim();
            if !trimmed.is_empty() && !release.name.contains(trimmed) {
                return Some(release.name.clone());
            }
        }
    }
    None
}

pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let cleaned = raw.trim().trim_start_matches('v');
    let core = cleaned.split('-').next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver(current), parse_semver(candidate)) {
        (Some(cur), Some(cand)) => cand > cur,
        _ => false,
    }
}

fn staged_update_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let mut name = exe.file_name()?.to_os_string();
    name.push(".update");
    Some(exe.with_file_name(name))
}

fn old_backup_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let mut name = exe.file_name()?.to_os_string();
    name.push(".old");
    Some(exe.with_file_name(name))
}

fn staged_digest_path(staged: &Path) -> PathBuf {
    let mut os = staged.as_os_str().to_os_string();
    os.push(".sha256");
    PathBuf::from(os)
}

fn is_trusted_github_asset_url(raw: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let h = host.to_ascii_lowercase();
    if h == "github.com" {
        return parsed
            .path()
            .to_ascii_lowercase()
            .starts_with("/richarddavid7/balacopapo/releases/download/");
    }
    h == "objects.githubusercontent.com" || h == "release-assets.githubusercontent.com"
}

/// Pure-Rust FIPS 180-4 SHA-256 digest (lowercase hex) for cryptographic integrity verification
/// without introducing extra external crate dependencies.
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64) * 8;
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0x00);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    format!(
        "{:08x}{:08x}{:08x}{:08x}{:08x}{:08x}{:08x}{:08x}",
        h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]
    )
}

async fn resolve_expected_sha256(
    client: &reqwest::Client,
    asset: &GithubAsset,
    all_assets: &[GithubAsset],
) -> Option<String> {
    if let Some(d) = asset.digest.as_deref() {
        let hex = d.trim().strip_prefix("sha256:").unwrap_or(d.trim()).to_ascii_lowercase();
        if hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Some(hex);
        }
    }

    let sidecar_name = format!("{}.sha256", asset.name);
    let checksum_asset = all_assets.iter().find(|a| {
        a.name.eq_ignore_ascii_case(&sidecar_name)
            || a.name.eq_ignore_ascii_case("SHA256SUMS")
            || a.name.eq_ignore_ascii_case("SHA256SUMS.txt")
    })?;
    if !is_trusted_github_asset_url(&checksum_asset.browser_download_url) {
        return None;
    }
    let resp = client.get(&checksum_asset.browser_download_url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let text = resp.text().await.ok()?;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.len() == 64 && trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Some(trimmed.to_ascii_lowercase());
        }
        let mut parts = trimmed.split_whitespace();
        let first = parts.next().unwrap_or_default();
        let rest = parts.next().unwrap_or_default().trim_start_matches('*');
        if first.len() == 64
            && first.bytes().all(|b| b.is_ascii_hexdigit())
            && (rest.is_empty() || rest == asset.name || rest.ends_with(&asset.name))
        {
            return Some(first.to_ascii_lowercase());
        }
    }
    None
}

/// Remove silenciosamente o binário `.old` deixado por uma atualização anterior.
pub fn cleanup_old_binary() {
    if let Some(old) = old_backup_path() {
        let _ = fs::remove_file(old);
    }
}

/// Se uma atualização já foi baixada silenciosamente na sessão anterior, aplica antes de abrir a janela.
pub fn apply_staged_on_startup() {
    cleanup_old_binary();
    let Some(staged) = staged_update_path() else {
        return;
    };
    if !staged.exists() {
        return;
    }
    if install_and_restart(&staged).is_err() {
        let _ = fs::remove_file(staged);
    }
}

/// Verifica se os bytes baixados possuem cabeçalho executável válido (PE `MZ` no Windows, `\x7fELF` no Linux).
pub fn has_valid_executable_magic(bytes: &[u8]) -> bool {
    #[cfg(target_os = "windows")]
    {
        bytes.len() > 64 && bytes.starts_with(b"MZ")
    }
    #[cfg(target_os = "linux")]
    {
        bytes.len() > 64 && bytes.starts_with(b"\x7fELF")
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        bytes.len() > 64
    }
}

fn select_platform_asset(assets: &[GithubAsset]) -> Option<&GithubAsset> {
    #[cfg(target_os = "windows")]
    let suffix = "-windows-x64.exe";
    #[cfg(target_os = "linux")]
    let suffix = "-linux-x64";
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    let suffix = "-macos";

    assets.iter().find(|a| {
        let lower = a.name.to_ascii_lowercase();
        a.name.ends_with(suffix)
            && !lower.contains("setup")
            && !lower.ends_with(".tar.gz")
            && !lower.ends_with(".zip")
    })
}

/// Verifica e já baixa silenciosamente a nova versão em segundo plano (sem interromper o usuário).
pub async fn check_and_stage_update() -> UpdateCheckState {
    let client = match reqwest::Client::builder()
        .user_agent(format!("Balacopapo-Desktop/{}", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(60))
        .build()
    {
        Ok(c) => c,
        Err(e) => return UpdateCheckState::Failed(format!("HTTP indisponível: {e}")),
    };

    let resp = match client.get(DEFAULT_RELEASES_API).send().await {
        Ok(r) => r,
        Err(e) => return UpdateCheckState::Failed(format!("Sem acesso ao GitHub: {e}")),
    };

    if !resp.status().is_success() {
        return UpdateCheckState::Failed(format!("GitHub HTTP {}", resp.status().as_u16()));
    }

    let releases = match resp.json::<Vec<GithubRelease>>().await {
        Ok(r) => r,
        Err(e) => return UpdateCheckState::Failed(format!("Resposta inválida: {e}")),
    };

    let include_alpha = AppConfig::load().include_alpha_updates;

    // Encontra a release mais recente que tenha artefato do Balacopapo Desktop (respeitando canal estável vs alpha).
    let candidate = releases.into_iter().find_map(|rel| {
        let is_pre = rel.prerelease
            || rel.tag_name == "desktop-edge"
            || rel.tag_name.contains("-alpha")
            || rel.tag_name.contains("-beta")
            || rel.tag_name.contains("-rc");
        if is_pre && !include_alpha {
            return None;
        }
        let has_desktop_asset = select_platform_asset(&rel.assets).is_some()
            || rel.tag_name == "desktop-edge"
            || rel.tag_name.starts_with('v');
        if !has_desktop_asset {
            return None;
        }
        is_update_candidate(&rel).map(|label| (rel, label))
    });

    let Some((release, version_label)) = candidate else {
        return UpdateCheckState::UpToDate;
    };

    let release_url = release
        .html_url
        .unwrap_or_else(|| DEFAULT_RELEASES_PAGE.to_string());

    let Some(asset) = select_platform_asset(&release.assets) else {
        return UpdateCheckState::AvailableManual {
            version: version_label,
            release_url,
        };
    };

    let Some(staged_path) = staged_update_path() else {
        return UpdateCheckState::AvailableManual {
            version: version_label,
            release_url,
        };
    };

    if !is_trusted_github_asset_url(&asset.browser_download_url) {
        return UpdateCheckState::AvailableManual {
            version: version_label,
            release_url,
        };
    }

    let Some(expected_sha256) = resolve_expected_sha256(&client, asset, &release.assets).await else {
        // Sem hash SHA-256 verificável (GitHub digest ou SHA256SUMS), nunca executa auto-install silencioso.
        return UpdateCheckState::AvailableManual {
            version: version_label,
            release_url,
        };
    };

    // Baixa silenciosamente em streaming limitado (máx. 150 MB)
    let mut bin_resp = match client.get(&asset.browser_download_url).send().await {
        Ok(r) if r.status().is_success() => r,
        _ => {
            return UpdateCheckState::AvailableManual {
                version: version_label,
                release_url,
            };
        }
    };
    if let Some(len) = bin_resp.content_length() {
        if len > MAX_UPDATE_BYTES as u64 {
            return UpdateCheckState::AvailableManual {
                version: version_label,
                release_url,
            };
        }
    }

    let mut bytes = Vec::new();
    loop {
        match bin_resp.chunk().await {
            Ok(Some(chunk)) => {
                if bytes.len().saturating_add(chunk.len()) > MAX_UPDATE_BYTES {
                    return UpdateCheckState::AvailableManual {
                        version: version_label,
                        release_url,
                    };
                }
                bytes.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(_) => {
                return UpdateCheckState::AvailableManual {
                    version: version_label,
                    release_url,
                };
            }
        }
    }

    if !has_valid_executable_magic(&bytes) || sha256_hex(&bytes) != expected_sha256 {
        return UpdateCheckState::AvailableManual {
            version: version_label,
            release_url,
        };
    }

    if fs::write(&staged_path, &bytes).is_err() {
        return UpdateCheckState::AvailableManual {
            version: version_label,
            release_url,
        };
    }
    let _ = fs::write(staged_digest_path(&staged_path), &expected_sha256);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&staged_path, fs::Permissions::from_mode(0o755));
    }

    UpdateCheckState::ReadyToRestart {
        version: version_label,
        staged_path,
    }
}

/// Substitui atomicamente o executável em uso pelo binário baixado e reinicia o app.
pub fn install_and_restart(staged_path: &Path) -> Result<(), String> {
    let digest_file = staged_digest_path(staged_path);
    let expected_sha = fs::read_to_string(&digest_file)
        .map_err(|_| "Assinatura SHA-256 da atualização ausente.".to_string())?
        .trim()
        .to_ascii_lowercase();
    if expected_sha.len() != 64 || !expected_sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        let _ = fs::remove_file(&digest_file);
        return Err("Digest SHA-256 inválido.".to_string());
    }
    let staged_bytes = fs::read(staged_path)
        .map_err(|e| format!("Falha ao ler binário preparado: {e}"))?;
    if !has_valid_executable_magic(&staged_bytes) || sha256_hex(&staged_bytes) != expected_sha {
        let _ = fs::remove_file(&digest_file);
        return Err("Integridade SHA-256 do binário preparado falhou.".to_string());
    }

    let current_exe =
        std::env::current_exe().map_err(|e| format!("Não foi possível localizar executável: {e}"))?;
    let backup = old_backup_path().ok_or_else(|| "Caminho de backup inválido.".to_string())?;

    let _ = fs::remove_file(&backup);
    fs::rename(&current_exe, &backup)
        .map_err(|e| format!("Falha ao preparar troca do binário: {e}"))?;

    if let Err(err) = fs::rename(staged_path, &current_exe) {
        // Reverte se a segunda troca falhar
        let _ = fs::rename(&backup, &current_exe);
        return Err(format!("Falha ao aplicar atualização: {err}"));
    }
    let _ = fs::remove_file(&digest_file);

    Command::new(&current_exe)
        .spawn()
        .map_err(|e| format!("Falha ao reiniciar versão atualizada: {e}"))?;

    std::process::exit(0);
}

/// Verifica e baixa atualizações silenciosamente a cada 30 min enquanto o app estiver aberto
/// (0% CPU dormindo no timer assíncrono do Tokio).
pub fn periodic_check_subscription() -> Subscription<UpdateCheckState> {
    Subscription::run_with_id(
        "balacopapo-silent-updater",
        iced::stream::channel(4, |mut output| async move {
            loop {
                tokio::time::sleep(Duration::from_secs(30 * 60)).await;
                let state = check_and_stage_update().await;
                if matches!(
                    state,
                    UpdateCheckState::ReadyToRestart { .. }
                        | UpdateCheckState::AvailableManual { .. }
                ) {
                    let _ = output.send(state).await;
                }
            }
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_correctly() {
        assert!(is_newer_version("0.2.0", "v0.3.0"));
        assert!(is_newer_version("0.2.0", "v0.2.1"));
        assert!(!is_newer_version("0.2.0", "v0.2.0"));
        assert!(!is_newer_version("0.2.0", "v0.1.9"));
        assert!(is_newer_version("0.2.0", "v1.0.0-alpha.1"));
    }

    #[test]
    fn rejects_corrupt_or_empty_binary_magic() {
        assert!(!has_valid_executable_magic(b"<html>not a binary</html>"));
        assert!(!has_valid_executable_magic(b""));
    }
}
