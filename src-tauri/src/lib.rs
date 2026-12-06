mod call_alert;
pub mod qr_login;
pub mod sip;
#[cfg(desktop)]
mod tray;

use sip::engine::{Event, EVT_DTMF, EVT_SNAPSHOT};
use tauri::{Emitter, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Abrir o Echo de novo (com a janela escondida na bandeja) traz a janela existente:
    // uma segunda instância disputaria a porta SIP e o registro.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| tray::show(app)))
        .on_window_event(tray::on_window_event);
    let builder = builder.plugin(tauri_plugin_store::Builder::new().build());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        .setup(|app| {
            #[cfg(desktop)]
            tray::setup(app.handle());
            let handle = app.handle().clone();
            sip::engine::start(Box::new(move |ev| {
                let _ = match ev {
                    Event::Snapshot(s) => {
                        call_alert::on_snapshot(&handle, &s);
                        handle.emit(EVT_SNAPSHOT, s)
                    }
                    Event::Dtmf(d) => handle.emit(EVT_DTMF, d),
                };
            }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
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
            qr_login::qr_login,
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
