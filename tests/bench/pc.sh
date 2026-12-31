#!/bin/sh
# Mesure une branche sur un vrai PC Linux, sans rien installer : sh pc.sh <branche> [parties]. Tout va dans un seul dossier de /var/tmp, dont le nom est affiché et qu'on efface ensuite.
set -e
B=${1:-main}; P=$2; D=${DOSSIER:-/var/tmp/contrechamp-mesure}; mkdir -p "$D"; cd "$D"; echo "dossier : $D"
[ "$(df -Pk "$D" | awk 'NR==2{print $4}')" -gt 4000000 ] || { echo "moins de 4 Go libres : arrêt"; exit 1; }
if ! command -v npm >/dev/null; then [ -d node ] || { V=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/ | grep -o 'node-v[0-9.]*-linux-x64.tar.xz' | head -1); curl -fsSL "https://nodejs.org/dist/latest-v22.x/$V" | tar xJ; mv node-v* node; }; PATH="$D/node/bin:$PATH"; export PATH; fi
mkdir -p "$D/tmp"; export TMPDIR="$D/tmp"; export npm_config_cache="$D/npm" electron_config_cache="$D/electron" PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
[ -d code ] || git clone -q --depth 1 -b "$B" https://github.com/Thomasmoresutopia/Blinkvideoediting.git code
cd code; git fetch -q --depth 1 origin "$B"; git checkout -q FETCH_HEAD; git log -1 --format='version : %h %s'
[ -d node_modules ] || npm ci --no-audit --no-fund --loglevel=error; [ -x node_modules/electron/dist/electron ] || node node_modules/electron/install.js; npm run build >"$D/construction.txt" 2>&1; [ -x build/ffmpeg/linux-x64/ffmpeg ] || node build/ffmpeg.mjs
F=build/ffmpeg/linux-x64/ffmpeg; R="$D/rushes"
if [ ! -d "$R" ]; then mkdir -p "$R.en-cours"; for v in "un 1920x1080 0 20M" "deux 1920x1080 60 20M" "trois-4k 3840x2160 120 60M"; do set -- $v; nice "$F" -v error -f lavfi -i "gradients=s=$2:r=25:d=14:speed=0.02:n=5:seed=$3,noise=alls=4:allf=t,drawbox=x=mod(t*300\,iw):y=ih/3:w=iw/9:h=ih/5:color=orange:t=fill" -f lavfi -i "sine=f=$((220 + $3)):r=48000:d=14" -c:v libx264 -preset veryfast -b:v $4 -maxrate $4 -bufsize $4 -pix_fmt yuv420p -c:a aac -shortest "$R.en-cours/$1.mp4"; done; mv "$R.en-cours" "$R"; fi
cd "$D/code"; node tests/bench/pc.mjs . "$R" "$D/mesure-$(git rev-parse --short HEAD).json" "$P"
echo "fini ; pour tout effacer : rm -r $D"
