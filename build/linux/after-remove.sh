#!/bin/bash
# Sürüm yükseltmede de çağrılır; temizlik yalnızca gerçek kaldırmada yapılır.
case "$1" in
    remove|purge) ;;
    *) exit 0 ;;
esac

rm -f /usr/bin/kobichat
rm -f /etc/systemd/system/timers.target.wants/kobichat-guncelle.timer
rm -f /etc/systemd/system/graphical.target.wants/kobichat-guncelle-uygula.service
rm -rf /var/lib/kobichat
if [ -d /run/systemd/system ]; then
    systemctl stop kobichat-guncelle.timer 2>/dev/null || true
    systemctl daemon-reload || true
fi
exit 0
