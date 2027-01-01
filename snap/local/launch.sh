#!/bin/sh
# Saat yanındaki simgenin resmi geçici klasöre yazılır; snap'in kendi /tmp klasörünü masaüstü göremez.
[ -d "$XDG_RUNTIME_DIR" ] && export TMPDIR="$XDG_RUNTIME_DIR"
exec "$SNAP/app/kobichat" --no-sandbox --ozone-platform=x11 "$@"
