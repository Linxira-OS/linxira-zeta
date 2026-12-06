//! Build script: stamp the binary with the git commit it was built from so
//! that two builds carrying the same crate version (e.g. several `0.23.1`
//! builds during a release) can be told apart at runtime.
//!
//! Emits `TERMIDE_VERSION` as `"<pkg> (<short-hash>[-dirty])"`, or just
//! `"<pkg>"` when git is unavailable (release tarballs, offline builds).
//!
//! It lives in the binary crate, the leaf of the workspace graph, because it
//! reruns on every change of git's index: in a library crate each rerun
//! rebuilt every crate depending on it, the whole workspace on each commit.
//! The binary hands the string to `termide_core::set_version` at startup.
//!
//! Zeta deviation: embed the shared Zeta PE icon in the vendored TermIDE
//! binaries (`zetaide` / `termide-editor`). Upstream TermIDE ships no Windows
//! icon resource; see termide/VENDOR.md. Release windows-gnu builds fail if
//! the icon cannot be compiled, so an iconless IDE is never published.
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");

    // Re-stamp when the checked-out commit changes. Paths are relative to the
    // repository root, this crate's manifest dir. `index` moves on
    // commit/stage, `HEAD` on branch switch. In a linked worktree `.git` is a
    // file, so neither exists and the stamp follows source changes only.
    for path in [".git/HEAD", ".git/index"] {
        if Path::new(path).exists() {
            println!("cargo:rerun-if-changed={path}");
        }
    }

    let pkg = env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "0.0.0".to_owned());

    let short_hash = Command::new("git")
        .args(["rev-parse", "--short=8", "HEAD"])
        .output()
        .ok()
        .filter(|out| out.status.success())
        .and_then(|out| String::from_utf8(out.stdout).ok())
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());

    let dirty = Command::new("git")
        .args(["status", "--porcelain"])
        .output()
        .ok()
        .map(|out| !out.stdout.is_empty())
        .unwrap_or(false);

    let version = match short_hash {
        Some(hash) if dirty => format!("{pkg} ({hash}-dirty)"),
        Some(hash) => format!("{pkg} ({hash})"),
        None => pkg.clone(),
    };

    println!("cargo:rustc-env=TERMIDE_VERSION={version}");

    println!("cargo:rerun-if-changed=assets/termide.rc");
    println!("cargo:rerun-if-changed=../assets/legacy/zetawork/icon.ico");
    println!("cargo:rerun-if-changed=npm/ide/package.json");

    // The vendored TermIDE workspace keeps its upstream crate version so
    // future snapshots stay mergeable. The product-facing `--version` still
    // follows the Zeta release line, with the upstream version kept in
    // parentheses for traceability.
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let upstream = env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "0.0.0".to_owned());
    let zeta = zeta_version(&manifest_dir).unwrap_or_else(|| upstream.clone());
    println!("cargo:rustc-env=ZETA_DISPLAY_VERSION={zeta} (termide {upstream})");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }

    // Upstream 0.51 embeds version and product metadata into the executable so
    // that Explorer shows them in the file properties and SignPath can enforce
    // metadata restrictions on signed binaries. The target's OS, not the
    // host's: a build script is compiled for the host, so `cfg(windows)` here
    // would miss a cross-build and fire for a Windows host building for
    // another target.
    let parts: Vec<u64> = pkg.split('.').map(|s| s.parse().unwrap_or(0)).collect();
    let (major, minor, patch) = (
        *parts.first().unwrap_or(&0),
        *parts.get(1).unwrap_or(&0),
        *parts.get(2).unwrap_or(&0),
    );
    let mut res = winresource::WindowsResource::new();
    res.set("ProductName", "zetaide");
    res.set("FileDescription", "zetaide — Linxira Zeta IDE");
    res.set("OriginalFilename", "zetaide.exe");
    res.set("LegalCopyright", "MIT License; Linxira-OS/Zeta");
    res.set_version_info(
        winresource::VersionInfo::PRODUCTVERSION,
        major << 48 | minor << 32 | patch << 16,
    );
    res.set_version_info(
        winresource::VersionInfo::FILEVERSION,
        major << 48 | minor << 32 | patch << 16,
    );
    // Metadata only: a missing resource compiler (`rc.exe`, or
    // `llvm-rc`/`windres` when cross-building) leaves the binary without it
    // rather than failing the build.
    if let Err(error) = res.compile() {
        println!("cargo:warning=no Windows version resource embedded: {error}");
    }

    if env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("gnu") {
        return;
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let object = out_dir.join("termide-resource.o");
    let script = match resource_script(&manifest_dir, &out_dir) {
        Ok(script) => script,
        Err(error) => {
            if env::var("PROFILE").as_deref() == Ok("release")
                && env::var("ZETA_ALLOW_MISSING_WINDOWS_ICON").is_err()
            {
                panic!("could not prepare the Windows icon resource: {error}");
            }
            println!("cargo:warning=could not prepare the Windows icon resource: {error}");
            return;
        }
    };

    match compile(&script, &object, &manifest_dir) {
        Ok(()) => println!("cargo:rustc-link-arg={}", object.display()),
        Err(error) => {
            if env::var("PROFILE").as_deref() == Ok("release")
                && env::var("ZETA_ALLOW_MISSING_WINDOWS_ICON").is_err()
            {
                panic!("could not compile the Windows icon resource: {error}");
            }
            println!("cargo:warning=could not compile the Windows icon resource: {error}");
        }
    }
}

/// Zetaide product version (`termide/npm/ide/package.json`). The vendored
/// workspace itself stays on the upstream TermIDE version, and the zetaide
/// line is independent of the Zetacode runtime version.
fn zeta_version(manifest_dir: &Path) -> Option<String> {
    let text =
        fs::read_to_string(manifest_dir.join("npm").join("ide").join("package.json")).ok()?;
    let key = "\"version\"";
    let after_key = &text[text.find(key)? + key.len()..];
    let after_colon = &after_key[after_key.find(':')? + 1..];
    let start = after_colon.find('"')? + 1;
    let end = after_colon[start..].find('"')? + start;
    Some(after_colon[start..end].to_owned())
}

/// Materialize the committed template with an absolute icon path. Older
/// `windres` resolves `ICON` paths against the working directory, while newer
/// ones resolve them against the `.rc` directory; an absolute path works for
/// both, including CI checkouts nested differently from the source tree.
fn resource_script(manifest_dir: &Path, out_dir: &Path) -> Result<PathBuf, String> {
    let template = fs::read_to_string(manifest_dir.join("assets").join("termide.rc"))
        .map_err(|error| format!("assets/termide.rc: {error}"))?;
    let icon = manifest_dir
        .join("..")
        .join("assets")
        .join("legacy")
        .join("zetawork")
        .join("icon.ico");
    if !icon.exists() {
        return Err(format!("{}: missing", icon.display()));
    }
    let escaped = icon
        .display()
        .to_string()
        .replace('\\', "\\\\")
        .replace('"', "\\\"");
    let script = out_dir.join("termide-resource.rc");
    fs::write(&script, template.replace("@ZETA_ICON@", &escaped))
        .map_err(|error| format!("{}: {error}", script.display()))?;
    Ok(script)
}

fn candidates() -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(windres) = env::var("WINDRES") {
        out.push(windres);
    }
    if let Ok(linker) = env::var("CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER")
        .or_else(|_| env::var("CARGO_TARGET_AARCH64_PC_WINDOWS_GNU_LINKER"))
    {
        let path = Path::new(&linker);
        if let Some(dir) = path.parent() {
            if !dir.as_os_str().is_empty() {
                let sibling = dir.join("windres");
                if sibling.exists() {
                    out.push(sibling.display().to_string());
                }
            }
        }
        if let Some(name) = path.file_name().and_then(|name| name.to_str()) {
            if let Some(prefix) = name.strip_suffix("gcc") {
                out.push(format!("{prefix}windres"));
            }
        }
    }
    match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => out.push("aarch64-w64-mingw32-windres".to_owned()),
        _ => out.push("x86_64-w64-mingw32-windres".to_owned()),
    }
    out.push("windres".to_owned());
    out.dedup();
    out
}

fn compile(script: &Path, object: &Path, cwd: &Path) -> Result<(), String> {
    let mut errors = Vec::new();
    for windres in candidates() {
        let status = Command::new(&windres)
            .arg("--input")
            .arg(script)
            .arg("--output")
            .arg(object)
            .arg("--output-format=coff")
            .arg(format!("--include-dir={}", cwd.join("assets").display()))
            .current_dir(cwd)
            .status();
        match status {
            Ok(status) if status.success() => return Ok(()),
            Ok(status) => errors.push(format!("{windres} exited with {status}")),
            Err(error) => errors.push(format!("{windres}: {error}")),
        }
    }
    Err(errors.join("; "))
}
