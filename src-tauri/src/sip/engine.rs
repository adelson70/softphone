//! Motor SIP: uma thread dedicada executa os comandos (ordem garantida, uma só thread
//! registrada no pjlib); callbacks do pjsua chegam pela thread de eventos do PJSIP.
//!
//! Regra anti-deadlock: nunca chamar `sp_*` segurando `state`. Chamadas ao pjsua podem
//! disparar callbacks de forma síncrona na mesma thread, e eles precisam do lock.

use super::ffi::*;
use serde::{Deserialize, Serialize};
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int, c_void};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

pub const EVT_SNAPSHOT: &str = "sip://snapshot";
pub const EVT_DTMF: &str = "sip://dtmf";

/// Saída de eventos para a UI (no app: `AppHandle::emit`).
pub enum Event {
    Snapshot(Box<Snapshot>),
    Dtmf(String),
}
pub type Emit = Box<dyn Fn(Event) + Send + Sync>;

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Default, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Connection {
    #[default]
    Idle,
    Connecting,
    Registered,
    Unregistered,
    Error,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Default, Debug)]
#[serde(rename_all = "lowercase")]
pub enum CallStatus {
    #[default]
    Idle,
    Dialing,
    Ringing,
    Incoming,
    Established,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    Outgoing,
    Incoming,
}

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Incoming {
    pub display_name: String,
    pub user: String,
    pub uri: String,
    /// conta (id) que recebeu a chamada
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
}

/// Estado de uma conta para a UI.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountInfo {
    pub id: String,
    pub username: String,
    pub domain: String,
    pub connection: Connection,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Identity {
    pub username: String,
    pub domain: String,
}

/// Estado completo enviado à UI a cada mudança (formato = SipClientSnapshot do front).
#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub connection: Connection,
    pub call_status: CallStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub call_direction: Option<Direction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub incoming: Option<Incoming>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub identity: Option<Identity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_uri: Option<String>,
    pub muted: bool,
    pub held: bool,
    /// todas as contas (registradas ao mesmo tempo; todas recebem chamadas)
    pub accounts: Vec<AccountInfo>,
    /// conta usada para ligar; `connection`/`identity` refletem esta conta
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_account: Option<String>,
    /// epoch ms em que a chamada foi atendida
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connected_at: Option<u64>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Credentials {
    /// identificador da conta; padrão "usuario@dominio". Registrar o mesmo id substitui a conta.
    pub id: Option<String>,
    pub username: String,
    pub password: String,
    pub server: String,
    pub port: Option<u16>,
    /// "udp" | "tcp" | "tls"
    pub transport: Option<String>,
    pub auth_user: Option<String>,
    /// 0 = off, 1 = opcional, 2 = obrigatório
    pub srtp: Option<u8>,
    pub stun: Option<String>,
    /// SHA-256 (hex) do certificado do servidor: com TLS, só ele é aceito (vem do QR do PBX32)
    pub tls_fp: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AudioDevice {
    pub id: i32,
    pub name: String,
    pub input_count: i32,
    pub output_count: i32,
}

struct Account {
    info: AccountInfo,
    acc: Option<c_int>,
}

#[derive(Default)]
struct State {
    snap: Snapshot,
    accounts: Vec<Account>,
    active: Option<String>,
    call: Option<c_int>,
    /// conta (pjsua) da chamada atual
    call_acc: Option<c_int>,
    consult: Option<c_int>,
    pending_out: bool,
    /// registro em andamento: o 1º evento REG pode chegar antes de sp_account_add retornar
    pending_reg: Option<String>,
}

impl State {
    fn by_acc(&mut self, acc: c_int) -> Option<&mut Account> {
        self.accounts.iter_mut().find(|a| a.acc == Some(acc))
    }
    fn by_id(&self, id: &str) -> Option<&Account> {
        self.accounts.iter().find(|a| a.info.id == id)
    }
    /// Conta para ligar: a pedida ou a ativa.
    fn pick(&self, id: Option<&str>) -> Result<(c_int, String), String> {
        let id = id.or(self.active.as_deref()).ok_or("Nenhuma conta configurada")?;
        let a = self.by_id(id).ok_or("Conta não encontrada")?;
        Ok((a.acc.ok_or("Conta não registrada")?, a.info.domain.clone()))
    }
    fn domain_of(&self, acc: Option<c_int>) -> String {
        self.accounts.iter().find(|a| a.acc == acc && acc.is_some()).map(|a| a.info.domain.clone()).unwrap_or_default()
    }
    /// Recalcula os campos derivados do snapshot.
    fn derive(&mut self) {
        if self.active.as_deref().map_or(true, |id| self.by_id(id).is_none()) {
            self.active = self.accounts.first().map(|a| a.info.id.clone());
        }
        self.snap.accounts = self.accounts.iter().map(|a| a.info.clone()).collect();
        self.snap.active_account = self.active.clone();
        let act = self.active.as_deref().and_then(|id| self.by_id(id));
        let connection = act.map_or(Connection::Idle, |a| a.info.connection);
        let identity = act.map(|a| Identity { username: a.info.username.clone(), domain: a.info.domain.clone() });
        self.snap.connection = connection;
        self.snap.identity = identity;
    }
}

type Job = Box<dyn FnOnce() + Send>;

pub struct Engine {
    state: Mutex<State>,
    emit: Emit,
    jobs: mpsc::Sender<Job>,
}

static ENGINE: OnceLock<Engine> = OnceLock::new();

pub fn engine() -> &'static Engine {
    ENGINE.get().expect("engine não iniciado")
}

pub fn start(emit: Emit) {
    let (tx, rx) = mpsc::channel::<Job>();
    std::thread::Builder::new()
        .name("sip".into())
        .spawn(move || {
            for job in rx {
                job();
            }
        })
        .expect("falha ao criar thread SIP");
    let _ = ENGINE.set(Engine { state: Mutex::new(State::default()), emit, jobs: tx });
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn pj_err(status: c_int) -> String {
    let mut buf = [0 as c_char; 160];
    unsafe { sp_strerror(status, buf.as_mut_ptr(), buf.len() as c_int) };
    unsafe { CStr::from_ptr(buf.as_ptr()) }.to_string_lossy().into_owned()
}

fn check(status: c_int, ctx: &str) -> Result<(), String> {
    if status == 0 {
        Ok(())
    } else {
        Err(format!("{ctx}: {}", pj_err(status)))
    }
}

fn cstring(s: &str) -> Result<CString, String> {
    CString::new(s).map_err(|_| "texto contém caractere nulo".to_string())
}

fn cstr(p: *const c_char) -> String {
    if p.is_null() {
        String::new()
    } else {
        unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned()
    }
}

/// `"Fulano" <sip:1001@pbx>;tag=x` -> ("Fulano", "1001", "sip:1001@pbx")
pub fn parse_remote(remote: &str) -> Incoming {
    let (display, uri) = match (remote.find('<'), remote.find('>')) {
        (Some(a), Some(b)) if b > a => (remote[..a].trim().trim_matches('"').trim(), &remote[a + 1..b]),
        _ => ("", remote.split(';').next().unwrap_or(remote).trim()),
    };
    let rest = uri.strip_prefix("sips:").or_else(|| uri.strip_prefix("sip:")).unwrap_or(uri);
    let user = rest.split(['@', ';']).next().unwrap_or("").to_string();
    Incoming { display_name: display.to_string(), user, uri: uri.to_string(), account: None }
}

extern "C" fn on_event(_ud: *mut c_void, ev: *const SpEvent) {
    let Some(ev) = (unsafe { ev.as_ref() }) else { return };
    if let Some(e) = ENGINE.get() {
        e.handle_event(ev.kind, ev.call_id, ev.code, ev.extra, cstr(ev.text), cstr(ev.aux));
    }
}

impl Engine {
    /// Executa `f` na thread SIP e aguarda o resultado.
    pub async fn exec<R: Send + 'static>(&'static self, f: impl FnOnce(&'static Engine) -> R + Send + 'static) -> R {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.jobs
            .send(Box::new(move || {
                let _ = tx.send(f(engine()));
            }))
            .expect("thread SIP encerrada");
        rx.await.expect("thread SIP encerrada")
    }

    /// Versão bloqueante (usada no encerramento do app).
    pub fn exec_blocking<R: Send + 'static>(&'static self, f: impl FnOnce(&'static Engine) -> R + Send + 'static) -> Option<R> {
        let (tx, rx) = mpsc::channel();
        self.jobs
            .send(Box::new(move || {
                let _ = tx.send(f(engine()));
            }))
            .ok()?;
        rx.recv().ok()
    }

    fn update<R>(&self, f: impl FnOnce(&mut State) -> R) -> R {
        let (r, snap) = {
            let mut st = self.state.lock().unwrap();
            let r = f(&mut st);
            st.derive();
            (r, st.snap.clone())
        };
        (self.emit)(Event::Snapshot(Box::new(snap)));
        r
    }

    fn read<R>(&self, f: impl FnOnce(&State) -> R) -> R {
        f(&self.state.lock().unwrap())
    }

    pub fn snapshot(&self) -> Snapshot {
        self.read(|s| s.snap.clone())
    }

    // ----------------------------------------------------------------- eventos

    fn handle_event(&self, kind: c_int, id: c_int, code: c_int, extra: c_int, text: String, aux: String) {
        match kind {
            SP_EV_REG => self.update(|st| {
                if st.by_acc(id).is_none() {
                    if let Some(key) = st.pending_reg.take() {
                        if let Some(a) = st.accounts.iter_mut().find(|a| a.info.id == key) {
                            a.acc = Some(id);
                        }
                    }
                }
                let Some(a) = st.by_acc(id) else { return };
                if (200..300).contains(&code) {
                    a.info.connection = if extra > 0 { Connection::Registered } else { Connection::Unregistered };
                    a.info.last_error = None;
                } else {
                    a.info.connection = Connection::Error;
                    a.info.last_error = Some(if code > 0 {
                        format!("Registro falhou: {code} {text}")
                    } else {
                        format!("Registro falhou: {text}")
                    });
                }
            }),

            SP_EV_INCOMING => {
                let busy = self.update(|st| {
                    if st.call.is_some() || st.pending_out {
                        return true;
                    }
                    st.call = Some(id);
                    // `code` traz o id pjsua da conta que recebeu
                    st.call_acc = Some(code);
                    let mut inc = parse_remote(&text);
                    inc.account = st.by_acc(code).map(|a| a.info.id.clone());
                    st.snap.call_status = CallStatus::Incoming;
                    st.snap.call_direction = Some(Direction::Incoming);
                    st.snap.remote_uri = Some(inc.user.clone());
                    st.snap.incoming = Some(inc);
                    st.snap.last_error = None;
                    st.snap.held = false;
                    st.snap.connected_at = None;
                    false
                });
                unsafe { sp_call_answer(id, if busy { 486 } else { 180 }) };
            }

            SP_EV_CALL_STATE => self.on_call_state(id, code, extra, &aux),

            SP_EV_MEDIA => {
                let mine = self.read(|st| st.call == Some(id));
                if mine {
                    self.update(|st| st.snap.held = code == MEDIA_LOCAL_HOLD);
                }
            }

            SP_EV_XFER => {
                if extra == 0 {
                    return;
                }
                if (200..300).contains(&code) {
                    unsafe { sp_call_hangup(id, 0) };
                } else {
                    self.update(|st| st.snap.last_error = Some(format!("Transferência falhou: {code} {text}")));
                }
            }

            // O PBX disse quem está do outro lado agora (ex.: depois de uma transferência).
            SP_EV_PEER => self.update(|st| {
                if st.call != Some(id) {
                    return;
                }
                let mut p = parse_remote(&text);
                if p.user.is_empty() || st.snap.remote_uri.as_deref() == Some(p.user.as_str()) {
                    return;
                }
                st.snap.remote_uri = Some(p.user.clone());
                if let Some(inc) = st.snap.incoming.as_mut() {
                    p.account = inc.account.take();
                    *inc = p;
                }
            }),

            SP_EV_DTMF => {
                let digit = char::from_u32(code as u32).unwrap_or('?').to_string();
                (self.emit)(Event::Dtmf(digit));
            }

            _ => {}
        }
    }

    fn on_call_state(&self, id: c_int, inv: c_int, last_status: c_int, reason: &str) {
        enum After {
            None,
            Replace(c_int, c_int),
            Unhold(c_int),
            Hangup(c_int),
        }

        let after = self.update(|st| {
            // Chamada de consulta (transferência assistida)
            if st.consult == Some(id) {
                return match inv {
                    INV_CONFIRMED => st.call.map_or(After::None, |main| After::Replace(main, id)),
                    INV_DISCONNECTED => {
                        st.consult = None;
                        match st.call {
                            Some(main) if st.snap.held => After::Unhold(main),
                            _ => After::None,
                        }
                    }
                    _ => After::None,
                };
            }
            if st.call.is_none() && st.pending_out {
                st.call = Some(id);
                st.pending_out = false;
            }
            if st.call != Some(id) {
                return After::None;
            }
            let outgoing = st.snap.call_direction == Some(Direction::Outgoing);
            match inv {
                INV_CALLING => st.snap.call_status = CallStatus::Dialing,
                INV_EARLY | INV_CONNECTING if outgoing => st.snap.call_status = CallStatus::Ringing,
                INV_CONFIRMED => {
                    st.snap.call_status = CallStatus::Established;
                    st.snap.connected_at = Some(now_ms());
                }
                INV_DISCONNECTED => {
                    let was_up = st.snap.call_status == CallStatus::Established;
                    if outgoing && !was_up && last_status >= 300 && last_status != 487 {
                        st.snap.last_error = Some(format!("{last_status} {reason}").trim().to_string());
                    }
                    st.call = None;
                    st.call_acc = None;
                    // Mantém call_direction no snapshot "idle": o histórico usa para classificar.
                    st.snap.call_status = CallStatus::Idle;
                    st.snap.incoming = None;
                    st.snap.remote_uri = None;
                    st.snap.held = false;
                    st.snap.connected_at = None;
                    st.snap.muted = false;
                    unsafe { sp_set_mic_muted(0) };
                    if let Some(c) = st.consult.take() {
                        return After::Hangup(c);
                    }
                }
                _ => {}
            }
            After::None
        });

        unsafe {
            match after {
                After::Replace(main, consult) => {
                    sp_call_xfer_replaces(main, consult);
                }
                After::Unhold(main) => {
                    sp_call_unhold(main);
                }
                After::Hangup(c) => {
                    sp_call_hangup(c, 0);
                }
                After::None => {}
            }
        }
    }

    // ----------------------------------------------------------------- comandos (thread SIP)

    pub fn init(&self) -> Result<(), String> {
        if unsafe { sp_is_running() } != 0 {
            return Ok(());
        }
        let ua = cstring(concat!("Echo/", env!("CARGO_PKG_VERSION")))?;
        // ECHO_LOG_LEVEL (0-6) na compilação sobrescreve; 5+ registra as mensagens SIP.
        let level = option_env!("ECHO_LOG_LEVEL")
            .and_then(|v| v.parse().ok())
            .unwrap_or(if cfg!(debug_assertions) { 4 } else { 1 });
        check(unsafe { sp_init(on_event, std::ptr::null_mut(), level, ua.as_ptr()) }, "Falha ao iniciar PJSIP")
    }

    pub fn destroy(&self) {
        unsafe { sp_destroy() };
        self.update(|st| {
            *st = State::default();
        });
    }

    pub fn register(&self, c: Credentials) -> Result<(), String> {
        self.init()?;
        let transport = match c.transport.as_deref().unwrap_or("udp") {
            "udp" => 0,
            "tcp" => 1,
            "tls" => 2,
            other => return Err(format!("Transporte não suportado no núcleo nativo: {other}")),
        };
        let (domain, port) = split_host_port(c.server.trim(), c.port);
        if c.username.trim().is_empty() || domain.is_empty() {
            return Err("Usuário e servidor são obrigatórios".into());
        }

        let key = c.id.clone().filter(|k| !k.trim().is_empty()).unwrap_or_else(|| format!("{}@{domain}", c.username.trim()));

        // Mesmo id: substitui a conta anterior.
        // Já sai como "conectando": a UI não pode tomar o erro da tentativa anterior pelo desta.
        let old = self.update(|st| {
            let a = st.accounts.iter_mut().find(|a| a.info.id == key)?;
            a.info.connection = Connection::Connecting;
            a.info.last_error = None;
            a.acc.take()
        });
        if let Some(old) = old {
            unsafe { sp_account_del(old) };
        }

        let user = cstring(c.username.trim())?;
        let pass = cstring(&c.password)?;
        let auth = c.auth_user.as_deref().map(cstring).transpose()?;
        let dom = cstring(&domain)?;
        let stun = c.stun.as_deref().filter(|s| !s.is_empty()).map(cstring).transpose()?;
        let fp = c.tls_fp.as_deref().map(|f| f.trim().to_ascii_lowercase()).filter(|f| !f.is_empty());
        if fp.as_deref().is_some_and(|f| f.len() != 64 || !f.bytes().all(|b| b.is_ascii_hexdigit())) {
            return Err("Impressão digital do certificado inválida".into());
        }
        let fp = fp.as_deref().map(cstring).transpose()?;
        let cfg = SpAccountCfg {
            username: user.as_ptr(),
            password: pass.as_ptr(),
            auth_user: auth.as_ref().map_or(std::ptr::null(), |a| a.as_ptr()),
            domain: dom.as_ptr(),
            port: port.map_or(0, c_int::from),
            transport,
            srtp: c.srtp.map_or(if transport == 2 { 1 } else { 0 }, c_int::from),
            stun: stun.as_ref().map_or(std::ptr::null(), |s| s.as_ptr()),
            reg_timeout: 300,
            tls_fp: fp.as_ref().map_or(std::ptr::null(), |f| f.as_ptr()),
        };

        let info = AccountInfo {
            id: key.clone(),
            username: c.username.trim().to_string(),
            domain: domain.clone(),
            connection: Connection::Connecting,
            last_error: None,
        };
        self.update(|st| {
            match st.accounts.iter_mut().find(|a| a.info.id == key) {
                Some(a) => a.info = info,
                None => st.accounts.push(Account { info, acc: None }),
            }
            if st.active.is_none() {
                st.active = Some(key.clone());
            }
            st.pending_reg = Some(key.clone());
        });
        let mut acc: c_int = -1;
        let status = unsafe { sp_account_add(&cfg, &mut acc) };
        if status != 0 {
            let msg = format!("Falha ao adicionar conta: {}", pj_err(status));
            self.update(|st| {
                st.pending_reg = None;
                if let Some(a) = st.accounts.iter_mut().find(|a| a.info.id == key) {
                    a.info.connection = Connection::Error;
                    a.info.last_error = Some(msg.clone());
                }
            });
            return Err(msg);
        }
        self.update(|st| {
            st.pending_reg = None;
            if let Some(a) = st.accounts.iter_mut().find(|a| a.info.id == key) {
                a.acc = Some(acc);
            }
        });
        Ok(())
    }

    /// Remove uma conta (`Some(id)`) ou todas (`None`).
    pub fn unregister(&self, id: Option<&str>) {
        let gone: Vec<c_int> = self.update(|st| {
            let (out, keep): (Vec<_>, Vec<_>) = std::mem::take(&mut st.accounts)
                .into_iter()
                .partition(|a| id.map_or(true, |k| a.info.id == k));
            st.accounts = keep;
            out.into_iter().filter_map(|a| a.acc).collect()
        });
        for acc in gone {
            unsafe { sp_account_del(acc) };
        }
    }

    /// Define a conta usada para ligar.
    pub fn set_active(&self, id: &str) -> Result<(), String> {
        self.update(|st| {
            if st.by_id(id).is_none() {
                return Err("Conta não encontrada".to_string());
            }
            st.active = Some(id.to_string());
            Ok(())
        })
    }

    fn target_uri(&self, target: &str, domain: &str) -> Result<CString, String> {
        let t: String = target.trim().chars().filter(|c| !c.is_whitespace()).collect();
        if t.is_empty() {
            return Err("Destino vazio".into());
        }
        let uri = if t.starts_with("sip:") || t.starts_with("sips:") {
            t
        } else if t.contains('@') {
            format!("sip:{t}")
        } else {
            format!("sip:{t}@{domain}")
        };
        cstring(&uri)
    }

    pub fn make_call(&self, target: &str, account: Option<&str>) -> Result<(), String> {
        let (acc, domain) = self.read(|st| st.pick(account))?;
        let uri = self.target_uri(target, &domain)?;
        self.update(|st| -> Result<(), String> {
            if st.call.is_some() || st.pending_out {
                return Err("Já existe uma chamada em andamento".into());
            }
            st.pending_out = true;
            st.call_acc = Some(acc);
            st.snap.call_status = CallStatus::Dialing;
            st.snap.call_direction = Some(Direction::Outgoing);
            st.snap.remote_uri = Some(target.trim().to_string());
            st.snap.incoming = None;
            st.snap.last_error = None;
            st.snap.held = false;
            st.snap.connected_at = None;
            Ok(())
        })?;
        let mut cid: c_int = -1;
        let status = unsafe { sp_call_make(acc, uri.as_ptr(), &mut cid) };
        if status != 0 {
            let msg = format!("Falha ao iniciar chamada: {}", pj_err(status));
            self.update(|st| {
                st.pending_out = false;
                st.call = None;
                st.call_acc = None;
                st.snap.call_status = CallStatus::Idle;
                st.snap.remote_uri = None;
                st.snap.last_error = Some(msg.clone());
            });
            return Err(msg);
        }
        self.update(|st| {
            if st.pending_out {
                st.pending_out = false;
                st.call = Some(cid);
            }
        });
        Ok(())
    }

    fn current_call(&self) -> Result<c_int, String> {
        self.read(|st| st.call).ok_or_else(|| "Nenhuma chamada ativa".into())
    }

    pub fn answer(&self) -> Result<(), String> {
        let id = self.current_call()?;
        check(unsafe { sp_call_answer(id, 200) }, "Falha ao atender")
    }

    pub fn reject(&self) -> Result<(), String> {
        let id = self.current_call()?;
        check(unsafe { sp_call_hangup(id, 486) }, "Falha ao rejeitar")
    }

    pub fn hangup(&self) -> Result<(), String> {
        let (call, consult) = self.read(|st| (st.call, st.consult));
        if let Some(c) = consult {
            unsafe { sp_call_hangup(c, 0) };
        }
        match call {
            Some(id) => check(unsafe { sp_call_hangup(id, 0) }, "Falha ao desligar"),
            None => Ok(()),
        }
    }

    pub fn send_dtmf(&self, digits: &str) -> Result<(), String> {
        let id = self.current_call()?;
        let d = cstring(digits)?;
        check(unsafe { sp_call_dtmf(id, d.as_ptr()) }, "Falha ao enviar DTMF")
    }

    pub fn transfer_blind(&self, target: &str) -> Result<(), String> {
        let id = self.current_call()?;
        let uri = self.target_uri(target, &self.read(|st| st.domain_of(st.call_acc)))?;
        check(unsafe { sp_call_xfer(id, uri.as_ptr()) }, "Falha na transferência")
    }

    /// Coloca a chamada em espera, liga para o destino e, quando ele atender,
    /// conecta as duas pontas (REFER com Replaces).
    pub fn transfer_attended(&self, target: &str) -> Result<(), String> {
        let (id, acc, domain) = self.read(|st| (st.call, st.call_acc, st.domain_of(st.call_acc)));
        let (id, acc) = (id.ok_or("Nenhuma chamada ativa")?, acc.ok_or("Conta não registrada")?);
        let uri = self.target_uri(target, &domain)?;
        unsafe { sp_call_hold(id) };
        let mut consult: c_int = -1;
        let status = unsafe { sp_call_make(acc, uri.as_ptr(), &mut consult) };
        if status != 0 {
            unsafe { sp_call_unhold(id) };
            return Err(format!("Falha ao iniciar consulta: {}", pj_err(status)));
        }
        self.update(|st| st.consult = Some(consult));
        Ok(())
    }

    pub fn set_muted(&self, muted: bool) {
        unsafe { sp_set_mic_muted(muted as c_int) };
        self.update(|st| st.snap.muted = muted);
    }

    pub fn set_hold(&self, hold: bool) -> Result<(), String> {
        let id = self.current_call()?;
        let st = unsafe { if hold { sp_call_hold(id) } else { sp_call_unhold(id) } };
        check(st, if hold { "Falha ao colocar em espera" } else { "Falha ao retomar" })
    }

    pub fn audio_devices(&self) -> Result<Vec<AudioDevice>, String> {
        self.init()?;
        let n = unsafe { sp_aud_dev_count() };
        let mut out = Vec::with_capacity(n.max(0) as usize);
        for i in 0..n {
            let mut name = [0 as c_char; 128];
            let (mut inp, mut outp) = (0, 0);
            if unsafe { sp_aud_dev_info(i, name.as_mut_ptr(), name.len() as c_int, &mut inp, &mut outp) } == 0 {
                out.push(AudioDevice { id: i, name: cstr(name.as_ptr()), input_count: inp, output_count: outp });
            }
        }
        Ok(out)
    }

    pub fn set_audio_devices(&self, capture: i32, playback: i32) -> Result<(), String> {
        self.init()?;
        check(unsafe { sp_set_snd_dev(capture, playback) }, "Falha ao trocar dispositivo de áudio")
    }

    /// Sem placa de som (testes e ferramenta de linha de comando).
    pub fn use_null_sound(&self) -> Result<(), String> {
        self.init()?;
        check(unsafe { sp_set_null_snd() }, "null snd")
    }

    pub fn network_changed(&self) -> Result<(), String> {
        if unsafe { sp_is_running() } == 0 {
            return Ok(());
        }
        check(unsafe { sp_handle_ip_change() }, "Falha ao tratar troca de rede")
    }
}

/// "pbx.exemplo.com:5080" -> ("pbx.exemplo.com", Some(5080)); porta explícita vence.
pub fn split_host_port(server: &str, port: Option<u16>) -> (String, Option<u16>) {
    let s = server
        .trim_start_matches("sip:")
        .trim_start_matches("sips:")
        .trim_end_matches('/');
    if let Some(rest) = s.strip_prefix('[') {
        // IPv6 literal: [::1]:5060
        if let Some(end) = rest.find(']') {
            let host = format!("[{}]", &rest[..end]);
            let p = rest[end + 1..].strip_prefix(':').and_then(|p| p.parse().ok());
            return (host, port.or(p));
        }
    }
    match s.rsplit_once(':') {
        Some((h, p)) if !h.contains(':') => (h.to_string(), port.or(p.parse().ok())),
        _ => (s.to_string(), port),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_remote_with_display() {
        let r = parse_remote("\"Maria Silva\" <sip:1002@pbx.local>;tag=abc");
        assert_eq!(r.display_name, "Maria Silva");
        assert_eq!(r.user, "1002");
        assert_eq!(r.uri, "sip:1002@pbx.local");
    }

    #[test]
    fn parses_remote_bare() {
        let r = parse_remote("sip:+5511999@10.0.0.1:5060;transport=udp");
        assert_eq!(r.display_name, "");
        assert_eq!(r.user, "+5511999");
    }

    #[test]
    fn splits_host_port() {
        assert_eq!(split_host_port("pbx.local", None), ("pbx.local".into(), None));
        assert_eq!(split_host_port("pbx.local:5080", None), ("pbx.local".into(), Some(5080)));
        assert_eq!(split_host_port("pbx.local:5080", Some(5060)), ("pbx.local".into(), Some(5060)));
        assert_eq!(split_host_port("[2001:db8::1]:5061", None), ("[2001:db8::1]".into(), Some(5061)));
    }

    #[test]
    fn snapshot_serializes_like_frontend_type() {
        let s = Snapshot { call_direction: Some(Direction::Outgoing), ..Default::default() };
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["connection"], "idle");
        assert_eq!(v["callStatus"], "idle");
        assert_eq!(v["callDirection"], "outgoing");
        assert!(v.get("lastError").is_none());
    }
}
