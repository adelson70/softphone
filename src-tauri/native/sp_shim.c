/*
 * sp_shim.c: ver sp_shim.h.
 *
 * Melhorias sobre o antigo native/src/sip_engine.cpp (Electron):
 *  - transportes criados uma vez e reaproveitados (antes vazava 1 por registro);
 *  - outbound proxy com ;lr: INVITE/REFER seguem o mesmo transporte/porta do registro;
 *  - TLS + SRTP, Opus/G.722 priorizados, AEC WebRTC + supressor de ruído;
 *  - sound device fecha sozinho fora de chamada (economia de CPU/bateria);
 *  - troca de rede (pjsua_handle_ip_change) para mobile;
 *  - nenhum JSON montado à mão em C: eventos tipados vão para o Rust.
 */
#include "sp_shim.h"
#include <pjsua-lib/pjsua.h>
#include <pjlib-util/base64.h>
#include <stdio.h>
#include <string.h>
#ifdef __ANDROID__
#  include <android/log.h>
/* stdout é descartado no Android: manda o log do PJSIP para o logcat (tag "pjsip"). */
static void android_log(int level, const char *data, int len)
{
    int prio = level <= 1 ? ANDROID_LOG_ERROR : level == 2 ? ANDROID_LOG_WARN : level == 3 ? ANDROID_LOG_INFO : ANDROID_LOG_DEBUG;
    __android_log_print(prio, "pjsip", "%.*s", len, data);
}
#endif

#define THIS_FILE "sp_shim"

static void on_transport_state(pjsip_transport *tp, pjsip_transport_state state, const pjsip_transport_state_info *info);
static sp_event_cb g_cb;
static void *g_ud;
static volatile int g_running;
static volatile int g_muted;
static pj_status_t pins_init(void);
static void pins_reset(void);

static pjsua_transport_id g_tp[3] = { PJSUA_INVALID_ID, PJSUA_INVALID_ID, PJSUA_INVALID_ID };

#if defined(_MSC_VER)
#  define SP_TLS __declspec(thread)
#else
#  define SP_TLS __thread
#endif

static int ensure_thread(void)
{
    static SP_TLS pj_thread_desc desc;
    static SP_TLS pj_thread_t *th;
    if (!g_running) return PJ_EINVALIDOP;
    if (!pj_thread_is_registered()) {
        pj_bzero(desc, sizeof(desc));
        return pj_thread_register("sp", desc, &th);
    }
    return PJ_SUCCESS;
}

#define ENSURE() do { int _st = ensure_thread(); if (_st != PJ_SUCCESS) return _st; } while (0)

static void pjstr_copy(char *dst, size_t len, const pj_str_t *s)
{
    if (!s || !s->ptr || s->slen <= 0) { dst[0] = '\0'; return; }
    snprintf(dst, len, "%.*s", (int)s->slen, s->ptr);
}

static void emit(int kind, int call_id, int code, int extra, const char *text, const char *aux)
{
    sp_event ev;
    if (!g_cb) return;
    ev.kind = kind; ev.call_id = call_id; ev.code = code; ev.extra = extra;
    ev.text = text ? text : ""; ev.aux = aux ? aux : "";
    g_cb(g_ud, &ev);
}

/* --------------------------------------------------------------- áudio */

static void connect_call_audio(pjsua_call_id call_id)
{
    pjsua_conf_port_id slot = pjsua_call_get_conf_port(call_id);
    if (slot == PJSUA_INVALID_ID) return;
    pjsua_conf_connect(slot, 0);
    if (g_muted) pjsua_conf_disconnect(0, slot);
    else         pjsua_conf_connect(0, slot);
}

void sp_set_mic_muted(int muted)
{
    pjsua_call_id ids[PJSUA_MAX_CALLS];
    unsigned i, n = PJ_ARRAY_SIZE(ids);
    g_muted = muted ? 1 : 0;
    if (ensure_thread() != PJ_SUCCESS) return;
    if (pjsua_enum_calls(ids, &n) != PJ_SUCCESS) return;
    for (i = 0; i < n; ++i) {
        pjsua_call_info ci;
        if (pjsua_call_get_info(ids[i], &ci) == PJ_SUCCESS && ci.media_status == PJSUA_CALL_MEDIA_ACTIVE)
            connect_call_audio(ids[i]);
    }
}

/* --------------------------------------------------------------- callbacks */

static int pin_failed(pjsua_acc_id acc_id);

static void on_reg_state2(pjsua_acc_id acc_id, pjsua_reg_info *info)
{
    char reason[128] = "";
    int code = 0, expires = 0;
    if (info && info->cbparam) {
        code = info->cbparam->code;
        expires = info->cbparam->is_unreg ? 0 : (int)info->cbparam->expiration;
        pjstr_copy(reason, sizeof(reason), &info->cbparam->reason);
        if (code == 0 && info->cbparam->status != PJ_SUCCESS)
            pj_strerror(info->cbparam->status, reason, sizeof(reason));
    }
    /* texto fixo, sem código: o app não troca para UDP diante de um certificado que não é o do PBX */
    if ((code < 200 || code >= 300) && pin_failed(acc_id)) {
        code = 0;
        snprintf(reason, sizeof(reason), "certificado do servidor não confere");
    }
    emit(SP_EV_REG, acc_id, code, expires, reason, NULL);
}

/* Duas contas com o mesmo ramal (ex.: o PBX mudou de IP): o PJSIP desempata pela ordem. Fica com a do
 * servidor que mandou o pedido; sem essa (servidor por nome), com uma que esteja registrada. */
static void on_acc_find_for_incoming(const pjsip_rx_data *rdata, pjsua_acc_id *acc_id)
{
    pjsua_acc_id ids[PJSUA_MAX_ACC], online = PJSUA_INVALID_ID;
    unsigned i, n = PJ_ARRAY_SIZE(ids), same = 0;
    pj_bool_t chosen_online = PJ_FALSE;
    pjsip_uri *uri = (pjsip_uri *)pjsip_uri_get_uri(rdata->msg_info.to->uri);
    pj_str_t user, src = pj_str((char *)rdata->pkt_info.src_name);
    pjsua_acc_id by_domain = PJSUA_INVALID_ID;

    if (!PJSIP_URI_SCHEME_IS_SIP(uri) && !PJSIP_URI_SCHEME_IS_SIPS(uri)) return;
    user = ((pjsip_sip_uri *)uri)->user;
    if (pjsua_enum_accs(ids, &n) != PJ_SUCCESS) return;
    for (i = 0; i < n; ++i) {
        pjsua_acc_info ai;
        char *at, *host_end;
        pj_str_t u, host;
        if (pjsua_acc_get_info(ids[i], &ai) != PJ_SUCCESS) continue;
        at = (char *)pj_strchr(&ai.acc_uri, '@');
        u.ptr = (char *)pj_strchr(&ai.acc_uri, ':');
        if (!at || !u.ptr || u.ptr >= at) continue;
        u.ptr++;
        u.slen = at - u.ptr;
        if (pj_strcmp(&u, &user) != 0) continue;
        same++;
        host.ptr = at + 1;
        for (host_end = host.ptr; host_end < ai.acc_uri.ptr + ai.acc_uri.slen && !strchr(":;>", *host_end); ++host_end) {}
        host.slen = host_end - host.ptr;
        if (by_domain == PJSUA_INVALID_ID && pj_stricmp(&host, &src) == 0) by_domain = ids[i];
        if (ai.status == PJSIP_SC_OK && ai.expires > 0) {
            if (online == PJSUA_INVALID_ID) online = ids[i];
            if (ids[i] == *acc_id) chosen_online = PJ_TRUE;
        }
    }
    if (same < 2) return;
    if (by_domain != PJSUA_INVALID_ID) *acc_id = by_domain;
    else if (!chosen_online && online != PJSUA_INVALID_ID) *acc_id = online;
}

static void on_incoming_call(pjsua_acc_id acc_id, pjsua_call_id call_id, pjsip_rx_data *rdata)
{
    pjsua_call_info ci;
    char remote[256] = "";
    PJ_UNUSED_ARG(rdata);
    if (pjsua_call_get_info(call_id, &ci) == PJ_SUCCESS)
        pjstr_copy(remote, sizeof(remote), &ci.remote_info);
    emit(SP_EV_INCOMING, call_id, acc_id, 0, remote, NULL);
}

static void on_call_state(pjsua_call_id call_id, pjsip_event *e)
{
    pjsua_call_info ci;
    char remote[256] = "", reason[128] = "";
    PJ_UNUSED_ARG(e);
    if (pjsua_call_get_info(call_id, &ci) != PJ_SUCCESS) return;
    pjstr_copy(remote, sizeof(remote), &ci.remote_info);
    pjstr_copy(reason, sizeof(reason), &ci.last_status_text);
    emit(SP_EV_CALL_STATE, call_id, (int)ci.state, (int)ci.last_status, remote, reason);
}

static void on_call_media_state(pjsua_call_id call_id)
{
    pjsua_call_info ci;
    if (pjsua_call_get_info(call_id, &ci) != PJ_SUCCESS) return;
    if (ci.media_status == PJSUA_CALL_MEDIA_ACTIVE)
        connect_call_audio(call_id);
    emit(SP_EV_MEDIA, call_id, (int)ci.media_status, 0, NULL, NULL);
}

static void on_call_transfer_status(pjsua_call_id call_id, int st_code, const pj_str_t *st_text,
                                    pj_bool_t final_, pj_bool_t *p_cont)
{
    char text[128] = "";
    PJ_UNUSED_ARG(p_cont);
    pjstr_copy(text, sizeof(text), st_text);
    emit(SP_EV_XFER, call_id, st_code, final_ ? 1 : 0, text, NULL);
}

static void on_dtmf_digit(pjsua_call_id call_id, int digit)
{
    emit(SP_EV_DTMF, call_id, digit, 0, NULL, NULL);
}

/* re-INVITE recebido com P-Asserted-Identity: o PBX avisa quem está do outro lado agora. */
static void on_call_tsx_state(pjsua_call_id call_id, pjsip_transaction *tsx, pjsip_event *e)
{
    static const pj_str_t PAI = { "P-Asserted-Identity", 19 };
    pjsip_generic_string_hdr *h;
    char who[256] = "";
    if (tsx->role != PJSIP_ROLE_UAS || tsx->state != PJSIP_TSX_STATE_TRYING ||
        pjsip_method_cmp(&tsx->method, pjsip_get_invite_method()) != 0 ||
        e->type != PJSIP_EVENT_TSX_STATE || e->body.tsx_state.type != PJSIP_EVENT_RX_MSG)
        return;
    h = (pjsip_generic_string_hdr *)pjsip_msg_find_hdr_by_name(e->body.tsx_state.src.rdata->msg_info.msg, &PAI, NULL);
    if (!h) return;
    pjstr_copy(who, sizeof(who), &h->hvalue);
    emit(SP_EV_PEER, call_id, 0, 0, who, NULL);
}

/* --------------------------------------------------------------- ciclo de vida */

int sp_init(sp_event_cb cb, void *user_data, int log_level, const char *user_agent)
{
    pjsua_config cfg;
    pjsua_logging_config log_cfg;
    pjsua_media_config media_cfg;
    pj_status_t st;

    if (g_running) return PJ_SUCCESS;

    st = pjsua_create();
    if (st != PJ_SUCCESS) return st;

    g_cb = cb; g_ud = user_data;

    pjsua_config_default(&cfg);
    cfg.max_calls = PJSUA_MAX_CALLS;
    cfg.thread_cnt = 1;
    if (user_agent) cfg.user_agent = pj_str((char *)user_agent);
    cfg.cb.on_reg_state2 = &on_reg_state2;
    cfg.cb.on_transport_state = &on_transport_state;
    cfg.cb.on_incoming_call = &on_incoming_call;
    cfg.cb.on_acc_find_for_incoming = &on_acc_find_for_incoming;
    cfg.cb.on_call_state = &on_call_state;
    cfg.cb.on_call_media_state = &on_call_media_state;
    cfg.cb.on_call_transfer_status = &on_call_transfer_status;
    cfg.cb.on_dtmf_digit = &on_dtmf_digit;
    cfg.cb.on_call_tsx_state = &on_call_tsx_state;

    pjsua_logging_config_default(&log_cfg);
    log_cfg.level = (unsigned)log_level;
    log_cfg.console_level = (unsigned)log_level;
    log_cfg.msg_logging = log_level >= 5 ? PJ_TRUE : PJ_FALSE;
#ifdef __ANDROID__
    log_cfg.cb = &android_log;
#endif

    pjsua_media_config_default(&media_cfg);
    media_cfg.clock_rate = 16000;     /* banda larga; Opus/G.722 sem reamostragem extra */
    media_cfg.snd_clock_rate = 0;     /* = clock_rate */
    media_cfg.channel_count = 1;
    media_cfg.audio_frame_ptime = 20;
    media_cfg.no_vad = PJ_TRUE;       /* VAD corta início de fala */
    media_cfg.ec_tail_len = 200;
    media_cfg.ec_options = PJMEDIA_ECHO_WEBRTC | PJMEDIA_ECHO_USE_NOISE_SUPPRESSOR;
    media_cfg.snd_auto_close_time = 1;/* libera o dispositivo de som fora de chamada */
    media_cfg.thread_cnt = 1;

    st = pjsua_init(&cfg, &log_cfg, &media_cfg);
    if (st == PJ_SUCCESS) st = pins_init();
    if (st == PJ_SUCCESS) st = pjsua_start();
    if (st != PJ_SUCCESS) {
        pjsua_destroy();
        pins_reset();
        g_cb = NULL; g_ud = NULL;
        return st;
    }
    g_running = 1;

    {
        static const struct { const char *id; pj_uint8_t prio; } prio[] = {
            { "opus", 250 }, { "G722", 240 }, { "PCMA", 230 }, { "PCMU", 220 },
        };
        unsigned i;
        for (i = 0; i < PJ_ARRAY_SIZE(prio); ++i) {
            pj_str_t id = pj_str((char *)prio[i].id);
            pjsua_codec_set_priority(&id, prio[i].prio);
        }
    }
    return PJ_SUCCESS;
}

void sp_destroy(void)
{
    if (!g_running) return;
    if (ensure_thread() != PJ_SUCCESS) return;
    pjsua_call_hangup_all();
    g_running = 0;
    pjsua_destroy();
    pins_reset();
    g_tp[0] = g_tp[1] = g_tp[2] = PJSUA_INVALID_ID;
    g_cb = NULL; g_ud = NULL;
}

int sp_is_running(void) { return g_running; }

/* --------------------------------------------------------------- conta */

/* ------------------------------------------------- certificado fixado */

/* SHA-256 (FIPS 180-4) próprio: o mesmo resultado com OpenSSL, mbedTLS ou Apple por baixo. */
static const uint32_t K256[64] = {
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
#define ROR(x, n) (((x) >> (n)) | ((x) << (32 - (n))))
static void sha256_block(uint32_t h[8], const uint8_t *p)
{
    uint32_t w[64], a, b, c, d, e, f, g, k, t1, t2;
    int i;
    for (i = 0; i < 16; i++) w[i] = (uint32_t)p[4*i] << 24 | (uint32_t)p[4*i+1] << 16 | (uint32_t)p[4*i+2] << 8 | p[4*i+3];
    for (i = 16; i < 64; i++)
        w[i] = w[i-16] + (ROR(w[i-15], 7) ^ ROR(w[i-15], 18) ^ (w[i-15] >> 3)) + w[i-7] +
               (ROR(w[i-2], 17) ^ ROR(w[i-2], 19) ^ (w[i-2] >> 10));
    a = h[0]; b = h[1]; c = h[2]; d = h[3]; e = h[4]; f = h[5]; g = h[6]; k = h[7];
    for (i = 0; i < 64; i++) {
        t1 = k + (ROR(e, 6) ^ ROR(e, 11) ^ ROR(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i];
        t2 = (ROR(a, 2) ^ ROR(a, 13) ^ ROR(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
        k = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
}
static void sha256(const uint8_t *d, size_t n, uint8_t out[32])
{
    uint32_t h[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    uint8_t last[128];
    size_t i, rest = n % 64, tail;
    uint64_t bits = (uint64_t)n * 8;
    for (i = 0; i + 64 <= n; i += 64) sha256_block(h, d + i);
    memset(last, 0, sizeof(last));
    memcpy(last, d + n - rest, rest);
    last[rest] = 0x80;
    tail = rest < 56 ? 64 : 128;
    for (i = 0; i < 8; i++) last[tail - 1 - i] = (uint8_t)(bits >> (8 * i));
    sha256_block(h, last);
    if (tail == 128) sha256_block(h, last + 64);
    for (i = 0; i < 32; i++) out[i] = (uint8_t)(h[i / 4] >> (24 - 8 * (i % 4)));
}

/* Servidores com certificado fixado: nome configurado + IPv4 resolvido -> SHA-256 do DER.
 * Conferido quando a conexão TLS sobe (on_transport_state), antes de o PJSIP mandar o REGISTER:
 * o on_verify_cb do PJSIP só existe no backend OpenSSL; assim vale também com mbedTLS (Android) e Apple. */
#define SP_PINS 8
/* bad: a última conexão TLS a ele mostrou outro certificado (o registro que falhar diz isso, e não cai para UDP) */
static struct { char name[64]; char ip[64]; char fp[65]; int bad; } g_pins[SP_PINS];
/* Conexões TLS abertas e o certificado de cada uma. O PJSIP reaproveita a conexão para outra conta do mesmo
 * servidor: uma aberta sem certificado fixado (login manual) não pode servir a uma conta que o fixa (QR).
 * tp só é comparado, nunca acessado por aqui. */
#define SP_TLS_CONNS 32
static struct { const void *tp; char ip[64]; char fp[65]; } g_tls[SP_TLS_CONNS];
static pj_mutex_t *g_pin_lock;

static pj_status_t pins_init(void)
{
    pj_pool_t *pool = pjsua_pool_create("pins", 256, 256);
    return pool ? pj_mutex_create_simple(pool, "pins", &g_pin_lock) : PJ_ENOMEM;
}

/* depois do pjsua_destroy: a trava era de um pool que já não existe */
static void pins_reset(void)
{
    g_pin_lock = NULL;
    memset(g_pins, 0, sizeof(g_pins));
    memset(g_tls, 0, sizeof(g_tls));
}

/* 0 = fixado; PJ_ERESOLVE; SP_ECERT = já há conexão aberta com ele mostrando outro certificado */
static int pin_set(const char *name, const char *fp)
{
    int i, slot = -1, st = PJ_SUCCESS;
    char ip[64] = "";
    pj_str_t n = pj_str((char *)name);
    pj_addrinfo ai;
    unsigned cnt = 1;
    /* o PJSIP conecta no IPv4 do nome; sem resolver não há como casar a conexão: recusa a conta */
    if (pj_getaddrinfo(pj_AF_INET(), &n, &cnt, &ai) != PJ_SUCCESS || cnt == 0) return PJ_ERESOLVE;
    pj_sockaddr_print(&ai.ai_addr, ip, sizeof(ip), 0);
    pj_mutex_lock(g_pin_lock);
    for (i = 0; i < SP_PINS; i++) {
        if (strcmp(g_pins[i].name, name) == 0) { slot = i; break; }
        if (slot < 0 && !g_pins[i].name[0]) slot = i;
    }
    if (slot < 0) slot = 0;
    snprintf(g_pins[slot].name, sizeof(g_pins[slot].name), "%s", name);
    snprintf(g_pins[slot].ip, sizeof(g_pins[slot].ip), "%s", ip);
    snprintf(g_pins[slot].fp, sizeof(g_pins[slot].fp), "%s", fp);
    g_pins[slot].bad = 0;
    for (i = 0; i < SP_TLS_CONNS; i++)
        if (g_tls[i].tp && strcmp(g_tls[i].ip, ip) == 0 && strcmp(g_tls[i].fp, fp) != 0) st = SP_ECERT;
    pj_mutex_unlock(g_pin_lock);
    return st;
}

/* 1 = a conta é de um servidor fixado cujo certificado acabou de não conferir (consome a marca) */
static int pin_failed(pjsua_acc_id acc_id)
{
    pjsua_acc_info ai;
    char host[64];
    const char *at;
    int i, bad = 0;
    if (!g_pin_lock || pjsua_acc_get_info(acc_id, &ai) != PJ_SUCCESS) return 0;
    pjstr_copy(host, sizeof(host), &ai.acc_uri);
    at = strchr(host, '@');
    if (!at) return 0;
    at++;
    pj_mutex_lock(g_pin_lock);
    for (i = 0; i < SP_PINS; i++)
        if (g_pins[i].bad && strcmp(g_pins[i].name, at) == 0) { g_pins[i].bad = 0; bad = 1; }
    pj_mutex_unlock(g_pin_lock);
    return bad;
}

/* SHA-256 (hex) do certificado; "" = ilegível */
static void cert_fp(const pj_ssl_cert_info *ci, char hex[65])
{
    char b64[4096];
    pj_uint8_t der[3072], md[32];
    int i, n = 0, der_len = sizeof(der);
    const pj_str_t *raw;
    pj_str_t in;

    hex[0] = '\0';
    if (!ci || ci->raw.slen <= 0) return;
    raw = &ci->raw;
    for (i = 0; i < raw->slen && n < (int)sizeof(b64) - 1; i++) {
        char ch = raw->ptr[i];
        if (ch == '-') {  /* pula as linhas BEGIN/END */
            while (i < raw->slen && raw->ptr[i] != '\n') i++;
            continue;
        }
        if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '+' || ch == '/' || ch == '=')
            b64[n++] = ch;
    }
    in.ptr = b64;
    in.slen = n;
    if (n == 0 || pj_base64_decode(&in, der, &der_len) != PJ_SUCCESS) return;
    sha256(der, (size_t)der_len, md);
    for (i = 0; i < 32; i++) snprintf(hex + 2 * i, 3, "%02x", md[i]);
}

static void on_transport_state(pjsip_transport *tp, pjsip_transport_state state, const pjsip_transport_state_info *info)
{
    char ip[64], name[64], pin[65] = "", fp[65];
    const pjsip_tls_state_info *tls;
    int i, kept = 0;

    if (!PJSIP_TRANSPORT_IS_SECURE(tp) || tp->dir != PJSIP_TP_DIR_OUTGOING || !g_pin_lock) return;
    if (state != PJSIP_TP_STATE_CONNECTED) {  /* caiu ou está saindo: o PJSIP não a reaproveita mais */
        pj_mutex_lock(g_pin_lock);
        for (i = 0; i < SP_TLS_CONNS; i++)
            if (g_tls[i].tp == tp) g_tls[i].tp = NULL;
        pj_mutex_unlock(g_pin_lock);
        return;
    }
    tls = info ? (const pjsip_tls_state_info *)info->ext_info : NULL;
    cert_fp(tls && tls->ssl_sock_info ? tls->ssl_sock_info->remote_cert_info : NULL, fp);
    pj_sockaddr_print(&tp->key.rem_addr, ip, sizeof(ip), 0);
    pjstr_copy(name, sizeof(name), &tp->remote_name.host);
    pj_mutex_lock(g_pin_lock);
    for (i = 0; i < SP_PINS; i++)
        if (g_pins[i].name[0] && (strcmp(g_pins[i].ip, ip) == 0 || strcmp(g_pins[i].name, name) == 0))
            snprintf(pin, sizeof(pin), "%s", g_pins[i].fp);
    if (!pin[0] || strcmp(fp, pin) == 0)
        for (i = 0; i < SP_TLS_CONNS && !kept; i++)
            if (!g_tls[i].tp) {
                g_tls[i].tp = tp;
                snprintf(g_tls[i].ip, sizeof(g_tls[i].ip), "%s", ip);
                snprintf(g_tls[i].fp, sizeof(g_tls[i].fp), "%s", fp);
                kept = 1;
            }
    pj_mutex_unlock(g_pin_lock);
    if (kept) return;
    if (!pin[0] || strcmp(fp, pin) == 0) {  /* sem lugar para lembrar dela: não dá para garantir a conferência */
        pjsip_transport_shutdown(tp);
        return;
    }
    /* fecha antes de qualquer mensagem sair: o REGISTER pendente falha e a conta mostra erro */
    PJ_LOG(2, ("sp_shim", "TLS: certificado de %s não é o fixado; conexão recusada", ip));
    pj_mutex_lock(g_pin_lock);
    for (i = 0; i < SP_PINS; i++)
        if (g_pins[i].name[0] && (strcmp(g_pins[i].ip, ip) == 0 || strcmp(g_pins[i].name, name) == 0)) g_pins[i].bad = 1;
    pj_mutex_unlock(g_pin_lock);
    pjsip_transport_shutdown(tp);
}

static int get_transport(int kind, pjsua_transport_id *out)
{
    static const pjsip_transport_type_e types[3] = {
        PJSIP_TRANSPORT_UDP, PJSIP_TRANSPORT_TCP, PJSIP_TRANSPORT_TLS
    };
    pjsua_transport_config tp_cfg;
    pj_status_t st;
    if (kind < 0 || kind > 2) return PJ_EINVAL;
    if (g_tp[kind] != PJSUA_INVALID_ID) { *out = g_tp[kind]; return PJ_SUCCESS; }
    pjsua_transport_config_default(&tp_cfg);
    tp_cfg.port = 0;
    st = pjsua_transport_create(types[kind], &tp_cfg, &g_tp[kind]);
    if (st == PJ_SUCCESS) *out = g_tp[kind];
    return st;
}

int sp_account_add(const sp_account_cfg *c, int *acc_id)
{
    static const char *tp_param[3] = { "", ";transport=tcp", ";transport=tls" };
    char id[256], reg[256], proxy[256], port[16] = "";
    pjsua_acc_config acc;
    pjsua_transport_id tp;
    pjsua_acc_id aid;
    pj_status_t st;
    int default_port;

    ENSURE();
    if (!c || !c->username || !c->domain || !acc_id) return PJ_EINVAL;
    st = get_transport(c->transport, &tp);
    if (st != PJ_SUCCESS) return st;

    default_port = c->transport == SP_TP_TLS ? 5061 : 5060;
    if (c->transport == SP_TP_TLS && c->tls_fp && c->tls_fp[0] && (st = pin_set(c->domain, c->tls_fp)) != PJ_SUCCESS) return st;
    if (c->port > 0 && c->port != default_port) snprintf(port, sizeof(port), ":%d", c->port);

    snprintf(id, sizeof(id), "sip:%s@%s", c->username, c->domain);
    snprintf(reg, sizeof(reg), "sip:%s%s%s", c->domain, port, tp_param[c->transport]);
    snprintf(proxy, sizeof(proxy), "sip:%s%s%s;lr", c->domain, port, tp_param[c->transport]);

    if (c->stun && c->stun[0]) {
        pj_str_t srv = pj_str((char *)c->stun);
        pjsua_update_stun_servers(1, &srv, PJ_FALSE);
    }

    pjsua_acc_config_default(&acc);
    acc.id = pj_str(id);
    acc.reg_uri = pj_str(reg);
    acc.proxy_cnt = 1;
    acc.proxy[0] = pj_str(proxy);
    acc.transport_id = tp;
    acc.reg_timeout = c->reg_timeout > 0 ? (unsigned)c->reg_timeout : 300;
    acc.reg_retry_interval = 30;
    acc.reg_first_retry_interval = 5;
    acc.register_on_acc_add = PJ_TRUE;

    acc.cred_count = 1;
    acc.cred_info[0].realm = pj_str("*");
    acc.cred_info[0].scheme = pj_str("digest");
    acc.cred_info[0].username = pj_str((char *)(c->auth_user && c->auth_user[0] ? c->auth_user : c->username));
    acc.cred_info[0].data_type = PJSIP_CRED_DATA_PLAIN_PASSWD;
    acc.cred_info[0].data = pj_str((char *)(c->password ? c->password : ""));

    acc.use_srtp = c->srtp == 2 ? PJMEDIA_SRTP_MANDATORY : c->srtp == 1 ? PJMEDIA_SRTP_OPTIONAL : PJMEDIA_SRTP_DISABLED;
    acc.srtp_secure_signaling = 0;

    st = pjsua_acc_add(&acc, PJ_TRUE, &aid); /* pjsua copia a config */
    if (st == PJ_SUCCESS) *acc_id = aid;
    return st;
}

int sp_account_del(int acc_id) { ENSURE(); return pjsua_acc_del(acc_id); }

int sp_account_set_registration(int acc_id, int renew)
{
    ENSURE();
    return pjsua_acc_set_registration(acc_id, renew ? PJ_TRUE : PJ_FALSE);
}

/* --------------------------------------------------------------- chamadas */

int sp_call_make(int acc_id, const char *uri, int *call_id)
{
    pj_str_t dst;
    pjsua_call_id cid = PJSUA_INVALID_ID;
    pj_status_t st;
    ENSURE();
    dst = pj_str((char *)uri);
    st = pjsua_call_make_call(acc_id, &dst, NULL, NULL, NULL, &cid);
    if (call_id) *call_id = cid;
    return st;
}

int sp_call_answer(int call_id, int code) { ENSURE(); return pjsua_call_answer(call_id, (unsigned)code, NULL, NULL); }
int sp_call_hangup(int call_id, int code) { ENSURE(); return pjsua_call_hangup(call_id, (unsigned)code, NULL, NULL); }

int sp_call_dtmf(int call_id, const char *digits)
{
    pj_str_t d;
    ENSURE();
    d = pj_str((char *)digits);
    return pjsua_call_dial_dtmf(call_id, &d);
}

int sp_call_xfer(int call_id, const char *uri)
{
    pj_str_t dst;
    ENSURE();
    dst = pj_str((char *)uri);
    return pjsua_call_xfer(call_id, &dst, NULL);
}

int sp_call_xfer_replaces(int call_id, int dest_call_id)
{
    ENSURE();
    return pjsua_call_xfer_replaces(call_id, dest_call_id, PJSUA_XFER_NO_REQUIRE_REPLACES, NULL);
}

int sp_call_hold(int call_id)   { ENSURE(); return pjsua_call_set_hold(call_id, NULL); }
int sp_call_unhold(int call_id) { ENSURE(); return pjsua_call_reinvite(call_id, PJSUA_CALL_UNHOLD, NULL); }

/* --------------------------------------------------------------- dispositivos */

int sp_aud_dev_count(void)
{
    if (ensure_thread() != PJ_SUCCESS) return 0;
    return (int)pjmedia_aud_dev_count();
}

int sp_aud_dev_info(int index, char *name, int name_len, int *input_count, int *output_count)
{
    pjmedia_aud_dev_info info;
    pj_status_t st;
    ENSURE();
    st = pjmedia_aud_dev_get_info(index, &info);
    if (st != PJ_SUCCESS) return st;
    if (name && name_len > 0) snprintf(name, (size_t)name_len, "%s", info.name);
    if (input_count) *input_count = (int)info.input_count;
    if (output_count) *output_count = (int)info.output_count;
    return PJ_SUCCESS;
}

int sp_set_snd_dev(int capture, int playback) { ENSURE(); return pjsua_set_snd_dev(capture, playback); }
int sp_get_snd_dev(int *capture, int *playback) { ENSURE(); return pjsua_get_snd_dev(capture, playback); }

/* --------------------------------------------------------------- rede */

int sp_handle_ip_change(void)
{
    pjsua_ip_change_param p;
    ENSURE();
    pjsua_ip_change_param_default(&p);
    p.restart_listener = PJ_TRUE;
    p.restart_lis_delay = 100;
    return pjsua_handle_ip_change(&p);
}

int sp_set_null_snd(void) { ENSURE(); return pjsua_set_null_snd_dev(); }

void sp_strerror(int status, char *buf, int len)
{
    pj_str_t s;
    if (!buf || len <= 0) return;
    if (status == SP_ECERT) { snprintf(buf, (size_t)len, "certificado do servidor não confere"); return; }
    s = pj_strerror(status, buf, (pj_size_t)len);
    if (s.slen < len) buf[s.slen] = '\0'; else buf[len - 1] = '\0';
}
