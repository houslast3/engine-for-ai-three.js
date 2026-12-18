#!/usr/bin/env bash
# Baixa e compila libmp3lame ESTÁTICA com -fPIC em rust/vendor/lame.
# Só é necessário para exportar MP3 nativamente pelo CLI (sem ffmpeg).
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX="$HERE/vendor/lame"
mkdir -p "$HERE/vendor/tmp" && cd "$HERE/vendor/tmp"
if [ ! -f lame-3.100.tar.gz ]; then
  curl -sL -o lame-3.100.tar.gz "https://downloads.sourceforge.net/project/lame/lame/3.100/lame-3.100.tar.gz"
fi
rm -rf lame-3.100 && tar xzf lame-3.100.tar.gz
cd lame-3.100
CFLAGS="-fPIC -O2" ./configure --prefix="$PREFIX" --disable-shared --enable-static --disable-frontend >/dev/null
make -j"$(nproc 2>/dev/null || echo 2)" >/dev/null
make install >/dev/null
cd "$HERE" && rm -rf vendor/tmp
echo "libmp3lame instalada em $PREFIX (recompile: cargo build --release)"
