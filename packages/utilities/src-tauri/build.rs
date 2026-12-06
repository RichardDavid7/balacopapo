fn main() {
    println!("cargo:rerun-if-env-changed=BALACOPAPO_BUILD_SHA");
    tauri_build::build()
}
