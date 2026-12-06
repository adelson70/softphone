//! Teste ponta a ponta do motor real (PJSIP via FFI) contra um mini servidor SIP UDP local.
//! Sem rede externa e sem placa de som (null sound device).

use super::engine::{self, engine, CallStatus, Connection, Credentials, Direction, Snapshot};
use std::net::{SocketAddr, UdpSocket};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const SDP: &str = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\n\
m=audio 40000 RTP/AVP 0 101\r\na=rtpmap:0 PCMU/8000\r\na=rtpmap:101 telephone-event/8000\r\na=sendrecv\r\n";

fn header<'a>(msg: &'a str, name: &str) -> Option<&'a str> {
    let prefix = format!("{}:", name.to_ascii_lowercase());
    msg.lines().find(|l| l.to_ascii_lowercase().starts_with(&prefix)).map(|l| l[prefix.len()..].trim())
}

fn respond(req: &str, status: &str, extra: &str, body: &str) -> String {
    let mut out = format!("SIP/2.0 {status}\r\n");
    for line in req.lines() {
        let l = line.to_ascii_lowercase();
        if l.starts_with("via:") || l.starts_with("from:") || l.starts_with("call-id:") || l.starts_with("cseq:") {
            out += line;
            out += "\r\n";
        } else if l.starts_with("to:") {
            out += line;
            if !l.contains("tag=") {
                out += ";tag=srv";
            }
            out += "\r\n";
        }
    }
    out += extra;
    if !body.is_empty() {
        out += "Content-Type: application/sdp\r\n";
    }
    out += &format!("Content-Length: {}\r\n\r\n{body}", body.len());
    out
}

struct Server {
    sock: UdpSocket,
    port: u16,
    seen: Arc<Mutex<Vec<String>>>,
    client_contact: Arc<Mutex<Option<(String, SocketAddr)>>>,
}

impl Server {
    fn start() -> Arc<Server> {
        let sock = UdpSocket::bind("127.0.0.1:0").unwrap();
        sock.set_read_timeout(Some(Duration::from_millis(200))).unwrap();
        let port = sock.local_addr().unwrap().port();
        let srv = Arc::new(Server { sock, port, seen: Default::default(), client_contact: Default::default() });
        let s = srv.clone();
        thread::spawn(move || s.run());
        srv
    }

    fn run(&self) {
        let mut buf = [0u8; 8192];
        loop {
            let Ok((n, from)) = self.sock.recv_from(&mut buf) else { continue };
            let msg = String::from_utf8_lossy(&buf[..n]).to_string();
            let first = msg.lines().next().unwrap_or("").to_string();
            self.seen.lock().unwrap().push(first.clone());

            if first.starts_with("SIP/2.0 200") && header(&msg, "CSeq").is_some_and(|c| c.ends_with("INVITE")) {
                // 200 OK da nossa chamada de entrada -> ACK
                let to = header(&msg, "To").unwrap();
                let ack = format!(
                    "ACK sip:1001@127.0.0.1 SIP/2.0\r\nVia: SIP/2.0/UDP 127.0.0.1:{};branch=z9hG4bKack1\r\n\
                     Max-Forwards: 70\r\nFrom: {}\r\nTo: {to}\r\nCall-ID: incoming-1\r\nCSeq: 1 ACK\r\nContent-Length: 0\r\n\r\n",
                    self.port,
                    header(&msg, "From").unwrap()
                );
                self.sock.send_to(ack.as_bytes(), from).unwrap();
                continue;
            }
            if first.starts_with("SIP/2.0") {
                continue;
            }
            let send = |s: String| {
                self.sock.send_to(s.as_bytes(), from).unwrap();
            };
            match first.split(' ').next().unwrap_or("") {
                "REGISTER" => {
                    let contact = header(&msg, "Contact").unwrap_or("").to_string();
                    let expires = if header(&msg, "Expires") == Some("0") { 0 } else { 300 };
                    if expires > 0 {
                        *self.client_contact.lock().unwrap() = Some((contact.clone(), from));
                    }
                    send(respond(&msg, "200 OK", &format!("Contact: {contact};expires={expires}\r\nExpires: {expires}\r\n"), ""));
                }
                "INVITE" if first.contains("busy@") => send(respond(&msg, "486 Busy Here", "", "")),
                "INVITE" => {
                    send(respond(&msg, "180 Ringing", "", ""));
                    thread::sleep(Duration::from_millis(300));
                    let contact = format!("Contact: <sip:1002@127.0.0.1:{}>\r\n", self.port);
                    send(respond(&msg, "200 OK", &contact, SDP));
                }
                "ACK" => {}
                _ => send(respond(&msg, "200 OK", "", "")),
            }
        }
    }

    fn send_incoming_invite(&self) {
        let (_, addr) = self.client_contact.lock().unwrap().clone().expect("cliente não registrou");
        let invite = format!(
            "INVITE sip:1001@{addr} SIP/2.0\r\nVia: SIP/2.0/UDP 127.0.0.1:{p};branch=z9hG4bKinv1\r\nMax-Forwards: 70\r\n\
             From: \"Maria\" <sip:2000@127.0.0.1>;tag=caller\r\nTo: <sip:1001@127.0.0.1>\r\nCall-ID: incoming-1\r\n\
             CSeq: 1 INVITE\r\nContact: <sip:2000@127.0.0.1:{p}>\r\nContent-Type: application/sdp\r\nContent-Length: {}\r\n\r\n{SDP}",
            SDP.len(),
            p = self.port
        );
        self.sock.send_to(invite.as_bytes(), addr).unwrap();
    }

    fn saw(&self, start: &str) -> bool {
        self.seen.lock().unwrap().iter().any(|l| l.starts_with(start))
    }
}

fn run<R: Send + 'static>(f: impl FnOnce(&'static engine::Engine) -> R + Send + 'static) -> R {
    tauri::async_runtime::block_on(engine().exec(f))
}

fn wait(what: &str, pred: impl Fn(&Snapshot) -> bool) -> Snapshot {
    let t0 = Instant::now();
    loop {
        let s = engine().snapshot();
        if pred(&s) {
            return s;
        }
        assert!(t0.elapsed() < Duration::from_secs(8), "timeout esperando {what}; último snapshot: {s:?}");
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn register_call_busy_incoming_unregister() {
    let emitted = Arc::new(Mutex::new(0usize));
    let counter = emitted.clone();
    engine::start(Box::new(move |_| *counter.lock().unwrap() += 1));
    let srv = Server::start();

    run(|e| e.use_null_sound()).unwrap();

    // Registro
    let port = srv.port;
    run(move |e| {
        e.register(Credentials {
            id: None,
            username: "1001".into(),
            password: "segredo".into(),
            server: "127.0.0.1".into(),
            port: Some(port),
            transport: Some("udp".into()),
            auth_user: None,
            srtp: None,
            stun: None,
            tls_fp: None,
        })
    })
    .unwrap();
    let s = wait("registro", |s| s.connection == Connection::Registered);
    assert_eq!(s.identity.as_ref().unwrap().username, "1001");

    // Chamada de saída: dialing -> ringing -> established
    run(|e| e.make_call("1002", None)).unwrap();
    let s = wait("chamada atendida", |s| s.call_status == CallStatus::Established);
    assert_eq!(s.call_direction, Some(Direction::Outgoing));
    assert_eq!(s.remote_uri.as_deref(), Some("1002"));
    assert!(s.connected_at.is_some());

    run(|e| e.set_muted(true));
    assert!(engine().snapshot().muted);

    run(|e| e.hangup()).unwrap();
    let s = wait("fim da chamada", |s| s.call_status == CallStatus::Idle);
    assert!(!s.muted, "mute deve ser resetado ao fim da chamada");
    assert_eq!(s.call_direction, Some(Direction::Outgoing), "histórico precisa da direção no idle");
    thread::sleep(Duration::from_millis(100));
    assert!(srv.saw("BYE "), "servidor deveria receber BYE");

    // Ocupado: erro legível no snapshot
    run(|e| e.make_call("busy", None)).unwrap();
    let s = wait("486", |s| s.call_status == CallStatus::Idle && s.last_error.is_some());
    assert_eq!(s.last_error.as_deref(), Some("486 Busy Here"));

    // Chamada de entrada -> atender -> desligar
    srv.send_incoming_invite();
    let s = wait("chamada entrando", |s| s.call_status == CallStatus::Incoming);
    let inc = s.incoming.unwrap();
    assert_eq!((inc.display_name.as_str(), inc.user.as_str()), ("Maria", "2000"));
    assert_eq!(s.call_direction, Some(Direction::Incoming));
    assert_eq!(inc.account.as_deref(), Some("1001@127.0.0.1"), "chamada deve indicar a conta que recebeu");
    run(|e| e.answer()).unwrap();
    wait("entrada atendida", |s| s.call_status == CallStatus::Established);
    run(|e| e.hangup()).unwrap();
    wait("fim da entrada", |s| s.call_status == CallStatus::Idle);

    // Segunda conta ao mesmo tempo
    run(move |e| {
        e.register(Credentials {
            id: Some("trabalho".into()),
            username: "1003".into(),
            password: "outra".into(),
            server: "127.0.0.1".into(),
            port: Some(port),
            transport: Some("udp".into()),
            auth_user: None,
            srtp: None,
            stun: None,
            tls_fp: None,
        })
    })
    .unwrap();
    let s = wait("2 contas registradas", |s| {
        s.accounts.len() == 2 && s.accounts.iter().all(|a| a.connection == Connection::Registered)
    });
    assert_eq!(s.active_account.as_deref(), Some("1001@127.0.0.1"), "a 1ª conta continua ativa");
    run(|e| e.set_active("trabalho")).unwrap();
    assert_eq!(engine().snapshot().identity.unwrap().username, "1003");
    run(|e| e.make_call("1002", None)).unwrap();
    wait("chamada pela 2ª conta", |s| s.call_status == CallStatus::Established);
    run(|e| e.hangup()).unwrap();
    wait("fim 2ª conta", |s| s.call_status == CallStatus::Idle);
    run(|e| e.unregister(Some("trabalho")));
    let s = engine().snapshot();
    assert_eq!(s.accounts.len(), 1);
    assert_eq!(s.active_account.as_deref(), Some("1001@127.0.0.1"), "ativa volta para a conta restante");

    // Desregistro e encerramento
    run(|e| e.unregister(None));
    let s = engine().snapshot();
    assert!(s.accounts.is_empty());
    assert_eq!(s.connection, Connection::Idle);
    run(|e| e.destroy());
    assert!(*emitted.lock().unwrap() > 5, "UI deveria receber snapshots");
}
