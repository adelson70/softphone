//! Compila o shim C e linka o PJSIP estático gerado por scripts/build-pjsip.sh.
//! Prefixo: $PJSIP_PREFIX ou ../native/out/<TARGET>.

use std::{env, path::PathBuf, process::Command};

fn main() {
    let target = env::var("TARGET").unwrap();
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let prefix = env::var("PJSIP_PREFIX")
        .map(PathBuf::from)
        .unwrap_or_else(|_| manifest.join("../native/out").join(&target));
    println!("cargo:rerun-if-env-changed=PJSIP_PREFIX");
    println!("cargo:rerun-if-env-changed=ECHO_LOG_LEVEL");
    println!("cargo:rerun-if-changed=native/sp_shim.c");
    println!("cargo:rerun-if-changed=native/sp_shim.h");

    let pc_dir = prefix.join("lib/pkgconfig");
    if !pc_dir.join("libpjproject.pc").exists() {
        panic!(
            "PJSIP não encontrado em {}. Rode: scripts/build-pjsip.sh {target}",
            prefix.display()
        );
    }

    // O .pc guarda caminhos absolutos da hora do build (o projeto pode ter mudado de pasta):
    // o prefixo atual vem primeiro e caminhos do .pc que não existem são ignorados.
    let pkg = |args: &[&str]| -> String {
        let out = Command::new("pkg-config")
            .args(args)
            .arg("libpjproject")
            .env("PKG_CONFIG_PATH", &pc_dir)
            .env("PKG_CONFIG_LIBDIR", &pc_dir)
            .env("PKG_CONFIG_ALLOW_CROSS", "1")
            .output()
            .expect("pkg-config não encontrado");
        assert!(out.status.success(), "pkg-config falhou: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap()
    };

    // Shim C
    let mut cc = cc::Build::new();
    cc.file("native/sp_shim.c").include("native").include(prefix.join("include")).opt_level(2).warnings(false);
    for flag in pkg(&["--cflags"]).split_whitespace() {
        if let Some(inc) = flag.strip_prefix("-I") {
            if std::path::Path::new(inc).is_dir() {
                cc.include(inc);
            }
        } else if let Some(def) = flag.strip_prefix("-D") {
            let mut kv = def.splitn(2, '=');
            cc.define(kv.next().unwrap(), kv.next());
        }
    }
    cc.compile("sp_shim");

    // Bibliotecas: as que existem como .a no prefixo vão estáticas (embutidas no binário/staticlib).
    let libdir = prefix.join("lib");
    println!("cargo:rustc-link-search=native={}", libdir.display());
    let libs = pkg(&["--libs", "--static"]);
    let mut frameworks = Vec::new();
    let mut tokens = libs.split_whitespace();
    while let Some(tok) = tokens.next() {
        if let Some(dir) = tok.strip_prefix("-L") {
            if std::path::Path::new(dir).is_dir() {
                println!("cargo:rustc-link-search=native={dir}");
            }
        } else if let Some(name) = tok.strip_prefix("-l") {
            // O runtime C++ é escolhido abaixo por plataforma (estático no Android).
            if name == "stdc++" && !target.contains("linux-gnu") {
                continue;
            }
            if libdir.join(format!("lib{name}.a")).exists() {
                println!("cargo:rustc-link-lib=static={name}");
            } else {
                println!("cargo:rustc-link-lib={name}");
            }
        } else if tok == "-framework" {
            if let Some(fw) = tokens.next() {
                frameworks.push(fw.to_string());
            }
        }
    }
    for fw in frameworks {
        println!("cargo:rustc-link-lib=framework={fw}");
    }
    if target.contains("android") {
        // libc++_static/libc++abi são copiados para o prefixo por build-pjsip.sh.
        println!("cargo:rustc-link-lib=OpenSLES");
        println!("cargo:rustc-link-lib=log");
        println!("cargo:rustc-link-lib=static=c++_static");
        println!("cargo:rustc-link-lib=static=c++abi");
    }
    if target.contains("linux-gnu") {
        println!("cargo:rustc-link-lib=stdc++");
    }
    if target.contains("apple") {
        println!("cargo:rustc-link-lib=c++");
    }
    if target.contains("android") {
        // Android 15+ em aparelhos de página de 16 KB: segmentos LOAD da .so alinhados a 16 KB.
        println!("cargo:rustc-link-arg=-Wl,-z,max-page-size=16384");
    }

    tauri_build::build()
}
