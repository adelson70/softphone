# Echo - Softphone SIP

<div align="center">

![Echo Logo](build/icon.svg)

**Softphone SIP multiplataforma com interface moderna e intuitiva para chamadas VoIP profissionais**

[![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?style=flat-square&logo=github)](https://github.com/adelson70/softphone)
[![Website](https://img.shields.io/badge/Website-Landing%20Page-green?style=flat-square)](https://echo-landingpage-eta.vercel.app/)
[![License](https://img.shields.io/badge/License-GPLv3-blue?style=flat-square)](LICENSE)

</div>

## 📋 Sobre

O **Echo** é um softphone SIP moderno e profissional com núcleo nativo em **Rust + PJSIP** e interface leve em **Tauri 2** (sem Electron). Usado em Linux e Android (macOS e iOS têm build configurado, ainda sem teste), oferece uma experiência completa de comunicação VoIP com recursos avançados de gerenciamento de chamadas, histórico completo, agenda de contatos e controle de áudio.

### ✨ Características Principais

- 🎯 **Interface Moderna**: Design intuitivo e responsivo com Tailwind CSS
- 📞 **Chamadas Completas**: Suporte para chamadas de entrada e saída
- 🌐 **Multi-Protocolo**: **UDP**, **TCP** e **TLS + SRTP** nativos; Opus, G.722 e G.711 com cancelamento de eco WebRTC
- 🔇 **Controle de Áudio**: Mudo e espera
- 📋 **Histórico de Chamadas**: Registro completo com busca e filtros
- 👥 **Agenda de Contatos**: Gerenciamento completo de contatos com busca
- 🔄 **Transferência de Chamadas**: Cega, ou assistida com conexão automática quando o destino atende
- 📷 **Login por QR code** com o [PBX32](https://github.com/adelson70/pbx32)
- ⌨️ **DTMF**: Envio de tons DTMF durante chamadas
- 🔊 **Feedback de Áudio**: Sons para diferentes estados de chamada
- 💾 **Armazenamento Local**: Dados salvos localmente (tauri-plugin-store)
- 🔐 **Auto-registro**: Reconexão automática com credenciais salvas

## 🛠️ Tecnologias

| Camada | Tecnologia |
|--------|------------|
| Interface | React + TypeScript + Tailwind, servida pelo **Tauri 2** (webview do sistema, sem Chromium embutido) |
| Núcleo | **Rust** (`src-tauri/`): máquina de estados SIP, thread dedicada, eventos tipados para a UI |
| SIP/mídia | **PJSIP 2.18** estático via FFI (`src-tauri/native/sp_shim.c`): UDP/TCP/TLS, SRTP, Opus, G.722, G.711, AEC WebRTC + supressão de ruído |
| Áudio | ALSA (Linux), CoreAudio (macOS/iOS), OpenSL ES (Android) |

O WSS (SIP.js/WebRTC) segue disponível como alternativa na webview, mas o caminho recomendado é o núcleo nativo.

### Tamanho

| Plataforma | Echo 2 (Electron) | Echo 3 (Tauri + Rust) |
|------------|-------------------|------------------------|
| Linux | AppImage 108 MB | `.deb`/`.rpm` ~3,7 MB (AppImage ~110 MB, pois embute o WebKitGTK) |
| macOS | zip 94-99 MB | build via CI (não medido) |
| Android APK (arm64) | não existia | ~8,8 MB |
| iOS | não existia | build via CI (não medido) |

## 🚀 Build

Pré-requisitos: Node 18+, Rust (`rustup`), `cmake`, `ninja`, `pkg-config`.
Linux: `webkit2gtk-4.1`, `openssl` e `alsa-lib` (dev). Android: SDK + NDK, Java 17+.
macOS/iOS: Xcode (só compilam em macOS; veja `.github/workflows/build.yml`).

```bash
git clone https://github.com/adelson70/softphone.git && cd softphone
npm install

# 1) PJSIP + Opus (+ mbedTLS no Android) para o alvo desejado -> native/out/<alvo>
npm run pjsip -- x86_64-unknown-linux-gnu

# 2) Desenvolvimento / build
npm run app:dev           # app com hot reload
npm run build:linux       # AppImage, deb, rpm
npm run build:android     # APK/AAB (requer NDK_HOME)
npm run build:mac         # .app/.dmg universal (macOS)
npm run build:ios         # .ipa (macOS + time de desenvolvedor Apple)

# Testes do núcleo (inclui teste ponta a ponta com servidor SIP local)
cd src-tauri && cargo test
```

Alvos aceitos por `scripts/build-pjsip.sh`: `x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu`,
`aarch64-linux-android`, `x86_64-linux-android`, `armv7-linux-androideabi`,
`aarch64-apple-darwin`, `x86_64-apple-darwin`, `aarch64-apple-ios`, `aarch64-apple-ios-sim`.

## 📖 Uso

### Primeiro Acesso

1. Ao iniciar o aplicativo, você será direcionado para a tela de registro
2. Informe suas credenciais SIP:
   - **Usuário SIP**: Seu nome de usuário/extension
   - **Senha SIP**: Sua senha
   - **Domínio SIP**: O servidor SIP (ex: `sip.suaempresa.com`)
3. Em **Opções Avançadas**, selecione o protocolo de transporte:
   - **UDP** (padrão), **TCP** ou **TLS** (criptografado, com SRTP): núcleo nativo
   - **WSS**: WebSocket/WebRTC pela webview
4. Clique em **Registrar** para conectar ao servidor SIP

### Funcionalidades

#### 📞 Discador
- Digite o número ou extensão diretamente
- Use o teclado numérico para discagem
- Visualize o status da conexão no topo da tela

#### 📋 Histórico de Chamadas
- Acesse todas as chamadas realizadas e recebidas
- Busque por número ou nome
- Adicione números do histórico aos contatos
- Limpe o histórico completo quando necessário

#### 👥 Contatos
- Adicione, edite e remova contatos
- Busque contatos por nome ou número
- Discagem rápida diretamente da lista de contatos

#### 🎛️ Durante a Chamada
- **Mute/Unmute**: Controle do microfone
- **Espera**: Pausar e retomar a chamada
- **Teclado DTMF**: Envie tons durante a chamada
- **Transferência**: Transfira chamadas (assistida ou cega)
- **Desligar**: Encerre a chamada

## 🏗️ Estrutura do Projeto

```
softphone/
├── src/                  # Interface React (páginas, componentes, hooks SIP)
│   ├── platform/tauri.ts # Ponte com o Tauri (storage, janela)
│   └── sip/native/       # Cliente nativo: comandos Tauri + snapshot do Rust
├── src-tauri/            # App Tauri + núcleo Rust
│   ├── src/sip/engine.rs # Máquina de estados SIP e comandos
│   ├── src/sip/ffi.rs    # Declarações FFI
│   ├── native/sp_shim.c  # Camada C fina sobre o pjsua
│   └── gen/android/      # Projeto Android (permissões de microfone)
├── scripts/build-pjsip.sh# PJSIP/Opus/mbedTLS por alvo
└── .github/workflows/    # Builds Linux, Android, macOS e iOS
```

## 🔧 Configuração

### Protocolos de Transporte

| Protocolo | Porta Padrão | Requer Nativo | Notas |
|-----------|--------------|---------------|-------|
| **UDP** | 5060 | Sim | Padrão; menor latência |
| **TCP** | 5060 | Sim | Atravessa melhor firewalls |
| **TLS** | 5061 | Sim | Sinalização criptografada + SRTP opcional |
| **WSS** | 8089 | Não | WebRTC pela webview |

### Servidor SIP

O Echo suporta conexão via:

- **WebSocket**: URL completa (`wss://servidor.com:8089/ws`) ou host (`servidor.com`)
- **UDP/TCP/TLS**: Domínio e porta (`servidor.com:5060`)

**Nota**: A porta 5060 (SIP padrão) é bloqueada pelo Chromium para WebSocket. Use a porta WSS do seu PBX (geralmente 8088 ou 8089) para conexões WebSocket.

### Armazenamento

As configurações e dados são armazenados localmente (`softphone-app.json`, via tauri-plugin-store):
- Credenciais SIP
- Histórico de chamadas
- Lista de contatos


## 📝 Scripts Disponíveis

- `npm run dev` - Só a interface no navegador (Vite)
- `npm run app:dev` - App completo (Tauri) em desenvolvimento
- `npm run pjsip -- <alvo>` - Compila PJSIP para um alvo
- `npm run build` / `build:linux` / `build:android` / `build:mac` / `build:ios` - Instaladores
- `npm run lint` - ESLint

## 🎨 Interface

A interface foi projetada com foco em:
- **Usabilidade**: Navegação intuitiva e clara
- **Acessibilidade**: Suporte a navegação por teclado
- **Responsividade**: Adaptação a diferentes tamanhos de tela
- **Feedback Visual**: Indicadores claros de estado e ações

## 🔒 Segurança

- Credenciais SIP salvas só no aparelho, **ainda sem cifra** (veja [PENDENCIAS.md](PENDENCIAS.md))
- Comunicação via WSS (WebSocket Secure) quando disponível
- TLS e SRTP no núcleo nativo (PJSIP)
- Sem transmissão de dados para servidores externos

## 📚 Documentação Adicional

- [Pendências](PENDENCIAS.md): o que falta e o que ainda não foi testado

## 🤝 Contribuindo

Contribuições são bem-vindas! Por favor:

1. Faça um fork do projeto
2. Crie uma branch para sua feature (`git checkout -b feature/AmazingFeature`)
3. Commit suas mudanças (`git commit -m 'Add some AmazingFeature'`)
4. Push para a branch (`git push origin feature/AmazingFeature`)
5. Abra um Pull Request

## 📄 Licença

Software livre sob a [GNU GPL v3](LICENSE) ou posterior: você pode usar, estudar, modificar e distribuir. Quem distribuir
uma versão, modificada ou não, precisa oferecer o código-fonte sob a mesma licença. Sem garantia.

O núcleo usa o PJSIP, licenciado sob GPL v2 ou posterior (ou licença comercial).

## 🔗 Links

- **Repositório**: [GitHub](https://github.com/adelson70/softphone)
- **Website**: [Landing Page](https://echo-landingpage-eta.vercel.app/)
- **Documentação PJSIP**: [pjsip.org](https://www.pjsip.org/)
- **Documentação SIP.js**: [sipjs.com](https://sipjs.com/)

## 👨‍💻 Autor

Desenvolvido com ❤️ por [adelson70](https://github.com/adelson70)

---

<div align="center">

**Echo - Sua solução profissional para comunicação VoIP**

*UDP, TCP, TLS e WebSocket*

</div>
