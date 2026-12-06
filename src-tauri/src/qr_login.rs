//! Login por QR code do PBX32: `echo://login?h=HOST[:PORTA]&t=TOKEN&k=CHAVE`.
//!
//! O app busca `http://HOST/prov/TOKEN` (uma leitura só, 5 min) e decifra a resposta com a chave do QR
//! (AES-128-GCM; o token é o dado associado). A chave nunca vai para a rede: ouvir o Wi-Fi não revela a senha.
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes128Gcm, Nonce};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct QrAccount {
    pub user: String,
    pub pass: String,
    #[serde(default)]
    pub name: String,
    pub server: String,
    pub port: u16,
    /// identificação fixa da placa (firmwares antigos não mandam)
    #[serde(default)]
    pub id: Option<String>,
    /// SIP/TLS: porta e SHA-256 do certificado do PBX (firmwares sem TLS não mandam)
    #[serde(default, rename = "tlsPort")]
    pub tls_port: Option<u16>,
    #[serde(default)]
    pub fp: Option<String>,
}

#[derive(Debug, PartialEq)]
struct Link {
    host: String,
    token: String,
    key: [u8; 16],
}

fn hex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok()).collect()
}

fn is_hex32(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn parse_link(link: &str) -> Result<Link, String> {
    let invalid = || "Este QR code não é de login do Echo.".to_string();
    let query = link.trim().strip_prefix("echo://login?").ok_or_else(invalid)?;
    let (mut host, mut token, mut key) = (None, None, None);
    for kv in query.split('&') {
        match kv.split_once('=') {
            Some(("h", v)) => host = Some(v.to_string()),
            Some(("t", v)) => token = Some(v.to_string()),
            Some(("k", v)) => key = Some(v.to_string()),
            _ => {}
        }
    }
    let (host, token, key) = (host.ok_or_else(invalid)?, token.ok_or_else(invalid)?, key.ok_or_else(invalid)?);
    // só host[:porta]: nada de caminho, usuário ou espaços no endereço
    let host_ok = !host.is_empty() && host.bytes().all(|b| b.is_ascii_alphanumeric() || b".-:[]".contains(&b));
    if !host_ok || !is_hex32(&token) || !is_hex32(&key) {
        return Err(invalid());
    }
    let key: [u8; 16] = hex(&key).and_then(|v| v.try_into().ok()).ok_or_else(invalid)?;
    Ok(Link { host, token, key })
}

fn decrypt(body: &str, token: &str, key: &[u8; 16]) -> Result<QrAccount, String> {
    let raw = hex(body.trim()).filter(|r| r.len() > 28).ok_or("Resposta inválida do PBX.")?;
    let plain = Aes128Gcm::new(key.into())
        .decrypt(Nonce::from_slice(&raw[..12]), Payload { msg: &raw[12..], aad: token.as_bytes() })
        .map_err(|_| "Resposta do PBX não confere com o QR code.".to_string())?;
    serde_json::from_slice(&plain).map_err(|_| "Resposta inválida do PBX.".to_string())
}

fn http_get(host: &str, path: &str) -> Result<(u16, String), String> {
    let addr_str = if host.contains(':') && !host.ends_with(']') { host.to_string() } else { format!("{host}:80") };
    let addr = addr_str
        .to_socket_addrs()
        .ok()
        .and_then(|mut a| a.next())
        .ok_or_else(|| format!("Não encontrei o PBX em {host}."))?;
    let unreachable = |_| format!("Não consegui falar com o PBX em {host}. O aparelho está na mesma rede?");
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(5)).map_err(unreachable)?;
    s.set_read_timeout(Some(Duration::from_secs(8))).ok();
    s.set_write_timeout(Some(Duration::from_secs(5))).ok();
    write!(s, "GET {path} HTTP/1.0\r\nHost: {host}\r\nConnection: close\r\n\r\n").map_err(unreachable)?;
    let mut resp = Vec::new();
    s.take(64 * 1024).read_to_end(&mut resp).map_err(unreachable)?;
    let resp = String::from_utf8_lossy(&resp);
    let (head, body) = resp.split_once("\r\n\r\n").ok_or("Resposta inválida do PBX.")?;
    let code = head.split(' ').nth(1).and_then(|c| c.parse().ok()).ok_or("Resposta inválida do PBX.")?;
    Ok((code, body.to_string()))
}

/// Lê o link do QR, busca a conta no PBX e devolve as credenciais decifradas.
pub fn fetch_account(link: &str) -> Result<QrAccount, String> {
    let l = parse_link(link)?;
    match http_get(&l.host, &format!("/prov/{}", l.token))? {
        (200, body) => decrypt(&body, &l.token, &l.key),
        (404, _) => Err("Este QR code já foi usado ou venceu. Gere outro no painel do PBX.".into()),
        (code, _) => Err(format!("O PBX recusou o QR code ({code}).")),
    }
}

#[tauri::command]
pub async fn qr_login(link: String) -> Result<QrAccount, String> {
    tauri::async_runtime::spawn_blocking(move || fetch_account(&link)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const T: &str = "0123456789abcdef0123456789abcdef";
    const K: &str = "00112233445566778899aabbccddeeff";

    #[test]
    fn le_o_link_do_painel() {
        let l = parse_link(&format!("echo://login?h=192.168.10.147&t={T}&k={K}")).unwrap();
        assert_eq!(l.host, "192.168.10.147");
        assert_eq!(l.token, T);
        assert_eq!(l.key[15], 0xff);
        assert!(parse_link(&format!("echo://login?h=pbx.local:8080&t={T}&k={K}")).is_ok());
    }

    #[test]
    fn recusa_links_estranhos() {
        for bad in [
            format!("http://x/prov/{T}"),
            format!("echo://login?h=x&t={T}"),
            format!("echo://login?h=x/../y&t={T}&k={K}"),
            format!("echo://login?h=a b&t={T}&k={K}"),
            format!("echo://login?h=x&t={}&k={K}", &T[..30]),
            format!("echo://login?h=x&t={}&k={K}", T.to_uppercase()),
        ] {
            assert!(parse_link(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn decifra_e_confere_o_token() {
        let key: [u8; 16] = hex(K).unwrap().try_into().unwrap();
        let js = br#"{"user":"100","pass":"s3gr3d0","name":"Ramal 100","server":"192.168.10.147","port":5060}"#;
        let iv = [7u8; 12];
        let ct = Aes128Gcm::new((&key).into())
            .encrypt(Nonce::from_slice(&iv), Payload { msg: js, aad: T.as_bytes() })
            .unwrap();
        let body: String = iv.iter().chain(ct.iter()).map(|b| format!("{b:02x}")).collect();
        let a = decrypt(&body, T, &key).unwrap();
        assert_eq!((a.user.as_str(), a.pass.as_str(), a.port), ("100", "s3gr3d0", 5060));
        assert_eq!(a.id, None);
        // outro token (dado associado) ou chave: falha
        assert!(decrypt(&body, &T.replace('0', "1"), &key).is_err());
        assert!(decrypt(&body, T, &[0u8; 16]).is_err());
    }
}
