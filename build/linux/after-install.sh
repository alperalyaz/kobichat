#!/bin/bash
ln -sf /opt/KobiChat/kobichat /usr/bin/kobichat

# Ubuntu 24.04+ AppArmor, yetkisiz kullanıcı ad alanlarını kısıtlar; Chromium
# korumalı alanı ancak SUID yardımcıyla çalışır.
chown root:root /opt/KobiChat/chrome-sandbox
chmod 4755 /opt/KobiChat/chrome-sandbox

if [ -d /run/systemd/system ]; then
    systemctl daemon-reload || true
    systemctl enable kobichat-guncelle.timer kobichat-guncelle-uygula.service || true
    systemctl start --no-block kobichat-guncelle.timer || true
fi

update-desktop-database /usr/share/applications 2>/dev/null || true
gtk-update-icon-cache -q /usr/share/icons/hicolor 2>/dev/null || true
exit 0
