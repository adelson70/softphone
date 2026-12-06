//! Núcleo do Echo sem interface, para testes manuais/automatizados contra um PBX real.
//!
//! Credenciais por ambiente: ECHO_USER, ECHO_PASS, ECHO_SERVER, [ECHO_PORT], [ECHO_TRANSPORT], [ECHO_TLS_FP],
//! ou ECHO_QR=echo://login?... (link do QR do PBX32: busca a conta como o app faz).
//! Comandos pela entrada padrão, um por linha:
//!   call N | answer | reject | hangup | hold | unhold | mute | unmute | dtmf D
//!   xfer N | axfer N | add USER PASS (2ª conta) | reg TRANSPORTE [PORTA] [SHA256] | active ID | unreg [ID] | snap | quit
//! Saída: uma linha JSON por snapshot (`S {...}`), DTMF recebido (`D x`) e resultado (`OK`/`ERR msg`).
use echo_lib::sip::engine::{self, Credentials, Event};
use std::io::{BufRead, Write};

fn creds(user: &str, pass: &str) -> Credentials {
    creds_at(user, pass, std::env::var("ECHO_SERVER").expect("ECHO_SERVER"), std::env::var("ECHO_PORT").ok().and_then(|p| p.parse().ok()))
}

fn creds_at(user: &str, pass: &str, server: String, port: Option<u16>) -> Credentials {
    creds_full(user, pass, server, port, std::env::var("ECHO_TRANSPORT").ok(), std::env::var("ECHO_TLS_FP").ok())
}

fn creds_full(user: &str, pass: &str, server: String, port: Option<u16>, transport: Option<String>, tls_fp: Option<String>) -> Credentials {
    Credentials {
        id: None,
        username: user.into(),
        password: pass.into(),
        server,
        port,
        transport,
        auth_user: None,
        srtp: None,
        stun: None,
        tls_fp,
    }
}

fn out(line: String) {
    let mut o = std::io::stdout().lock();
    let _ = writeln!(o, "{line}");
    let _ = o.flush();
}

fn main() {
    engine::start(Box::new(|ev| match ev {
        Event::Snapshot(s) => out(format!("S {}", serde_json::to_string(&s).unwrap())),
        Event::Dtmf(d) => out(format!("D {d}")),
    }));
    let e = engine::engine();
    let r = e.exec_blocking(|e| e.use_null_sound()).unwrap();
    out(format!("{r:?}"));
    let c = match std::env::var("ECHO_QR") {
        Ok(link) => match echo_lib::qr_login::fetch_account(&link) {
            Ok(a) => {
                out(format!("QR ok: ramal {} ({}) em {}:{}", a.user, a.name, a.server, a.port));
                match (a.tls_port, a.fp) {
                    // como o app: PBX com TLS entra por TLS, fixando o certificado
                    (Some(tp), Some(fp)) => creds_full(&a.user, &a.pass, a.server, Some(tp), Some("tls".into()), Some(fp)),
                    _ => creds_at(&a.user, &a.pass, a.server, Some(a.port)),
                }
            }
            Err(e) => {
                out(format!("ERR QR: {e}"));
                return;
            }
        },
        Err(_) => creds(
            &std::env::var("ECHO_USER").expect("ECHO_USER"),
            &std::env::var("ECHO_PASS").expect("ECHO_PASS"),
        ),
    };
    out(format!("{:?}", e.exec_blocking(move |e| e.register(c)).unwrap()));

    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let mut it = line.split_whitespace();
        let cmd = it.next().unwrap_or("").to_string();
        let a = it.next().unwrap_or("").to_string();
        let b = it.next().unwrap_or("").to_string();
        let res: Result<(), String> = match cmd.as_str() {
            "call" => e.exec_blocking(move |e| e.make_call(&a, None)).unwrap(),
            "answer" => e.exec_blocking(|e| e.answer()).unwrap(),
            "reject" => e.exec_blocking(|e| e.reject()).unwrap(),
            "hangup" => e.exec_blocking(|e| e.hangup()).unwrap(),
            "hold" => e.exec_blocking(|e| e.set_hold(true)).unwrap(),
            "unhold" => e.exec_blocking(|e| e.set_hold(false)).unwrap(),
            "mute" => e.exec_blocking(|e| e.set_muted(true)).ok_or_else(|| "thread SIP encerrada".to_string()),
            "unmute" => e.exec_blocking(|e| e.set_muted(false)).ok_or_else(|| "thread SIP encerrada".to_string()),
            "dtmf" => e.exec_blocking(move |e| e.send_dtmf(&a)).unwrap(),
            "xfer" => e.exec_blocking(move |e| e.transfer_blind(&a)).unwrap(),
            "axfer" => e.exec_blocking(move |e| e.transfer_attended(&a)).unwrap(),
            "add" => {
                let c = creds(&a, &b);
                e.exec_blocking(move |e| e.register(c)).unwrap()
            }
            // mesma conta por outro transporte (o que o login automático faz): reg TRANSPORTE [PORTA] [SHA256]
            "reg" => {
                let env = |k: &str| std::env::var(k).expect("ECHO_USER, ECHO_PASS e ECHO_SERVER");
                let fp = it.next().map(String::from);
                let c = creds_full(&env("ECHO_USER"), &env("ECHO_PASS"), env("ECHO_SERVER"), b.parse().ok(), Some(a), fp);
                e.exec_blocking(move |e| e.register(c)).unwrap()
            }
            "active" => e.exec_blocking(move |e| e.set_active(&a)).unwrap(),
            "unreg" => {
                let id = if a.is_empty() { None } else { Some(a) };
                e.exec_blocking(move |e| e.unregister(id.as_deref())).ok_or_else(|| "thread SIP encerrada".to_string())
            }
            "snap" => {
                out(format!("S {}", serde_json::to_string(&e.snapshot()).unwrap()));
                Ok(())
            }
            "quit" => break,
            "" => Ok(()),
            other => Err(format!("comando desconhecido: {other}")),
        };
        out(match res {
            Ok(()) => format!("OK {cmd}"),
            Err(m) => format!("ERR {cmd}: {m}"),
        });
    }
    e.exec_blocking(|e| e.destroy());
}
