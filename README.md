# Echo

Softphone SIP livre e leve, com núcleo em **Rust + PJSIP** e interface em **Tauri 2**. Para Linux e Android.

**[Baixar a última versão](https://github.com/adelson70/softphone/releases/latest)**

## O que faz

- Chamadas SIP por UDP, TCP e TLS, com SRTP opcional
- Opus, G.722 e G.711, com cancelamento de eco e redução de ruído
- Várias contas no mesmo aparelho
- Mudo, espera, teclado DTMF e transferência
- Histórico e contatos salvos no aparelho
- Aviso de chamada recebida com o app em segundo plano
- Login por QR code com o [PBX32](https://github.com/adelson70/pbx32), uma central telefônica num ESP32

## Como usar

1. Instale o Echo e abra.
2. Informe usuário, senha e servidor SIP, ou leia o QR code do PBX32.
3. Em "Automático", o Echo tenta TLS, UDP e TCP, nessa ordem.

Funciona com servidores SIP comuns; até agora os testes foram feitos com o PBX32.

## Compilar

Precisa de Node 22, Rust, `cmake`, `ninja` e `pkg-config`.
No Linux, também dos pacotes de desenvolvimento de `webkit2gtk-4.1`, `openssl` e `alsa-lib`.
No Android, de SDK, NDK 27 e Java 21.

```bash
git clone https://github.com/adelson70/softphone.git
cd softphone
npm install

npm run build:linux      # AppImage, deb e rpm
npm run build:android    # APK e AAB (requer NDK_HOME)
```

Para desenvolver:

```bash
npm run pjsip -- x86_64-unknown-linux-gnu   # só na primeira vez
npm run app:dev
cd src-tauri && cargo test
```

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `src/` | interface em React e TypeScript |
| `src-tauri/src/` | núcleo em Rust: chamadas, contas, avisos e login por QR |
| `src-tauri/native/` | camada em C sobre o PJSIP |
| `scripts/build-pjsip.sh` | compila PJSIP, Opus e mbedTLS |

## Limites

- Uma chamada por vez, e sem botão de viva-voz no Android.
- As senhas ficam só no aparelho, mas ainda sem cifra.
- Sem versão nova para Windows, macOS e iOS.

A lista completa está em [PENDENCIAS.md](PENDENCIAS.md). Issues e pull requests são bem-vindos.

## Licença

[GNU GPL v3](LICENSE) ou posterior. Você pode usar, estudar, modificar e distribuir; quem distribuir precisa oferecer o
código-fonte sob a mesma licença. O Echo usa o [PJSIP](https://www.pjsip.org/), sob GPL v2 ou posterior.
