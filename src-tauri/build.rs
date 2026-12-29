fn main() {
    let mut attrs = tauri_build::Attributes::new();
    if cfg!(feature = "public-build") {
        println!("cargo:rerun-if-changed=permissions/lens.toml");
        println!("cargo:rerun-if-changed=capabilities");
        attrs = attrs
            .app_manifest(
                tauri_build::AppManifest::new().permissions_path_pattern("./permissions/lens.toml"),
            )
            .capabilities_path_pattern("./capabilities/*.json");
    }
    tauri_build::try_build(attrs).expect("could not prepare Lens application");
}
