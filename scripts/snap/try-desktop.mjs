/**
 * Snap'i gerçek GNOME oturumunda (Wayland) dener: tepsi simgesi, ses, oturum açılışında başlama.
 * GitHub'ın Ubuntu makinesinde çalışır (snap-desktop.yml); fare ve klavye GNOME'un sanal aygıtlarıdır.
 *   node scripts/snap/try-desktop.mjs kullanim|acilis|simge      Ortam: OUT = çıktı klasörü.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { io } from "socket.io-client";

const { OUT, USER, HOME } = process.env;
const part = process.argv[2];
const uid = process.getuid();
const bus = `/run/user/${uid}/bus`;
const env = { ...process.env, XDG_RUNTIME_DIR: `/run/user/${uid}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=${bus}` };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
let shots = 0;

function log(line) {
  console.log(line);
  fs.appendFileSync(`${OUT}/sonuc.txt`, `${line}\n`);
}
function check(name, ok, detail = "") {
  log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${detail}`}`);
  if (!ok) failed = 1;
  return ok;
}
const sh = (cmd, args) => execFileSync(cmd, args, { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000 }).trim();
const quiet = (cmd, args) => {
  try {
    return sh(cmd, args);
  } catch (e) {
    return String(e.stdout || "");
  }
};
async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = undefined;
      until.error = e.message;
    }
    await wait(400);
  }
  return last;
}

/** GNOME Shell'in içinde JavaScript çalıştırır; yalnızca --unsafe-mode ile açık. */
function shell(body) {
  const code = `(async () => { ${body} })()`;
  const out = JSON.parse(sh("busctl", ["--user", "--json=short", "call", "org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell", "Eval", "s", code]));
  const [ok, value] = out.data;
  if (!ok) throw new Error(`GNOME: ${value}`);
  return value ? JSON.parse(value) : undefined;
}
function shot(name) {
  const file = `${OUT}/${String(++shots).padStart(2, "0")}-${name}.png`;
  quiet("busctl", ["--user", "call", "org.gnome.Shell.Screenshot", "/org/gnome/Shell/Screenshot", "org.gnome.Shell.Screenshot", "Screenshot", "bbs", "true", "false", file]);
}
const DEVICES = `
  const { default: Clutter } = await import("gi://Clutter");
  const seat = Clutter.get_default_backend().get_default_seat();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));`;
const click = (x, y) =>
  shell(`${DEVICES}
    const m = (globalThis.kcMouse ??= seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE));
    m.notify_absolute_motion(GLib.get_monotonic_time(), ${x}, ${y});
    await sleep(300);
    m.notify_button(GLib.get_monotonic_time(), 1, Clutter.ButtonState.PRESSED);
    await sleep(80);
    m.notify_button(GLib.get_monotonic_time(), 1, Clutter.ButtonState.RELEASED);`);
const pressEnter = () =>
  shell(`${DEVICES}
    const k = (globalThis.kcKeys ??= seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE));
    k.notify_keyval(GLib.get_monotonic_time(), 0xff0d, Clutter.KeyState.PRESSED);
    await sleep(60);
    k.notify_keyval(GLib.get_monotonic_time(), 0xff0d, Clutter.KeyState.RELEASED);`);
const windows = () =>
  shell(`return global.get_window_actors().filter((a) => a.visible).map(({ meta_window: w }) => ({ title: w.get_title(), cls: w.get_wm_class() })).filter((w) => /kobichat/i.test(w.cls + w.title));`);
/** Üst çubukta KobiChat simgesi: yeri ve boyutu. */
const trayIcon = () =>
  shell(`const i = Object.entries(Main.panel.statusArea).find(([k]) => k.startsWith("appindicator-"))?.[1];
    if (!i || !i.visible || !i.mapped) return null;
    const [x, y] = i.get_transformed_position(); const [w, h] = i.get_transformed_size();
    const pictures = [];
    const walk = (a) => { if (a.icon_name !== undefined) pictures.push((a.content && !a.fallback_icon_name && "resim") || a.icon_name || a.gicon?.to_string?.() || String(a.gicon)); a.get_children().forEach(walk); };
    walk(i);
    return { x, y, w, h, pictures };`);
/** Resim yüklenemezse GNOME üç nokta (image-loading) gösterir. */
const realPicture = (icon) => icon?.pictures.length > 0 && !icon.pictures.some((p) => !p || /image-loading|null|undefined/.test(p));

async function login(n) {
  fs.writeFileSync(`${OUT}/oturum-${n}.log`, "");
  const e = { XDG_SESSION_TYPE: "wayland", XDG_SESSION_CLASS: "user", XDG_SESSION_DESKTOP: "ubuntu", XDG_CURRENT_DESKTOP: "ubuntu:GNOME", DESKTOP_SESSION: "ubuntu", GNOME_SHELL_SESSION_MODE: "ubuntu", XDG_SEAT: "seat0", XDG_VTNR: "7", LANG: "tr_TR.UTF-8", HOME, XDG_DATA_DIRS: "/usr/share/ubuntu:/usr/local/share:/usr/share:/var/lib/snapd/desktop" };
  sh("sudo", ["systemd-run", `--unit=masaustu${n}`, `--uid=${USER}`, "--collect", "-p", "PAMName=login", "-p", "TTYPath=/dev/tty7", "-p", "StandardInput=tty", "-p", "StandardOutput=journal", "-p", "StandardError=journal", "-p", "WorkingDirectory=~", ...Object.entries(e).map(([k, v]) => `--setenv=${k}=${v}`), "/usr/bin/gnome-session", "--session=ubuntu"]);
  const ready = await until(() => shell("return Main.layoutManager._startingUp === false && !Main.sessionMode.isLocked;"), 60000);
  if (!ready) throw new Error(`GNOME oturumu açılmadı: ${until.error}`);
  log(`INFO  oturum ${n} açıldı: ${sh("gnome-shell", ["--version"])}, ${quiet("loginctl", ["list-sessions", "--no-legend"]).replace(/\s+/g, " ")}`);
  await until(() => quiet("pactl", ["info"]).includes("Server Name"));
  check(`oturum ${n}: sanal hoparlör takıldı`, /^\d+$/.test(quiet("pactl", ["load-module", "module-null-sink", "sink_name=hoparlor"])), quiet("pactl", ["info"]));
  quiet("pactl", ["set-default-sink", "hoparlor"]);
  shell(`if (Main.overview.visible) Main.overview.hide(); return true;`);
  /** Fare ve klavye program açılmadan takılı olmalı; sınama: Ubuntu'nun kendi Etkinlikler düğmesi. */
  await wait(1000);
  await pressEnter();
  await click(36, 16);
  check(`oturum ${n}: sanal fare çalışıyor`, await until(() => shell("return Main.overview.visible;"), 5000));
  shell(`Main.overview.hide(); return true;`);
}
async function logout(n) {
  quiet("gnome-session-quit", ["--logout", "--no-prompt"]);
  await until(() => !quiet("systemctl", ["is-active", `masaustu${n}`]).startsWith("active"), 20000);
  quiet("sudo", ["systemctl", "stop", `masaustu${n}`]);
  quiet("sudo", ["loginctl", "terminate-user", USER]);
  check(`oturum ${n} kapandı, program da kapandı`, await until(() => !fs.existsSync(bus) && !copies().length, 40000), copies().join(" | "));
}
/** Alt süreçler hariç çalışan KobiChat'ler. */
const copies = () =>
  quiet("pgrep", ["-af", "app/kobichat --no-sandbox"]).split("\n").filter((l) => l && !l.includes("--type=") && !l.includes("pgrep"));

const PORT = 9501;
async function openWithTools() {
  sh("systemd-run", ["--user", "--collect", "/snap/bin/kobichat", `--remote-debugging-port=${PORT}`]);
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.url.includes("mode=roster")), 40000);
  if (!target) throw new Error("KobiChat açılmadı");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => Object.assign(ws, { onopen: res, onerror: rej }));
  let id = 0;
  return (expression) =>
    new Promise((res, rej) => {
      const mine = ++id;
      const timer = setTimeout(() => rej(new Error("zaman aşımı")), 12000);
      ws.addEventListener("message", function on(e) {
        const d = JSON.parse(e.data);
        if (d.id !== mine) return;
        clearTimeout(timer);
        ws.removeEventListener("message", on);
        res(d.result?.result?.value);
      });
      ws.send(JSON.stringify({ id: mine, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    });
}

/** Hoparlöre giden sesi kaydeder; en yüksek genliği (0-1) verir. */
async function loudest(ms, during) {
  const p = spawn("parec", ["-d", "hoparlor.monitor", "--format=s16le", "--rate=44100", "--channels=1", "--latency-msec=50"], { env, stdio: ["ignore", "pipe", "ignore"] });
  const parts = [];
  p.stdout.on("data", (d) => parts.push(d));
  await wait(700);
  await during?.();
  await wait(ms);
  p.kill();
  const b = Buffer.concat(parts);
  let max = 0;
  for (let i = 0; i + 1 < b.length; i += 2) max = Math.max(max, Math.abs(b.readInt16LE(i)));
  return { seconds: b.length / 88200, peak: max / 32768, raw: b };
}

async function main() {
  const server = spawn(process.execPath, ["server/chat-server.cjs"], { stdio: "ignore" });
  await until(async () => (await fetch("http://127.0.0.1:3847/api/server-meta")).ok);
  const peer = { uuid: randomUUID(), name: "Murat" };
  const socket = io("http://127.0.0.1:3847", { transports: ["websocket"] });
  let online = [];
  socket.on("presence:roster", (data) => (online = Array.isArray(data) ? data : Object.values(data).find(Array.isArray)));
  socket.on("connect", () => socket.emit("presence:join", { displayName: peer.name, clientUuid: peer.uuid, status: "uygun" }));
  const snapOnline = () => online.some((u) => u.displayName === "Elif" && u.online);

  /** Makinenin eski kullanıcı oturumu yeni kurulan ses servislerini bilmez. */
  quiet("sudo", ["loginctl", "terminate-user", USER]);
  await until(() => !fs.existsSync(bus), 30000);
  await login(1);
  let app = await openWithTools();
  await wait(6000);
  shot("ilk-acilis");
  await pressEnter();
  await wait(1500);
  shot("enter-sonrasi");
  const dialog = shell(`const w = global.get_window_actors().map((a) => a.meta_window).find((w) => w.get_transient_for());
    if (!w) return null; const r = w.get_frame_rect(); return { x: r.x, y: r.y, w: r.width, h: r.height, focus: w.has_focus() };`);
  log(`INFO  Enter'dan sonra soru penceresi: ${JSON.stringify(dialog)}`);
  if (dialog) {
    await click(dialog.x + dialog.w / 4, dialog.y + dialog.h - 22);
    await wait(1500);
    shot("tamam-sonrasi");
  }
  const host = await until(() => app("window.kobiChat.getSettings().then((s) => s.remoteHost)"), 15000);
  check("bulunan sunucu sorusu onaylanıyor", Boolean(host));
  await app(`window.kobiChat.saveSettings({ displayName: "Elif", language: "tr", remoteHost: "127.0.0.1", remotePort: 3847, serverMode: "remote" })`);
  check("Wayland oturumunda sunucuya bağlanıyor", await until(snapOnline), JSON.stringify(online));
  log(`INFO  pencereler: ${JSON.stringify(windows())}`);

  log(`INFO  üst çubuk: ${JSON.stringify(shell(`return { ext: Main.extensionManager.getUuids().map((u) => [u, Main.extensionManager.lookup(u).state, Main.extensionManager.lookup(u).error]), alanlar: Object.entries(Main.panel.statusArea).map(([k, i]) => [k, i.visible, i.width]) };`))}`);
  let icon = await until(trayIcon);
  icon = (await until(() => { const i = trayIcon(); return realPicture(i) && i; }, 10000)) || icon;
  check("saat yanında KobiChat'in simgesi görünüyor", icon?.w > 5 && realPicture(icon), JSON.stringify(icon));
  log(`INFO  simge: ${JSON.stringify(icon)}`);
  shot("simge");

  if (part === "acilis") await startup();
  else if (part === "simge") await restarts();
  else await usage();
  socket.close();
  server.kill();

  async function usage() {
  const uuid = await app("window.kobiChat.getSettings().then((s) => s.clientUuid)");
  /** Bağlantı sesi bitene kadar beklenir. */
  let before;
  for (let i = 0; i < 6 && !(before?.peak < 0.001); i++) before = await loudest(1500);
  const after = await loudest(4000, () => socket.emit("chat:message", { text: "Merhaba Elif", displayName: peer.name, clientUuid: peer.uuid, peerClientUuid: uuid, clientMsgId: randomUUID() }));
  fs.writeFileSync(`${OUT}/mesaj-sesi.s16`, after.raw);
  check("mesaj gelince hoparlöre ses gidiyor", before.seconds > 1 && before.peak < 0.001 && after.peak > 0.01, `önce ${before.peak} (${before.seconds} sn), sonra ${after.peak} (${after.seconds} sn)`);
  log(`INFO  ses düzeyi: önce ${before.peak.toFixed(4)}, mesajla ${after.peak.toFixed(4)}`);
  shot("mesaj-geldi");

  if (icon) {
    shell(`for (const a of global.get_window_actors()) { const w = a.meta_window; if (/kobichat/i.test(w.get_wm_class() || "")) w.delete(global.get_current_time()); } return true;`);
    check("pencere kapatılınca program açık kalıyor", (await until(() => !windows().length, 8000)) && copies().length === 1, `${JSON.stringify(windows())} ${copies().length}`);
    icon = trayIcon();
    await click(icon.x + icon.w / 2, icon.y + icon.h / 2);
    const items = await until(() => {
      const r = shell(`const i = Object.entries(Main.panel.statusArea).find(([k]) => k.startsWith("appindicator-"))[1];
        if (!i.menu.isOpen) return null;
        return i.menu._getMenuItems().filter((m) => m.label?.text && m.mapped).map((m) => { const [x, y] = m.get_transformed_position(); const [w, h] = m.get_transformed_size(); return { t: m.label.text, x: x + w / 2, y: y + h / 2 }; });`);
      return r?.length ? r : null;
    }, 8000);
    check("simgeye tıklayınca menü açılıyor", Boolean(items));
    await wait(600);
    shot("simge-menusu");
    log(`INFO  menü: ${(items || []).map((m) => m.t).join(" | ")}`);
    const show = items?.find((m) => /göster/.test(m.t));
    if (show) {
      await click(show.x, show.y);
      check("menüden \"göster\" pencereyi geri getiriyor", await until(() => windows().length > 0, 8000));
      await wait(1000);
      shot("geri-geldi");
    }
  }
  }

  /** Resim bazen kaçıyordu: program defalarca açılır, her seferinde simgeye bakılır. */
  async function restarts() {
    const times = 10;
    let good = 0;
    for (let i = 0; i < times; i++) {
      quiet("pkill", ["-f", "app/kobichat --no-sandbox"]);
      await until(() => !copies().length && !trayIcon());
      /** Yarısı, bilgisayar yeni açılmış gibi diskten ve yavaş. */
      const cold = i % 2 === 0;
      if (cold) quiet("sudo", ["sh", "-c", "sync; echo 3 > /proc/sys/vm/drop_caches"]);
      await wait(500);
      sh("systemd-run", ["--user", "--collect", "/snap/bin/kobichat"]);
      await until(trayIcon);
      const first = realPicture(trayIcon());
      await wait(5000);
      const later = realPicture(trayIcon());
      log(`INFO  açılış ${i + 1}${cold ? " (soğuk)" : ""}: simge hemen ${first ? "var" : "yok"}, 5 saniye sonra ${later ? "var" : "yok"}`);
      if (later) good++;
    }
    check(`${times} açılışın hepsinde simge görünüyor`, good === times, `${good}/${times}`);
    shot("son-acilis");
  }

  async function startup() {
  await logout(1);
  check("oturum kapanınca karşıda çevrimdışı görünüyor", await until(() => !snapOnline()));
  await login(2);
  check("yeni oturumda KobiChat kendiliğinden açılıp bağlanıyor", await until(snapOnline, 60000), copies().join(" | "));
  check("tek kopya çalışıyor", copies().length === 1, copies().join(" | "));
  check("yeni oturumda simge yine görünüyor", Boolean(await until(() => realPicture(trayIcon()))));
  await wait(2000);
  shot("kendiliginden-acildi");

  /** Kutu kapatılınca bir sonraki oturumda açılmamalı. */
  quiet("pkill", ["-f", "app/kobichat --no-sandbox"]);
  await until(() => !copies().length);
  app = await openWithTools();
  await app("window.kobiChat.saveSettings({ autoStart: false })");
  await wait(1000);
  await logout(2);
  await login(3);
  await wait(25000);
  check("otomatik açılış kapalıyken açılmıyor", !copies().length, copies().join(" | "));
  }
}

const limit = setTimeout(() => {
  check("süre", false, "deneme 9 dakikayı aştı");
  process.exit(1);
}, 540000);
try {
  await main();
} catch (e) {
  check("deneme tamamlandı", false, e.stack);
  shot("hata");
}
clearTimeout(limit);
process.exit(failed);
