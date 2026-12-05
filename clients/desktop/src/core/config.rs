use directories::ProjectDirs;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use url::Url;

pub const DEFAULT_RELEASES_API: &str =
    "https://api.github.com/repos/RichardDavid7/balacopapo/releases?per_page=10";
pub const DEFAULT_RELEASES_PAGE: &str =
    "https://github.com/RichardDavid7/balacopapo/releases";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub instance_url: Option<String>,
    /// Token JWT salvo localmente para reconexão automática.
    #[serde(default)]
    pub auth_token: Option<String>,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_clock_format")]
    pub clock_format: String,
    #[serde(default = "default_true")]
    pub low_interrupt_mode: bool,
    #[serde(default = "default_true")]
    pub desktop_notifications: bool,
    #[serde(default)]
    pub include_alpha_updates: bool,
    #[serde(default = "default_camera_flicker")]
    pub camera_flicker_frequency: String,
    #[serde(default)]
    pub camera_low_light_compensation: bool,
}

fn default_language() -> String {
    "pt".to_string()
}

fn default_theme() -> String {
    "aether_drift".to_string()
}

fn default_clock_format() -> String {
    "auto".to_string()
}

fn default_true() -> bool {
    true
}

fn default_camera_flicker() -> String {
    "60hz".to_string()
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            instance_url: None,
            auth_token: None,
            language: default_language(),
            theme: default_theme(),
            clock_format: default_clock_format(),
            low_interrupt_mode: true,
            desktop_notifications: true,
            include_alpha_updates: env!("CARGO_PKG_VERSION").contains('-'),
            camera_flicker_frequency: default_camera_flicker(),
            camera_low_light_compensation: false,
        }
    }
}

impl AppConfig {
    pub fn config_path() -> PathBuf {
        if let Some(dirs) = ProjectDirs::from("io.github.richarddavid7", "Balacopapo", "Balacopapo")
        {
            dirs.config_dir().join("config.json")
        } else {
            PathBuf::from("balacopapo-config.json")
        }
    }

    pub fn load() -> Self {
        let path = Self::config_path();
        let mut cfg = fs::read_to_string(path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Self>(&raw).ok())
            .unwrap_or_default();
        if let Some(stored) = cfg.auth_token.take() {
            cfg.auth_token = unprotect_token_at_rest(&stored);
        }
        cfg
    }

    pub fn save(&self) -> Result<(), String> {
        let path = Self::config_path();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Falha ao criar pasta de configuração: {e}"))?;
        }
        let mut disk_copy = self.clone();
        if let Some(plain) = disk_copy.auth_token.as_deref() {
            disk_copy.auth_token = Some(protect_token_at_rest(plain)?);
        }
        let body = serde_json::to_string_pretty(&disk_copy)
            .map_err(|e| format!("Falha ao serializar configuração: {e}"))?;
        fs::write(&path, body).map_err(|e| format!("Falha ao salvar configuração: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
mod win_dpapi {
    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            data_descr: *const u16,
            optional_entropy: *const DataBlob,
            reserved: *mut core::ffi::c_void,
            prompt_struct: *mut core::ffi::c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;

        fn CryptUnprotectData(
            data_in: *const DataBlob,
            data_descr: *mut *mut u16,
            optional_entropy: *const DataBlob,
            reserved: *mut core::ffi::c_void,
            prompt_struct: *mut core::ffi::c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(hmem: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
    }

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    pub fn seal(plain: &[u8]) -> Result<Vec<u8>, String> {
        let input = DataBlob {
            cb_data: plain.len() as u32,
            pb_data: plain.as_ptr() as *mut u8,
        };
        let mut output = DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        };
        let ok = unsafe {
            CryptProtectData(
                &input,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 || output.pb_data.is_null() {
            return Err("Falha ao proteger token com Windows DPAPI.".to_string());
        }
        let bytes = unsafe {
            let slice = std::slice::from_raw_parts(output.pb_data, output.cb_data as usize);
            let vec = slice.to_vec();
            let _ = LocalFree(output.pb_data as *mut core::ffi::c_void);
            vec
        };
        Ok(bytes)
    }

    pub fn open(cipher: &[u8]) -> Option<Vec<u8>> {
        if cipher.is_empty() {
            return None;
        }
        let input = DataBlob {
            cb_data: cipher.len() as u32,
            pb_data: cipher.as_ptr() as *mut u8,
        };
        let mut output = DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        };
        let ok = unsafe {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 || output.pb_data.is_null() {
            return None;
        }
        let bytes = unsafe {
            let slice = std::slice::from_raw_parts(output.pb_data, output.cb_data as usize);
            let vec = slice.to_vec();
            let _ = LocalFree(output.pb_data as *mut core::ffi::c_void);
            vec
        };
        Some(bytes)
    }
}

#[cfg(target_os = "windows")]
fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

#[cfg(target_os = "windows")]
fn hex_decode(hex: &str) -> Option<Vec<u8>> {
    if hex.len() % 2 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(hex.len() / 2);
    let bytes = hex.as_bytes();
    for i in (0..bytes.len()).step_by(2) {
        let s = std::str::from_utf8(&bytes[i..i + 2]).ok()?;
        out.push(u8::from_str_radix(s, 16).ok()?);
    }
    Some(out)
}

fn protect_token_at_rest(plain: &str) -> Result<String, String> {
    if plain.starts_with("dpapi:") {
        return Ok(plain.to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let sealed = win_dpapi::seal(plain.as_bytes())?;
        Ok(format!("dpapi:{}", hex_encode(&sealed)))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(plain.to_string())
    }
}

fn unprotect_token_at_rest(stored: &str) -> Option<String> {
    if let Some(hex_blob) = stored.strip_prefix("dpapi:") {
        #[cfg(target_os = "windows")]
        {
            let cipher = hex_decode(hex_blob)?;
            let plain = win_dpapi::open(&cipher)?;
            return String::from_utf8(plain).ok();
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = hex_blob;
            return None;
        }
    }
    if stored.trim().is_empty() {
        None
    } else {
        Some(stored.to_string())
    }
}

/// Normaliza e valida a URL de uma instância Balacopapo (aceita http/https).
pub fn normalize_instance_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Informe o endereço da sua instância Balacopapo.".to_string());
    }

    let with_scheme = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };

    let parsed = Url::parse(&with_scheme).map_err(|e| format!("URL inválida: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(format!("Protocolo não suportado: {other}")),
    }

    if parsed.host_str().is_none() {
        return Err("URL precisa conter um domínio ou IP válido.".to_string());
    }

    let mut normalized = parsed.to_string();
    if normalized.ends_with('/') && parsed.path() == "/" {
        normalized.pop();
    }
    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_valid_urls() {
        assert_eq!(
            normalize_instance_url("chat.balacopapo.com").unwrap(),
            "https://chat.balacopapo.com"
        );
        assert_eq!(
            normalize_instance_url("https://chat.balacopapo.com/").unwrap(),
            "https://chat.balacopapo.com"
        );
        assert_eq!(
            normalize_instance_url("http://192.168.1.50:3000/").unwrap(),
            "http://192.168.1.50:3000"
        );
    }

    #[test]
    fn rejects_empty_or_non_http() {
        assert!(normalize_instance_url("").is_err());
        assert!(normalize_instance_url("ftp://chat.balacopapo.com").is_err());
    }
}
