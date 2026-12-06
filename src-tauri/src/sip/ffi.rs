//! Declarações do shim C (native/sp_shim.h). Mantenha em sincronia.
#![allow(dead_code)]

use std::os::raw::{c_char, c_int, c_void};

pub const SP_EV_REG: c_int = 1;
pub const SP_EV_INCOMING: c_int = 2;
pub const SP_EV_CALL_STATE: c_int = 3;
pub const SP_EV_MEDIA: c_int = 4;
pub const SP_EV_XFER: c_int = 5;
pub const SP_EV_DTMF: c_int = 6;
pub const SP_EV_PEER: c_int = 7;

// pjsip_inv_state
pub const INV_NULL: c_int = 0;
pub const INV_CALLING: c_int = 1;
pub const INV_INCOMING: c_int = 2;
pub const INV_EARLY: c_int = 3;
pub const INV_CONNECTING: c_int = 4;
pub const INV_CONFIRMED: c_int = 5;
pub const INV_DISCONNECTED: c_int = 6;

// pjsua_call_media_status
pub const MEDIA_NONE: c_int = 0;
pub const MEDIA_ACTIVE: c_int = 1;
pub const MEDIA_LOCAL_HOLD: c_int = 2;
pub const MEDIA_REMOTE_HOLD: c_int = 3;
pub const MEDIA_ERROR: c_int = 4;

#[repr(C)]
pub struct SpEvent {
    pub kind: c_int,
    pub call_id: c_int,
    pub code: c_int,
    pub extra: c_int,
    pub text: *const c_char,
    pub aux: *const c_char,
}

pub type SpEventCb = extern "C" fn(user_data: *mut c_void, ev: *const SpEvent);

#[repr(C)]
pub struct SpAccountCfg {
    pub username: *const c_char,
    pub password: *const c_char,
    pub auth_user: *const c_char,
    pub domain: *const c_char,
    pub port: c_int,
    pub transport: c_int,
    pub srtp: c_int,
    pub stun: *const c_char,
    pub reg_timeout: c_int,
    pub tls_fp: *const c_char,
}

extern "C" {
    pub fn sp_init(cb: SpEventCb, user_data: *mut c_void, log_level: c_int, user_agent: *const c_char) -> c_int;
    pub fn sp_destroy();
    pub fn sp_is_running() -> c_int;

    pub fn sp_account_add(cfg: *const SpAccountCfg, acc_id: *mut c_int) -> c_int;
    pub fn sp_account_del(acc_id: c_int) -> c_int;
    pub fn sp_account_set_registration(acc_id: c_int, renew: c_int) -> c_int;

    pub fn sp_call_make(acc_id: c_int, uri: *const c_char, call_id: *mut c_int) -> c_int;
    pub fn sp_call_answer(call_id: c_int, code: c_int) -> c_int;
    pub fn sp_call_hangup(call_id: c_int, code: c_int) -> c_int;
    pub fn sp_call_dtmf(call_id: c_int, digits: *const c_char) -> c_int;
    pub fn sp_call_xfer(call_id: c_int, uri: *const c_char) -> c_int;
    pub fn sp_call_xfer_replaces(call_id: c_int, dest_call_id: c_int) -> c_int;
    pub fn sp_call_hold(call_id: c_int) -> c_int;
    pub fn sp_call_unhold(call_id: c_int) -> c_int;

    pub fn sp_set_mic_muted(muted: c_int);

    pub fn sp_aud_dev_count() -> c_int;
    pub fn sp_aud_dev_info(index: c_int, name: *mut c_char, name_len: c_int, input_count: *mut c_int, output_count: *mut c_int) -> c_int;
    pub fn sp_set_snd_dev(capture: c_int, playback: c_int) -> c_int;
    pub fn sp_get_snd_dev(capture: *mut c_int, playback: *mut c_int) -> c_int;

    pub fn sp_handle_ip_change() -> c_int;
    pub fn sp_set_null_snd() -> c_int;
    pub fn sp_strerror(status: c_int, buf: *mut c_char, len: c_int);
}
