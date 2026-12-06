#!/usr/bin/env bash
# Compila PJSIP (estático, só áudio) + Opus (+ mbedTLS no Android) para um alvo Rust.
#
# Uso: scripts/build-pjsip.sh <alvo>
#   alvos: x86_64-unknown-linux-gnu | aarch64-unknown-linux-gnu
#          aarch64-linux-android | x86_64-linux-android | armv7-linux-androideabi
#          aarch64-apple-darwin | x86_64-apple-darwin
#          aarch64-apple-ios | aarch64-apple-ios-sim
#
# Saída: native/out/<alvo>/{include,lib,lib/pkgconfig/libpjproject.pc}
# O build.rs do src-tauri lê esse prefixo (ou PJSIP_PREFIX).
set -euo pipefail

TARGET="${1:?informe o alvo Rust (ex.: x86_64-unknown-linux-gnu)}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEPS="$ROOT/native/deps/src"
WORK="$ROOT/native/build/$TARGET"
PREFIX="$ROOT/native/out/$TARGET"
JOBS="${JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || sysctl -n hw.ncpu)}"
ANDROID_API="${ANDROID_API:-24}"
MIN_IOS="${MIN_IOS:-14.0}"
MIN_MACOS="${MIN_MACOS:-11.0}"

PJ_VER=2.18
OPUS_VER=1.5.2
MBEDTLS_VER=3.6.2

mkdir -p "$DEPS" "$WORK" "$PREFIX"

fetch() { # url arquivo
  [ -f "$DEPS/$2" ] && return 0
  curl -fL --retry 3 -o "$DEPS/$2.part" "$1"
  mv -f "$DEPS/$2.part" "$DEPS/$2"
}
fetch "https://github.com/pjsip/pjproject/archive/refs/tags/$PJ_VER.tar.gz" "pjproject-$PJ_VER.tar.gz"
fetch "https://downloads.xiph.org/releases/opus/opus-$OPUS_VER.tar.gz" "opus-$OPUS_VER.tar.gz"

# ---------------------------------------------------------------- toolchain
CMAKE_ARGS=(-DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$PREFIX" -DCMAKE_POSITION_INDEPENDENT_CODE=ON -DBUILD_SHARED_LIBS=OFF -DCMAKE_INSTALL_LIBDIR=lib -G Ninja)
case "$TARGET" in
  *-linux-android*)
    NDK="${ANDROID_NDK_ROOT:-${ANDROID_NDK_HOME:-$(ls -d "${ANDROID_HOME:-$HOME/Android/Sdk}"/ndk/* | sort -V | tail -1)}}"
    export ANDROID_NDK_ROOT="$NDK"
    case "$TARGET" in
      aarch64-*) ABI=arm64-v8a ;;
      x86_64-*)  ABI=x86_64 ;;
      armv7-*)   ABI=armeabi-v7a ;;
    esac
    CMAKE_ARGS+=(-DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" -DANDROID_ABI="$ABI" -DANDROID_PLATFORM="android-$ANDROID_API")
    ;;
  *-apple-ios*)
    SDK=iphoneos; [ "$TARGET" = aarch64-apple-ios-sim ] && SDK=iphonesimulator
    SYSROOT="$(xcrun --sdk $SDK --show-sdk-path)"
    CMAKE_ARGS+=(-DCMAKE_SYSTEM_NAME=iOS -DCMAKE_OSX_SYSROOT="$SYSROOT" -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET="$MIN_IOS")
    ;;
  *-apple-darwin)
    ARCH=arm64; [ "$TARGET" = x86_64-apple-darwin ] && ARCH=x86_64
    CMAKE_ARGS+=(-DCMAKE_OSX_ARCHITECTURES=$ARCH -DCMAKE_OSX_DEPLOYMENT_TARGET="$MIN_MACOS")
    ;;
esac

# ---------------------------------------------------------------- opus
if [ ! -f "$PREFIX/lib/libopus.a" ]; then
  rm -rf "$WORK/opus" && mkdir -p "$WORK/opus" && tar -xzf "$DEPS/opus-$OPUS_VER.tar.gz" -C "$WORK/opus" --strip-components=1
  cmake -S "$WORK/opus" -B "$WORK/opus/_b" "${CMAKE_ARGS[@]}" -DOPUS_BUILD_PROGRAMS=OFF -DOPUS_BUILD_TESTING=OFF \
    -DOPUS_INSTALL_PKG_CONFIG_MODULE=ON -DOPUS_INSTALL_CMAKE_CONFIG_MODULE=OFF
  cmake --build "$WORK/opus/_b" -j "$JOBS" && cmake --install "$WORK/opus/_b"
fi

# ---------------------------------------------------------------- TLS
SSL_OPT=()
case "$TARGET" in
  *-linux-gnu)  SSL_OPT=() ;;                       # OpenSSL do sistema (autodetect)
  *-apple-*)    SSL_OPT=() ;;                       # Network.framework (autodetect)
  *-linux-android*)
    fetch "https://github.com/Mbed-TLS/mbedtls/releases/download/mbedtls-$MBEDTLS_VER/mbedtls-$MBEDTLS_VER.tar.bz2" "mbedtls-$MBEDTLS_VER.tar.bz2"
    # .pc com outro prefixo (projeto movido de pasta) faz o configure do PJSIP desligar o TLS: recompila
    if [ ! -f "$PREFIX/lib/libmbedtls.a" ] || ! grep -qx "prefix=$PREFIX" "$PREFIX/lib/pkgconfig/mbedtls.pc"; then
      rm -rf "$WORK/mbedtls" && mkdir -p "$WORK/mbedtls" && tar -xjf "$DEPS/mbedtls-$MBEDTLS_VER.tar.bz2" -C "$WORK/mbedtls" --strip-components=1
      cmake -S "$WORK/mbedtls" -B "$WORK/mbedtls/_b" "${CMAKE_ARGS[@]}" -DENABLE_TESTING=OFF -DENABLE_PROGRAMS=OFF
      cmake --build "$WORK/mbedtls/_b" -j "$JOBS" && cmake --install "$WORK/mbedtls/_b"
    fi
    SSL_OPT=(--with-mbedtls="$PREFIX")
    ;;
esac

# ---------------------------------------------------------------- pjproject
PJ="$WORK/pjproject"
# Headers/libs pj* de uma build anterior no prefixo teriam precedência sobre a árvore nova
# (o prefixo entra no -I por causa do Opus/mbedTLS): remove antes de compilar.
rm -rf "$PREFIX"/include/pj* "$PREFIX"/include/pjsua* "$PREFIX"/include/pjsip* "$PREFIX"/include/pjmedia* "$PREFIX"/include/pjnath* "$PREFIX"/include/pjlib* "$PREFIX"/lib/libpj* "$PREFIX"/lib/libsrtp* "$PREFIX"/lib/libwebrtc* "$PREFIX"/lib/libresample*
rm -rf "$PJ" && mkdir -p "$PJ" && tar -xzf "$DEPS/pjproject-$PJ_VER.tar.gz" -C "$PJ" --strip-components=1

PLATFORM_DEF=""
case "$TARGET" in
  *-linux-android*) PLATFORM_DEF="#define PJ_CONFIG_ANDROID 1" ;;
  *-apple-ios*)     PLATFORM_DEF="#define PJ_CONFIG_IPHONE 1" ;;
esac
{ echo "/* Echo softphone: perfil enxuto, só voz. Gerado por build-pjsip.sh */"
  echo "$PLATFORM_DEF"
  echo "#include <pj/config_site_sample.h>"
} > "$PJ/pjlib/include/pj/config_site.h"
cat >> "$PJ/pjlib/include/pj/config_site.h" <<'EOF'

#undef PJMEDIA_HAS_VIDEO
#define PJMEDIA_HAS_VIDEO                 0
#undef PJMEDIA_HAS_SRTP
#define PJMEDIA_HAS_SRTP                  1
#undef PJMEDIA_HAS_SPEEX_AEC
#define PJMEDIA_HAS_SPEEX_AEC             0   /* usamos o AEC WebRTC */
#undef PJSUA_MAX_CALLS
#define PJSUA_MAX_CALLS                   4
#undef PJSUA_MAX_ACC
#define PJSUA_MAX_ACC                     32
#undef PJSUA_MAX_PLAYERS
#define PJSUA_MAX_PLAYERS                 2
#undef PJSUA_MAX_RECORDERS
#define PJSUA_MAX_RECORDERS               0
#undef PJSUA_MAX_CONF_PORTS
#define PJSUA_MAX_CONF_PORTS              (PJSUA_MAX_CALLS + 4)
#undef PJ_IOQUEUE_MAX_HANDLES
#define PJ_IOQUEUE_MAX_HANDLES            64
#undef PJMEDIA_SDP_NEG_PREFER_REMOTE_CODEC_ORDER
#define PJMEDIA_SDP_NEG_PREFER_REMOTE_CODEC_ORDER 0
#undef PJMEDIA_CODEC_OPUS_DEFAULT_SAMPLE_RATE
#define PJMEDIA_CODEC_OPUS_DEFAULT_SAMPLE_RATE    16000
#undef PJMEDIA_CODEC_OPUS_DEFAULT_CBR
#define PJMEDIA_CODEC_OPUS_DEFAULT_CBR            0
#undef PJMEDIA_CODEC_OPUS_DEFAULT_COMPLEXITY
#define PJMEDIA_CODEC_OPUS_DEFAULT_COMPLEXITY     5
#undef PJ_LOG_MAX_LEVEL
#define PJ_LOG_MAX_LEVEL                  4
EOF
if [ -n "${ABI:-}" ]; then
  cat >> "$PJ/pjlib/include/pj/config_site.h" <<'EOF'
/* Android: OpenSL ES nativo (o backend JNI exige JNI_OnLoad, que fica oculto na .so do Rust)
 * e ponto flutuante ligado (o sample desliga por legado ARMv5). */
#undef PJ_HAS_FLOATING_POINT
#define PJ_HAS_FLOATING_POINT             1
#undef PJMEDIA_AUDIO_DEV_HAS_OPENSL
#define PJMEDIA_AUDIO_DEV_HAS_OPENSL      1
#undef PJMEDIA_AUDIO_DEV_HAS_ANDROID_JNI
#define PJMEDIA_AUDIO_DEV_HAS_ANDROID_JNI 0
#undef PJSUA_DEFAULT_CODEC_QUALITY
#define PJSUA_DEFAULT_CODEC_QUALITY       6
#undef PJ_JNI_HAS_JNI_ONLOAD
#define PJ_JNI_HAS_JNI_ONLOAD             0
EOF
fi

COMMON_OPTS=(--prefix="$PREFIX" --disable-video --disable-pjsua2 --disable-shared
  --disable-sdl --disable-ffmpeg --disable-v4l2 --disable-openh264 --disable-vpx --disable-libyuv
  --disable-speex-aec --disable-gsm-codec --disable-ilbc-codec --disable-speex-codec --disable-l16-codec --disable-g7221-codec
  --disable-silk --disable-bcg729 --disable-lyra --disable-opencore-amr --disable-upnp
  --disable-android-mediacodec --with-opus="$PREFIX" "${SSL_OPT[@]}")

cd "$PJ"
export CFLAGS="${CFLAGS:-} -O2 -fPIC -DNDEBUG"
case "$TARGET" in
  *-linux-gnu)
    ./configure "${COMMON_OPTS[@]}" --enable-epoll ;;
  *-linux-android*)
    TARGET_ABI="$ABI" APP_PLATFORM="android-$ANDROID_API" ./configure-android --use-ndk-cflags "${COMMON_OPTS[@]}" ;;
  *-apple-ios*)
    if [ "$TARGET" = aarch64-apple-ios-sim ]; then
      export DEVPATH="$(xcode-select -p)/Platforms/iPhoneSimulator.platform/Developer"
      export CFLAGS="$CFLAGS -target arm64-apple-ios$MIN_IOS-simulator"
      export LDFLAGS="-target arm64-apple-ios$MIN_IOS-simulator"
    fi
    ARCH="-arch arm64" MIN_IOS="-miphoneos-version-min=$MIN_IOS" ./configure-iphone "${COMMON_OPTS[@]}" ;;
  *-apple-darwin)
    export CFLAGS="$CFLAGS -arch $ARCH -mmacosx-version-min=$MIN_MACOS"
    export LDFLAGS="-arch $ARCH -mmacosx-version-min=$MIN_MACOS"
    HOST=aarch64-apple-darwin; [ "$ARCH" = x86_64 ] && HOST=x86_64-apple-darwin
    ./configure --host="$HOST" "${COMMON_OPTS[@]}" --enable-kqueue ;;
  *) echo "alvo não suportado: $TARGET" >&2; exit 2 ;;
esac

if [ -n "${ABI:-}" ]; then
  # guid_android.c gera UUID via JNI (precisa da JavaVM do JNI_OnLoad, oculto na .so do Rust):
  # sem isso o Call-ID sai vazio e o servidor descarta. Usa o gerador nativo do pjlib.
  sed -i.bak 's/guid_android\.o/guid_simple.o/' pjlib/build/os-auto.mak
  grep -q guid_simple.o pjlib/build/os-auto.mak
fi
# Sem TLS o configure segue calado (já aconteceu com o mbedTLS num caminho antigo): falha alto.
grep -q "^#define PJ_HAS_SSL_SOCK 1" pjlib/include/pj/compat/os_auto.h || { echo "PJSIP configurado sem TLS: ver config.log" >&2; exit 1; }
# Backend mbedTLS (Android): entrega o certificado do servidor em PEM, como o OpenSSL já faz.
# O shim (sp_shim.c) precisa dele para conferir a impressão digital fixada pelo QR do PBX32.
MBED_SSL=pjlib/src/pj/ssl_sock_mbedtls.c
if [ -f "$MBED_SSL" ] && ! grep -q "echo: raw PEM" "$MBED_SSL"; then
  python3 - "$MBED_SSL" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
anchor = "    ci->version = crt->version;\n"
assert s.count(anchor) == 1, "ssl_sock_mbedtls.c mudou: revisar o patch do Echo"
s = s.replace(anchor, anchor + """
    /* echo: raw PEM do certificado (o backend OpenSSL preenche; o app fixa a impressão digital) */
    {
        unsigned char pem[4096];
        size_t olen = 0;
        if (mbedtls_pem_write_buffer("-----BEGIN CERTIFICATE-----\\n", "-----END CERTIFICATE-----\\n",
                                     crt->raw.p, crt->raw.len, pem, sizeof(pem), &olen) == 0)
            pj_strdup2(pool, &ci->raw, (char *)pem);
    }
""")
inc = '#include "mbedtls/ssl.h"\n'
assert s.count(inc) == 1, "ssl_sock_mbedtls.c mudou: revisar o patch do Echo"
s = s.replace(inc, inc + '#include "mbedtls/pem.h"\n')
open(p, "w").write(s)
PY
fi
make dep >/dev/null
make -j "$JOBS" lib
make install
if [ -n "${ABI:-}" ]; then
  # runtime C++ estático do NDK junto do prefixo (evita pôr o sysroot inteiro no link)
  NDK_TRIPLE="$TARGET"; [ "$ABI" = armeabi-v7a ] && NDK_TRIPLE=arm-linux-androideabi
  NDK_LIB="$(ls -d "$NDK"/toolchains/llvm/prebuilt/*/sysroot/usr/lib/"$NDK_TRIPLE" | head -1)"
  cp -f "$NDK_LIB/libc++_static.a" "$NDK_LIB/libc++abi.a" "$PREFIX/lib/"
fi
echo "PJSIP pronto em $PREFIX"
