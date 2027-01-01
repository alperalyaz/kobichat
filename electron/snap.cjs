const fs = require("fs");
const path = require("path");

/** SNAP tek başına yetmez: başka bir snap'in terminalinden açılan .deb de onu miras alır. */
const isSnap = process.platform === "linux" && process.env.SNAP_NAME === "kobichat";

/** snapd SNAP_USER_DATA'yı her güncellemede kopyalar, geri almada eskisine döner; mesajlar ortak alanda durur. */
function serverDataDir(userDataPath) {
  return path.join(isSnap ? process.env.SNAP_USER_COMMON : userDataPath, "server-data");
}

/** snapd oturum açılışında bu dosyayı arar; adı snapcraft.yaml'daki `autostart` ile aynı olmalı. */
function applySnapAutostart(enabled) {
  if (!isSnap) return;
  const file = path.join(process.env.SNAP_USER_DATA, ".config", "autostart", "kobichat.desktop");
  /** .deb de kuruluysa o zaten açılır; ikisi birden açılırsa kişi listede iki kez görünür. */
  const debStartsItself = fs.existsSync("/etc/xdg/autostart/kobichat.desktop");
  try {
    if (!enabled || debStartsItself) {
      fs.rmSync(file, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "[Desktop Entry]\nType=Application\nName=KobiChat\nExec=kobichat\nTerminal=false\n");
  } catch (e) {
    console.error("Otomatik açılış ayarlanamadı:", e?.message || e);
  }
}

/**
 * Chromium GNOME'da simgenin resmini geçici dosyaya yazar: masaüstü snap'in /tmp klasörünü göremez, Ubuntu'nun
 * simge eklentisi de açılışta erken gelen dosya bilgisinde takılır; ikisinde de yerine üç nokta çıkar.
 * Masaüstü adı "Unity" iken resim dosyasız gönderilir; ad yalnızca simge oluşturulurken değişir.
 */
function createSnapTray(create) {
  const desktop = process.env.XDG_CURRENT_DESKTOP;
  process.env.XDG_CURRENT_DESKTOP = "Unity";
  try {
    return create();
  } finally {
    if (desktop === undefined) delete process.env.XDG_CURRENT_DESKTOP;
    else process.env.XDG_CURRENT_DESKTOP = desktop;
  }
}

module.exports = { isSnap, serverDataDir, applySnapAutostart, createSnapTray };
