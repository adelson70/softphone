pub mod sip;

use sip::engine::{Event, EVT_DTMF, EVT_SNAPSHOT};
use tauri::{Emitter, Manager, RunEvent};

/// Traz a janela para frente ao receber chamada (desktop). No mobile é no-op.
#[tauri::command]
fn window_restore_and_focus(app: tauri::AppHandle) {
    #[cfg(desktop)]
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    #[cfg(mobile)]
    let _ = app;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            sip::engine::start(Box::new(move |ev| {
                let _ = match ev {
                    Event::Snapshot(s) => handle.emit(EVT_SNAPSHOT, s),
                    Event::Dtmf(d) => handle.emit(EVT_DTMF, d),
                };
            }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            window_restore_and_focus,
            sip::sip_register,
            sip::sip_unregister,
            sip::sip_set_active,
            sip::sip_shutdown,
            sip::sip_snapshot,
            sip::sip_call,
            sip::sip_answer,
            sip::sip_reject,
            sip::sip_hangup,
            sip::sip_dtmf,
            sip::sip_transfer_blind,
            sip::sip_transfer_attended,
            sip::sip_set_muted,
            sip::sip_set_hold,
            sip::sip_audio_devices,
            sip::sip_set_audio_devices,
            sip::sip_network_changed,
        ])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Echo")
        .run(|_app, event| {
            if let RunEvent::Exit = event {
                // Encerra chamadas e desregistra antes de sair.
                let _ = sip::engine::engine().exec_blocking(|e| e.destroy());
            }
        });
}
