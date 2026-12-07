# Pendências do Echo

Levantado em 2026-12-07 por leitura do código; nada foi executado nesse levantamento.
O que envolve a placa (TLS, SRTP, registro) tem o histórico em `PENDENCIAS.md` do repositório pbx32.

## Funções

- [ ] **Viva-voz e Bluetooth no Android:** no modo nativo o botão de viva-voz não aparece (`TelaChamada.tsx`) e não há
      código para escolher a saída de áudio nem para o sensor de proximidade.
- [ ] **Transferência assistida:** quando o destino atende, o app já conecta as pontas (`on_call_state` em `engine.rs`);
      não dá para falar com ele antes. Falta o passo "concluir" ou "cancelar".
- [ ] **Uma chamada por vez:** a segunda recebe 486. Sem chamada em espera nem conferência no app.
- [ ] **Microfone e alto-falante:** `sip_audio_devices` e `sip_set_audio_devices` existem, mas nenhuma tela usa.
- [ ] STUN: o núcleo aceita, a interface não oferece.

## Android em segundo plano

- [ ] Depois de reiniciar o celular, só registra quando alguém abre o app (sem `BOOT_COMPLETED`).
- [ ] Tirar dos recentes para o serviço (`onTaskRemoved`); não há push para acordar o app.
- [ ] Aviso em tela cheia não abriu com a tela apagada (S23 FE), mesmo com a permissão. Causa não investigada.
- [ ] Testar Doze real (horas fora da tomada) e queda do Wi-Fi.

## Segurança

- [ ] Senhas SIP em texto puro em `softphone-app.json` (no Linux, permissão 600). Usar o cofre do sistema.
- [ ] O manifest não define `allowBackup`: verificar se o backup do Android leva esse arquivo.
- [ ] Login manual sem QR anterior: o TLS cifra, mas não confere o certificado.
- [ ] Testar no celular: recusa de certificado errado e som de uma chamada cifrada.
- [ ] Testar chamada entre dois Echos por TLS.

## Bugs e testes

- [ ] Porta TLS recusada na hora: às vezes a troca de transporte leva 15 s em vez de 1 s (3 de ~20 logins). Causa não achada.
- [ ] Ler o QR duas vezes no celular (deve ficar uma conta) e entrar por QR depois de o PBX mudar de IP.
- [ ] Interface sem testes automatizados (há 8 testes no Rust).

## Distribuição

- [ ] `main` ainda é a versão Electron; o código atual está em `tauri-rust`.
- [ ] APK de release: configuração de assinatura não encontrada.
- [ ] Recompilar e instalar no PC com o login automático.
- [ ] Windows: citado no `package.json`, sem build no CI nem em `scripts/build-pjsip.sh`.
- [ ] iOS: sem PushKit nem CallKit.
- [ ] README: cita `docs/INTEGRACAO_NATIVA.md` e `LICENSE`, que não existem, e diz que as credenciais ficam guardadas
      "de forma segura".
- [ ] Antes de distribuir: definir a licença (o PJSIP é GPL v2 ou comercial; o README diz "privado").
