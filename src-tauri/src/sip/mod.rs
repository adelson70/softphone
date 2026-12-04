pub mod engine;
mod ffi;
#[cfg(test)]
mod e2e_test;

use engine::{engine, AudioDevice, Credentials, Snapshot};

#[tauri::command]
pub async fn sip_register(credentials: Credentials) -> Result<(), String> {
    engine().exec(move |e| e.register(credentials)).await
}

#[tauri::command]
pub async fn sip_unregister(id: Option<String>) {
    engine().exec(move |e| e.unregister(id.as_deref())).await
}

#[tauri::command]
pub async fn sip_set_active(id: String) -> Result<(), String> {
    engine().exec(move |e| e.set_active(&id)).await
}

#[tauri::command]
pub async fn sip_shutdown() {
    engine().exec(|e| e.destroy()).await
}

#[tauri::command]
pub async fn sip_snapshot() -> Snapshot {
    engine().snapshot()
}

#[tauri::command]
pub async fn sip_call(target: String, account: Option<String>) -> Result<(), String> {
    engine().exec(move |e| e.make_call(&target, account.as_deref())).await
}

#[tauri::command]
pub async fn sip_answer() -> Result<(), String> {
    engine().exec(|e| e.answer()).await
}

#[tauri::command]
pub async fn sip_reject() -> Result<(), String> {
    engine().exec(|e| e.reject()).await
}

#[tauri::command]
pub async fn sip_hangup() -> Result<(), String> {
    engine().exec(|e| e.hangup()).await
}

#[tauri::command]
pub async fn sip_dtmf(digits: String) -> Result<(), String> {
    engine().exec(move |e| e.send_dtmf(&digits)).await
}

#[tauri::command]
pub async fn sip_transfer_blind(target: String) -> Result<(), String> {
    engine().exec(move |e| e.transfer_blind(&target)).await
}

#[tauri::command]
pub async fn sip_transfer_attended(target: String) -> Result<(), String> {
    engine().exec(move |e| e.transfer_attended(&target)).await
}

#[tauri::command]
pub async fn sip_set_muted(muted: bool) {
    engine().exec(move |e| e.set_muted(muted)).await
}

#[tauri::command]
pub async fn sip_set_hold(hold: bool) -> Result<(), String> {
    engine().exec(move |e| e.set_hold(hold)).await
}

#[tauri::command]
pub async fn sip_audio_devices() -> Result<Vec<AudioDevice>, String> {
    engine().exec(|e| e.audio_devices()).await
}

#[tauri::command]
pub async fn sip_set_audio_devices(capture: i32, playback: i32) -> Result<(), String> {
    engine().exec(move |e| e.set_audio_devices(capture, playback)).await
}

#[tauri::command]
pub async fn sip_network_changed() -> Result<(), String> {
    engine().exec(|e| e.network_changed()).await
}
