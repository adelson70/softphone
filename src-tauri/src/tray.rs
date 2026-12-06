//! Ícone na bandeja (desktop): fechar a janela só a esconde e o Echo continua recebendo chamadas.
//! "Sair" no menu encerra de vez (desregistra em `RunEvent::Exit`).
//! No Linux só liga se houver bandeja (StatusNotifierWatcher no D-Bus): o GNOME puro não tem, e
//! esconder a janela sem ícone para trazê-la de volta deixaria o app inacessível.
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, WindowEvent};

/// Bandeja criada: fechar a janela esconde em vez de sair.
static ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn setup(app: &AppHandle) {
    if !available() {
        return;
    }
    match build(app) {
        Ok(()) => ACTIVE.store(true, Ordering::Relaxed),
        Err(e) => eprintln!("[bandeja] {e}"),
    }
}

fn build(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir Echo", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::with_id("echo").tooltip("Echo").menu(&menu).on_menu_event(|app, ev| {
        match ev.id().as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            _ => {}
        }
    });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Fechar a janela principal: esconde, se a bandeja existe.
pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if ACTIVE.load(Ordering::Relaxed) {
            api.prevent_close();
            let _ = window.hide();
        }
    }
}

pub fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[cfg(target_os = "linux")]
fn available() -> bool {
    futures_lite::future::block_on(async {
        let conn = zbus::Connection::session().await?;
        let dbus = zbus::fdo::DBusProxy::new(&conn).await?;
        dbus.name_has_owner("org.kde.StatusNotifierWatcher".try_into()?).await
    })
    .unwrap_or_else(|e: zbus::fdo::Error| {
        eprintln!("[bandeja] D-Bus: {e}");
        false
    })
}

#[cfg(not(target_os = "linux"))]
fn available() -> bool {
    true
}
