#!/bin/sh
# Lance Contrechamp. Sur une machine Intel dont le pilote vidéo est livré sans H.264 (Fedora) ou absent, celui de l'application prend le relais. Rien n'est installé ; CONTRECHAMP_PILOTE=non s'en passe.
D=$(dirname "$(readlink -f "$0")"); P="$D/resources/pilote"
if [ -z "$LIBVA_DRIVERS_PATH$LIBVA_DRIVER_NAME" ] && [ "$CONTRECHAMP_PILOTE" != non ] && [ -f "$P/iHD_drv_video.so" ] && cat /sys/class/drm/renderD*/device/vendor 2>/dev/null | grep -q 0x8086; then
  full=
  for f in /usr/lib64/dri-nonfree /usr/lib64/dri-freeworld /usr/lib64/dri /usr/lib/x86_64-linux-gnu/dri /usr/lib/dri; do
    if [ -f "$f/iHD_drv_video.so" ]; then grep -qa intel-media-driver-free "$f/iHD_drv_video.so" || full=1; break; fi
  done
  if [ -z "$full" ]; then export LIBVA_DRIVERS_PATH="$P:/usr/lib64/dri:/usr/lib/x86_64-linux-gnu/dri:/usr/lib/dri" LD_LIBRARY_PATH="$P${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"; fi
fi
exec "$D/contrechamp.bin" "$@"
