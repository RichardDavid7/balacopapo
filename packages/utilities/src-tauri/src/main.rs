#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, WindowEvent,
};

const UPDATE_RESTART_EXIT_CODE: i32 = 42;
const POST_UPDATE_ARG: &str = "--post-update";

struct WorkerState(Arc<Mutex<Option<Child>>>);

impl WorkerState {
    fn kill(&self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn old_backup_path(exe: &Path) -> Option<PathBuf> {
    let mut name = exe.file_name()?.to_os_string();
    name.push(".old");
    Some(exe.with_file_name(name))
}

/// Remove silenciosamente o binário `.old` e pastas auxiliares deixadas por uma atualização anterior.
fn cleanup_old_binary() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    if let Some(old) = old_backup_path(&exe) {
        let _ = fs::remove_file(old);
    }
    if let Some(exe_dir) = exe.parent() {
        let _ = fs::remove_dir_all(exe_dir.join("app.old"));
        let _ = fs::remove_dir_all(exe_dir.join("runtime.old"));
    }
}

/// Verifica se os bytes possuem cabeçalho executável válido (PE `MZ` no Windows, `\x7fELF` no Linux).
fn has_valid_executable_magic(bytes: &[u8]) -> bool {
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

/// SHA-256 FIPS 180-4 em Rust puro (sem dependências extras em Cargo.toml).
fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len = (data.len() as u64) * 8;
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0x00);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.as_chunks::<64>().0 {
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

fn parse_json_string_at(bytes: &[u8], start: usize) -> Option<(String, usize)> {
    if bytes.get(start) != Some(&b'"') {
        return None;
    }
    let mut i = start + 1;
    let mut out = String::new();
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'"' {
            return Some((out, i + 1));
        }
        if b == b'\\' {
            i += 1;
            let esc = *bytes.get(i)?;
            match esc {
                b'"' => out.push('"'),
                b'\\' => out.push('\\'),
                b'/' => out.push('/'),
                b'b' => out.push('\u{0008}'),
                b'f' => out.push('\u{000C}'),
                b'n' => out.push('\n'),
                b'r' => out.push('\r'),
                b't' => out.push('\t'),
                b'u' => {
                    let hex_slice = bytes.get(i + 1..i + 5)?;
                    let hex_str = std::str::from_utf8(hex_slice).ok()?;
                    let code = u16::from_str_radix(hex_str, 16).ok()?;
                    i += 4;
                    if (0xD800..=0xDBFF).contains(&code) {
                        // Par substituto UTF-16 (\uD800..\uDBFF seguido de \uDC00..\uDFFF)
                        if bytes.get(i + 1) == Some(&b'\\') && bytes.get(i + 2) == Some(&b'u') {
                            let low_slice = bytes.get(i + 3..i + 7)?;
                            let low_str = std::str::from_utf8(low_slice).ok()?;
                            let low = u16::from_str_radix(low_str, 16).ok()?;
                            if (0xDC00..=0xDFFF).contains(&low) {
                                let cp = 0x10000
                                    + (((code as u32 - 0xD800) << 10) | (low as u32 - 0xDC00));
                                out.push(char::from_u32(cp)?);
                                i += 6;
                            } else {
                                return None;
                            }
                        } else {
                            return None;
                        }
                    } else {
                        out.push(char::from_u32(code as u32)?);
                    }
                }
                _ => return None,
            }
            i += 1;
            continue;
        }
        let rest = std::str::from_utf8(&bytes[i..]).ok()?;
        let ch = rest.chars().next()?;
        out.push(ch);
        i += ch.len_utf8();
    }
    None
}

fn skip_json_ws(bytes: &[u8], mut i: usize) -> usize {
    while i < bytes.len() && matches!(bytes[i], b' ' | b'\t' | b'\r' | b'\n') {
        i += 1;
    }
    i
}

/// Extrai um campo string de nível raiz de um objeto JSON sem depender de `serde_json`.
fn extract_json_string_field(json: &str, target_key: &str) -> Option<String> {
    let bytes = json.as_bytes();
    let mut i = skip_json_ws(bytes, 0);
    if bytes.get(i) != Some(&b'{') {
        return None;
    }
    i += 1;

    let mut depth: usize = 1;
    let mut expecting_key = true;

    while i < bytes.len() && depth > 0 {
        i = skip_json_ws(bytes, i);
        if i >= bytes.len() {
            break;
        }

        if depth == 1 && expecting_key {
            if bytes[i] == b'}' {
                return None;
            }
            let (key, next_i) = parse_json_string_at(bytes, i)?;
            i = skip_json_ws(bytes, next_i);
            if bytes.get(i) != Some(&b':') {
                return None;
            }
            i = skip_json_ws(bytes, i + 1);

            if key == target_key {
                if bytes.get(i) == Some(&b'"') {
                    let (val, _) = parse_json_string_at(bytes, i)?;
                    return Some(val);
                }
                return None;
            }
            expecting_key = false;
            continue;
        }

        match bytes[i] {
            b'"' => {
                let (_, next_i) = parse_json_string_at(bytes, i)?;
                i = next_i;
            }
            b'{' | b'[' => {
                depth += 1;
                i += 1;
            }
            b'}' | b']' => {
                depth -= 1;
                i += 1;
            }
            b',' => {
                if depth == 1 {
                    expecting_key = true;
                }
                i += 1;
            }
            _ => {
                i += 1;
            }
        }
    }

    None
}

fn is_safe_single_filename(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains('\0')
}

fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_all(&src_path, &dst_path)?;
        } else if file_type.is_file() {
            fs::copy(&src_path, &dst_path)?;
            #[cfg(unix)]
            {
                if let Ok(meta) = fs::metadata(&src_path) {
                    let _ = fs::set_permissions(&dst_path, meta.permissions());
                }
            }
        }
    }
    Ok(())
}

struct SwappedDir {
    dst: PathBuf,
    backup: PathBuf,
    had_dst: bool,
}

impl SwappedDir {
    fn swap(src: &Path, dst: &Path) -> std::io::Result<Self> {
        let backup = old_backup_path(dst).ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "caminho inválido")
        })?;
        let _ = fs::remove_dir_all(&backup);

        let had_dst = dst.exists();
        if had_dst {
            let mut last_err = None;
            for _ in 0..10 {
                match fs::rename(dst, &backup) {
                    Ok(()) => {
                        last_err = None;
                        break;
                    }
                    Err(e) => {
                        last_err = Some(e);
                        std::thread::sleep(Duration::from_millis(150));
                    }
                }
            }
            if let Some(err) = last_err {
                return Err(err);
            }
        }

        let move_result = fs::rename(src, dst).or_else(|_| copy_dir_all(src, dst));
        if let Err(err) = move_result {
            let _ = fs::remove_dir_all(dst);
            if had_dst {
                let _ = fs::rename(&backup, dst);
            }
            return Err(err);
        }

        Ok(Self {
            dst: dst.to_path_buf(),
            backup,
            had_dst,
        })
    }

    fn rollback(&self) {
        let _ = fs::remove_dir_all(&self.dst);
        if self.had_dst {
            let _ = fs::rename(&self.backup, &self.dst);
        }
    }

    fn commit(&self) {
        if self.had_dst {
            let _ = fs::remove_dir_all(&self.backup);
        }
    }
}

fn rollback_all(swapped: &[SwappedDir]) {
    for dir in swapped.iter().rev() {
        dir.rollback();
    }
}

fn dir_contains_symlink(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return true;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            return true;
        };
        if meta.file_type().is_symlink() {
            return true;
        }
        if meta.is_dir() && dir_contains_symlink(&path) {
            return true;
        }
    }
    false
}

fn verify_update_manifest(raw: &str, default_exe_name: Option<&str>) -> Option<(PathBuf, PathBuf)> {
    let raw_extracted = PathBuf::from(extract_json_string_field(raw, "extractedDir")?);
    let canonical_extracted = fs::canonicalize(&raw_extracted).ok()?;

    // Security (MED-20): enforce canonical containment of `extractedDir` inside
    // `<app_data_dir>/updates` (or `<exe_dir>/updates`) so a tampered manifest
    // cannot point at arbitrary filesystem directories.
    let mut allowed_roots: Vec<PathBuf> = Vec::new();
    if let Some(data_dir) = app_data_dir() {
        if let Ok(canon) = fs::canonicalize(data_dir.join("updates")) {
            allowed_roots.push(canon);
        }
    }
    if let Ok(cur_exe) = std::env::current_exe() {
        if let Some(exe_dir) = cur_exe.parent() {
            if let Ok(canon) = fs::canonicalize(exe_dir.join("updates")) {
                allowed_roots.push(canon);
            }
        }
    }
    if !allowed_roots.is_empty()
        && !allowed_roots
            .iter()
            .any(|root| canonical_extracted.starts_with(root) && canonical_extracted != *root)
    {
        return None;
    }

    let exe_name = match extract_json_string_field(raw, "exeName") {
        Some(name) if is_safe_single_filename(&name) => name,
        Some(_) => return None,
        None => default_exe_name
            .filter(|n| is_safe_single_filename(n))?
            .to_string(),
    };

    // `exeSha256` é obrigatório: jamais aplica atualização sem verificação criptográfica completa.
    let expected_sha = extract_json_string_field(raw, "exeSha256")?;
    let expected_lower = expected_sha.trim().to_ascii_lowercase();
    if expected_lower.len() != 64 || !expected_lower.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }

    let staged_exe = canonical_extracted.join(&exe_name);
    let exe_meta = fs::symlink_metadata(&staged_exe).ok()?;
    if exe_meta.file_type().is_symlink() || !exe_meta.is_file() {
        return None;
    }
    let canonical_exe = fs::canonicalize(&staged_exe).ok()?;
    if !canonical_exe.starts_with(&canonical_extracted) {
        return None;
    }
    let staged_bytes = fs::read(&canonical_exe).ok()?;
    if !has_valid_executable_magic(&staged_bytes) || sha256_hex(&staged_bytes) != expected_lower {
        return None;
    }

    // Reject symlinks inside staged `app/` and `runtime/` trees before swapping,
    // and verify `app/dist/index.js` exists as a regular file inside `app/`.
    let staged_app = canonical_extracted.join("app");
    if staged_app.exists() {
        let app_entry = staged_app.join("dist").join("index.js");
        if dir_contains_symlink(&staged_app) || !app_entry.is_file() {
            return None;
        }
    }
    let staged_runtime = canonical_extracted.join("runtime");
    if staged_runtime.exists() && dir_contains_symlink(&staged_runtime) {
        return None;
    }

    Some((canonical_extracted, canonical_exe))
}

fn app_data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.trim().is_empty() {
                return Some(PathBuf::from(appdata).join("Balacopapo Utilidades"));
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
            if !xdg.trim().is_empty() {
                return Some(PathBuf::from(xdg).join("balacopapo-utilidades"));
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            if !home.trim().is_empty() {
                return Some(
                    PathBuf::from(home)
                        .join(".config")
                        .join("balacopapo-utilidades"),
                );
            }
        }
    }
    None
}

fn log_update(msg: &str) {
    let Some(dir) = app_data_dir() else {
        return;
    };
    let _ = fs::create_dir_all(&dir);
    let log_path = dir.join("update.log");
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(file, "[{ts}] {msg}");
    }
}

/// Se existir `<exe_dir>/.apply-update.json`, valida e aplica a atualização pendente
/// (substituindo `app/`, `runtime/` e o próprio executável com rollback completo em caso de erro),
/// reiniciando o app em seguida.
fn apply_pending_update_if_any(from_runtime: bool) {
    let Ok(current_exe) = std::env::current_exe() else {
        return;
    };
    let Some(exe_dir) = current_exe.parent() else {
        return;
    };
    let marker = exe_dir.join(".apply-update.json");
    if !marker.exists() {
        return;
    }

    log_update(&format!(
        "Aplicando atualização pendente (from_runtime={from_runtime}) em {}",
        exe_dir.display()
    ));

    let Ok(raw) = fs::read_to_string(&marker) else {
        log_update("Falha ao ler .apply-update.json; removendo marcador.");
        let _ = fs::remove_file(&marker);
        return;
    };

    let default_exe_name = current_exe.file_name().and_then(|s| s.to_str());
    let Some((extracted_dir, staged_exe)) = verify_update_manifest(&raw, default_exe_name) else {
        log_update("Manifesto de atualização inválido ou SHA-256 divergente; abortando.");
        let _ = fs::remove_file(&marker);
        return;
    };

    // Remove o marcador antes da troca para evitar loop caso ocorra qualquer falha.
    let _ = fs::remove_file(&marker);

    // Mantém backups `app.old` / `runtime.old` até que a troca do executável também conclua.
    let mut swapped_dirs: Vec<SwappedDir> = Vec::new();

    let staged_app = extracted_dir.join("app");
    if staged_app.is_dir() {
        match SwappedDir::swap(&staged_app, &exe_dir.join("app")) {
            Ok(swapped) => swapped_dirs.push(swapped),
            Err(err) => {
                log_update(&format!("Falha ao trocar app/: {err}; executando rollback."));
                rollback_all(&swapped_dirs);
                return;
            }
        }
    }

    let staged_runtime = extracted_dir.join("runtime");
    if staged_runtime.is_dir() {
        match SwappedDir::swap(&staged_runtime, &exe_dir.join("runtime")) {
            Ok(swapped) => swapped_dirs.push(swapped),
            Err(err) => {
                log_update(&format!(
                    "Falha ao trocar runtime/: {err}; executando rollback."
                ));
                rollback_all(&swapped_dirs);
                return;
            }
        }
    }

    let Some(backup_exe) = old_backup_path(&current_exe) else {
        rollback_all(&swapped_dirs);
        return;
    };
    let _ = fs::remove_file(&backup_exe);
    if let Err(err) = fs::rename(&current_exe, &backup_exe) {
        log_update(&format!(
            "Falha ao renomear executável atual: {err}; executando rollback."
        ));
        rollback_all(&swapped_dirs);
        return;
    }

    if let Err(err) = fs::copy(&staged_exe, &current_exe) {
        log_update(&format!(
            "Falha ao copiar novo executável: {err}; executando rollback."
        ));
        let _ = fs::rename(&backup_exe, &current_exe);
        rollback_all(&swapped_dirs);
        return;
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&current_exe, fs::Permissions::from_mode(0o755));
    }

    // Todas as trocas concluíram: remove backups antigos (`app.old`, `runtime.old`).
    for dir in &swapped_dirs {
        dir.commit();
    }

    // Limpa a pasta `staged-extracted` e `ready.json` após cópia bem-sucedida.
    if let Some(parent) = extracted_dir.parent() {
        if parent.file_name().and_then(|s| s.to_str()) == Some("staged-extracted") {
            let _ = fs::remove_dir_all(parent);
        } else {
            let _ = fs::remove_dir_all(&extracted_dir);
        }
    } else {
        let _ = fs::remove_dir_all(&extracted_dir);
    }
    if let Some(data_dir) = app_data_dir() {
        let _ = fs::remove_file(data_dir.join("updates").join("ready.json"));
    }

    log_update("Atualização aplicada com sucesso; reiniciando aplicativo.");
    let mut relaunch = Command::new(&current_exe);
    if from_runtime {
        relaunch.arg(POST_UPDATE_ARG);
    }
    if relaunch.spawn().is_ok() {
        std::process::exit(0);
    }
}

fn pick_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(47821)
}

fn spawn_worker(port: u16) -> Option<Child> {
    let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();

    #[cfg(target_os = "windows")]
    let bundled_node = exe_dir.join("runtime").join("node.exe");
    #[cfg(not(target_os = "windows"))]
    let bundled_node = exe_dir.join("runtime").join("bin").join("node");

    let bundled_entry = exe_dir.join("app").join("dist").join("index.js");

    let (node_bin, entry, workdir): (PathBuf, PathBuf, PathBuf) =
        if bundled_node.exists() && bundled_entry.exists() {
            (bundled_node, bundled_entry, exe_dir.join("app"))
        } else {
            // Modo desenvolvimento local (`cargo run` dentro de packages/utilities/src-tauri)
            let dev_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or_else(|| exe_dir.clone());
            (
                PathBuf::from("node"),
                dev_root.join("dist").join("index.js"),
                dev_root,
            )
        };

    let mut cmd = Command::new(&node_bin);
    cmd.arg(&entry)
        .arg("--no-browser")
        .env("BALACOPAPO_UTIL_PORT", port.to_string())
        .env("BALACOPAPO_UTIL_TAURI", "1")
        .env("BALACOPAPO_UTIL_INSTALL_DIR", &exe_dir)
        .current_dir(&workdir);

    if let Some(sha) = option_env!("BALACOPAPO_BUILD_SHA") {
        let trimmed = sha.trim();
        if !trimmed.is_empty() {
            cmd.env("BALACOPAPO_BUILD_SHA", trimmed);
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.spawn().ok()
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn main() {
    if std::env::args().any(|a| a == POST_UPDATE_ARG) {
        // Aguarda brevemente o encerramento completo da instância anterior e liberação do `.old`.
        std::thread::sleep(Duration::from_millis(500));
    }

    cleanup_old_binary();
    apply_pending_update_if_any(false);

    let port = pick_port();
    let worker_cell = Arc::new(Mutex::new(spawn_worker(port)));
    let update_requested = Arc::new(AtomicBool::new(false));

    let watcher_cell = Arc::clone(&worker_cell);
    let watcher_update_flag = Arc::clone(&update_requested);

    let app = tauri::Builder::default()
        .manage(WorkerState(worker_cell))
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .setup(move |app| {
            // Monitora a saída do worker Node: código 42 solicita encerramento limpo do Tauri
            // (liberando WebView2 e trava single-instance) antes de aplicar a atualização.
            let watcher_handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_millis(250));
                let exit_code = {
                    let Ok(mut guard) = watcher_cell.lock() else {
                        return;
                    };
                    let Some(child) = guard.as_mut() else {
                        return;
                    };
                    match child.try_wait() {
                        Ok(Some(status)) => {
                            let code = status.code();
                            *guard = None;
                            Some(code)
                        }
                        Ok(None) => None,
                        Err(_) => {
                            *guard = None;
                            return;
                        }
                    }
                };
                if let Some(code) = exit_code {
                    if code == Some(UPDATE_RESTART_EXIT_CODE) {
                        watcher_update_flag.store(true, Ordering::SeqCst);
                        watcher_handle.exit(0);
                    }
                    return;
                }
            });

            // Bandeja do sistema (System Tray)
            let open_i = MenuItem::with_id(
                app,
                "open",
                "Abrir Balacopapo Utilidades",
                true,
                None::<&str>,
            )?;
            let quit_i = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_i, &quit_i])?;

            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Balacopapo Utilidades — Bot de Música")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
                    "quit" => {
                        app.state::<WorkerState>().kill();
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            tray.build(app)?;

            // Aguarda o servidor local na porta escolhida ficar pronto e navega a janela principal
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let addr = format!("127.0.0.1:{port}");
                let url_str = format!("http://127.0.0.1:{port}/");
                for _ in 0..80 {
                    if TcpStream::connect(&addr).is_ok() {
                        if let Some(win) = handle.get_webview_window("main") {
                            if let Ok(url) = url_str.parse() {
                                let _ = win.navigate(url);
                            }
                        }
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(200));
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                // Fecha para a bandeja para o bot continuar tocando música
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("erro ao iniciar Balacopapo Utilidades");

    let exit_code = app.run_return(|app, event| {
        if let tauri::RunEvent::Exit = event {
            app.state::<WorkerState>().kill();
        }
    });

    if update_requested.load(Ordering::SeqCst) {
        apply_pending_update_if_any(true);
        // Se a troca falhou e foi revertida por rollback, reabre o executável atual para não deixar o app morto.
        if let Ok(current_exe) = std::env::current_exe() {
            let _ = Command::new(current_exe).arg(POST_UPDATE_ARG).spawn();
        }
        return;
    }

    if exit_code != 0 {
        std::process::exit(exit_code);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_executable_magic() {
        #[cfg(target_os = "windows")]
        {
            let mut pe = vec![0u8; 128];
            pe[0] = b'M';
            pe[1] = b'Z';
            assert!(has_valid_executable_magic(&pe));
            assert!(!has_valid_executable_magic(b"MZ"));
        }
        #[cfg(target_os = "linux")]
        {
            let mut elf = vec![0u8; 128];
            elf[..4].copy_from_slice(b"\x7fELF");
            assert!(has_valid_executable_magic(&elf));
            assert!(!has_valid_executable_magic(b"\x7fELF"));
        }
        assert!(!has_valid_executable_magic(b""));
        assert!(!has_valid_executable_magic(
            b"<html>not a binary executable file padding padding padding padding padding</html>"
        ));
    }

    #[test]
    fn extracts_json_fields_for_apply_update_manifest() {
        let json = r#"{
            "nested": { "extractedDir": "/wrong/nested" },
            "count": 42,
            "extractedDir": "C:\\Users\\Richard\\AppData\\Roaming\\Balacopapo Utilidades\\updates\\staged-extracted\\balacopapo-utilidades-windows-x64",
            "exeName": "Balacopapo-Utilidades.exe",
            "exeSha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            "version": "utilities-v1.4.0",
            "escaped": "linha \"citada\" \u00e3"
        }"#;

        assert_eq!(
            extract_json_string_field(json, "extractedDir").as_deref(),
            Some(r"C:\Users\Richard\AppData\Roaming\Balacopapo Utilidades\updates\staged-extracted\balacopapo-utilidades-windows-x64")
        );
        assert_eq!(
            extract_json_string_field(json, "exeName").as_deref(),
            Some("Balacopapo-Utilidades.exe")
        );
        assert_eq!(
            extract_json_string_field(json, "version").as_deref(),
            Some("utilities-v1.4.0")
        );
        assert_eq!(
            extract_json_string_field(json, "escaped").as_deref(),
            Some("linha \"citada\" ã")
        );
        assert_eq!(extract_json_string_field(json, "count"), None);
        assert_eq!(extract_json_string_field(json, "missing"), None);
    }

    #[test]
    fn computes_sha256_nist_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn requires_valid_exe_sha256_in_update_manifest() {
        let tmp = std::env::temp_dir().join(format!(
            "bp-util-manifest-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let exe_name = "Balacopapo-Utilidades.exe";
        let exe_path = tmp.join(exe_name);
        let mut bytes = vec![0u8; 128];
        #[cfg(target_os = "windows")]
        {
            bytes[0] = b'M';
            bytes[1] = b'Z';
        }
        #[cfg(target_os = "linux")]
        {
            bytes[..4].copy_from_slice(b"\x7fELF");
        }
        fs::write(&exe_path, &bytes).unwrap();
        let valid_sha = sha256_hex(&bytes);
        let escaped_dir = tmp.to_string_lossy().replace('\\', "\\\\");

        // Sem exeSha256 -> rejeitado
        let missing_sha = format!(r#"{{"extractedDir":"{escaped_dir}","exeName":"{exe_name}"}}"#);
        assert!(verify_update_manifest(&missing_sha, Some(exe_name)).is_none());

        // SHA divergente -> rejeitado
        let wrong_sha = format!(
            r#"{{"extractedDir":"{escaped_dir}","exeName":"{exe_name}","exeSha256":"{}"}}"#,
            "0".repeat(64)
        );
        assert!(verify_update_manifest(&wrong_sha, Some(exe_name)).is_none());

        // SHA válido + cabeçalho válido -> aceito
        let ok_manifest = format!(
            r#"{{"extractedDir":"{escaped_dir}","exeName":"{exe_name}","exeSha256":"{valid_sha}"}}"#
        );
        let verified = verify_update_manifest(&ok_manifest, Some(exe_name));
        let expected_dir = fs::canonicalize(&tmp).unwrap();
        let expected_exe = fs::canonicalize(&exe_path).unwrap();
        assert_eq!(verified, Some((expected_dir, expected_exe)));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rolls_back_swapped_directories_on_subsequent_failure() {
        let tmp = std::env::temp_dir().join(format!(
            "bp-util-rollback-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp);
        let install_app = tmp.join("install").join("app");
        let staged_app = tmp.join("staged").join("app");
        fs::create_dir_all(&install_app).unwrap();
        fs::create_dir_all(&staged_app).unwrap();
        fs::write(install_app.join("ver.txt"), "old-v1").unwrap();
        fs::write(staged_app.join("ver.txt"), "new-v2").unwrap();

        let swapped = SwappedDir::swap(&staged_app, &install_app).unwrap();
        assert_eq!(fs::read_to_string(install_app.join("ver.txt")).unwrap(), "new-v2");
        assert!(tmp.join("install").join("app.old").exists());

        // Simula falha numa etapa posterior (runtime/ ou current_exe) -> rollback restaura old-v1
        rollback_all(&[swapped]);
        assert_eq!(fs::read_to_string(install_app.join("ver.txt")).unwrap(), "old-v1");
        assert!(!tmp.join("install").join("app.old").exists());

        let _ = fs::remove_dir_all(&tmp);
    }
}
