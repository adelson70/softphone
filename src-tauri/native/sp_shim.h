/*
 * sp_shim: API C plana sobre o pjsua, consumida pelo Rust (src/sip/ffi.rs).
 * Toda função é segura para chamar de qualquer thread (registra a thread no pjlib).
 * Retorno int: 0 = sucesso, senão pj_status_t.
 */
#ifndef SP_SHIM_H
#define SP_SHIM_H

#ifdef __cplusplus
extern "C" {
#endif

enum sp_event_kind {
    SP_EV_REG = 1,       /* code = status SIP, extra = expires, text = motivo */
    SP_EV_INCOMING = 2,  /* call_id, code = acc_id, text = remote_info */
    SP_EV_CALL_STATE = 3,/* call_id, code = pjsip_inv_state, extra = last_status, text = remote_info, aux = motivo */
    SP_EV_MEDIA = 4,     /* call_id, code = pjsua_call_media_status */
    SP_EV_XFER = 5,      /* call_id, code = status SIP, extra = final(0/1) */
    SP_EV_DTMF = 6,      /* call_id, code = dígito (char) */
    SP_EV_PEER = 7,      /* call_id, text = P-Asserted-Identity de um re-INVITE (outro lado mudou, ex.: transferência) */
};

typedef struct sp_event {
    int kind;
    int call_id;
    int code;
    int extra;
    const char *text; /* válido apenas durante o callback */
    const char *aux;  /* válido apenas durante o callback */
} sp_event;

typedef void (*sp_event_cb)(void *user_data, const sp_event *ev);

/* sp_account_add: já há conexão TLS com o servidor, com certificado diferente do fixado */
#define SP_ECERT (-7001)

enum sp_transport { SP_TP_UDP = 0, SP_TP_TCP = 1, SP_TP_TLS = 2 };

typedef struct sp_account_cfg {
    const char *username;
    const char *password;
    const char *auth_user; /* opcional (NULL = username) */
    const char *domain;
    int port;              /* 0 = padrão do transporte */
    int transport;         /* sp_transport */
    int srtp;              /* 0 = desligado, 1 = opcional, 2 = obrigatório */
    const char *stun;      /* opcional, "host:porta" */
    int reg_timeout;       /* segundos; 0 = 300 */
    const char *tls_fp;    /* opcional: SHA-256 (hex) do certificado do servidor; TLS só aceita este */
} sp_account_cfg;

int  sp_init(sp_event_cb cb, void *user_data, int log_level, const char *user_agent);
void sp_destroy(void);
int  sp_is_running(void);

int  sp_account_add(const sp_account_cfg *cfg, int *acc_id);
int  sp_account_del(int acc_id);
int  sp_account_set_registration(int acc_id, int renew);

int  sp_call_make(int acc_id, const char *uri, int *call_id);
int  sp_call_answer(int call_id, int code);
int  sp_call_hangup(int call_id, int code);
int  sp_call_dtmf(int call_id, const char *digits);
int  sp_call_xfer(int call_id, const char *uri);
int  sp_call_xfer_replaces(int call_id, int dest_call_id);
int  sp_call_hold(int call_id);
int  sp_call_unhold(int call_id);

/* Mute global do microfone (vale para chamadas atuais e futuras). */
void sp_set_mic_muted(int muted);

int  sp_aud_dev_count(void);
/* dir: bit0 = captura, bit1 = reprodução. */
int  sp_aud_dev_info(int index, char *name, int name_len, int *input_count, int *output_count);
int  sp_set_snd_dev(int capture, int playback);
int  sp_get_snd_dev(int *capture, int *playback);

/* Mobile: troca de rede (Wi-Fi <-> 4G). Recria transportes e re-registra. */
int  sp_handle_ip_change(void);

/* Sem dispositivo de som (testes/CI). */
int  sp_set_null_snd(void);

void sp_strerror(int status, char *buf, int len);

#ifdef __cplusplus
}
#endif
#endif
