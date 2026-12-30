/**
 * Gerçek programı (DevTools protokolüyle) kullanıcı gibi sürer ve sonucu denetler.
 *   node scripts/snap/try-linux.mjs compat|snap
 * Ortam: NEW22, NEW45, OLD = linux-unpacked klasörleri; OLD_SRC = 1.14.0 kaynak kodu; OUT = çıktı klasörü.
 */
import { spawn, execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { NEW22, NEW45, OLD, OLD_SRC, OUT } = process.env;
const mode = process.argv[2];
const HOME = os.homedir();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
let failed = 0;
let shots = 0;
const children = new Set();

function check(name, ok, detail = "") {
  const line = `${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${detail}`}`;
  console.log(line);
  fs.appendFileSync(`${OUT}/${mode}-results.txt`, `${line}\n`);
  if (!ok) failed = 1;
}
function note(text) {
  console.log(`INFO  ${text}`);
  fs.appendFileSync(`${OUT}/${mode}-results.txt`, `INFO  ${text}\n`);
}
function shot(name) {
  shots += 1;
  try {
    execFileSync("import", ["-window", "root", `${OUT}/${mode}-${String(shots).padStart(2, "0")}-${name}.png`]);
  } catch (e) {
    note(`ekran görüntüsü alınamadı: ${e.message}`);
  }
}
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      // pencere henüz hazır değil
    }
    await wait(250);
  }
  return last;
}
function run(cmd, args, { env = {}, log, cwd } = {}) {
  const out = fs.openSync(`${OUT}/${log}.log`, "a");
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", out, out], detached: true, cwd });
  children.add(p);
  return p;
}
async function stop(p) {
  if (p.exitCode === null) {
    const gone = new Promise((r) => p.once("exit", r));
    try {
      process.kill(-p.pid, "SIGTERM");
    } catch {}
    await Promise.race([gone, wait(5000)]);
    try {
      process.kill(-p.pid, "SIGKILL");
    } catch {}
  }
  children.delete(p);
  await wait(800);
}
async function startServer(src, dataName, log) {
  /** Sunucu veriyi kendi klasörünün yanındaki data/ içine yazar; şirketteki kurulumla aynı düzen. */
  const dir = `/tmp/server-${dataName}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(`${src}/server`, `${dir}/server`, { recursive: true });
  fs.cpSync(`${src}/package.json`, `${dir}/package.json`);
  if (!fs.existsSync(`${dir}/node_modules`)) fs.symlinkSync(`${process.cwd()}/node_modules`, `${dir}/node_modules`);
  const p = run(process.execPath, ["server/chat-server.cjs"], { cwd: dir, log });
  const meta = await until(async () => (await fetch("http://127.0.0.1:3847/api/server-meta")).json());
  note(`sunucu ${log}: ${JSON.stringify(meta)}`);
  return p;
}

class Page {
  static async open(port, match) {
    const target = await until(async () => {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return list.find((t) => t.type === "page" && match(t.url));
    });
    if (!target) return null;
    const p = new Page();
    p.id = 0;
    p.waiting = new Map();
    p.ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      p.ws.onopen = res;
      p.ws.onerror = rej;
    });
    p.ws.onmessage = (e) => {
      const d = JSON.parse(e.data);
      p.waiting.get(d.id)?.(d);
      p.waiting.delete(d.id);
    };
    return p;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error(`${method} zaman aşımı`)), 12000);
      this.waiting.set(id, (d) => {
        clearTimeout(timer);
        res(d);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || "eval");
    return r.result?.result?.value;
  }
  text() {
    return this.eval("document.body.innerText");
  }
  hasText(t, ms) {
    return until(async () => (await this.text()).includes(t), ms);
  }
}

class App {
  constructor(name, kind, port) {
    Object.assign(this, { name, kind, port, home: `/tmp/home-${name}` });
  }
  async start() {
    const flags = [`--remote-debugging-port=${this.port}`];
    const env = {};
    if (this.kind === "snap") {
      this.proc = run("snap", ["run", "kobichat", ...flags], { log: this.name });
    } else {
      fs.mkdirSync(`${this.home}/.config`, { recursive: true });
      Object.assign(env, { HOME: this.home, XDG_CONFIG_HOME: `${this.home}/.config` });
      const dir = { old: OLD, new22: NEW22, new45: NEW45 }[this.kind];
      this.proc = run(`${dir}/kobichat`, ["--no-sandbox", "--ozone-platform=x11", ...flags], { env, log: this.name });
    }
    this.main = await Page.open(this.port, (u) => u.includes("mode=roster"));
    if (!this.main) throw new Error(`${this.name} açılmadı`);
    await until(() => this.main.eval("Boolean(window.kobiChat && document.querySelector('.sidebar-users'))"));
    return this;
  }
  async setup(host) {
    await this.main.eval(
      `window.kobiChat.saveSettings(${JSON.stringify({ displayName: this.name, language: "tr", remoteHost: host, remotePort: 3847, serverMode: "remote" })})`
    );
  }
  stop() {
    return stop(this.proc);
  }
  connected() {
    return until(() => this.main.eval("Boolean(document.querySelector('.sidebar-row-self-action, .sidebar-self-slot')) && !document.querySelector('.sidebar-users-list > .sidebar-hint')"), 20000);
  }
  async chat(peer) {
    await until(() =>
      this.main.eval(
        `(() => { const b=[...document.querySelectorAll('.sidebar-peer-btn')].find(x=>x.innerText.includes(${JSON.stringify(peer)})); if(!b) return false; b.click(); return true; })()`
      )
    );
    const page = await Page.open(this.port, (u) => u.includes("mode=chat") && decodeURIComponent(u).includes(peer.split(" ")[0]));
    if (page) await until(() => page.eval("document.querySelector('.composer-editor')?.contentEditable === 'true'"));
    return page;
  }
}
async function write(page, text) {
  await page.eval("document.querySelector('.composer-editor').focus()");
  await page.send("Input.insertText", { text });
  await wait(200);
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
}
async function dropFile(page, name, content) {
  await page.eval(`(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(name)}, { type: "text/plain" }));
    document.querySelector('.composer').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  })()`);
}
async function conversation(label, a, b) {
  const text = `${label}: ğüşıöç ĞÜŞİÖÇ`;
  const pageA = await a.chat(b.name);
  check(`${label}: sohbet penceresi açılıyor`, Boolean(pageA));
  if (!pageA) return {};
  await write(pageA, text);
  const pageB = await b.chat(a.name);
  check(`${label}: ${a.name} → ${b.name} mesaj`, pageB && (await pageB.hasText(text)));
  if (!pageB) return { pageA };
  await write(pageB, `cevap ${label}`);
  check(`${label}: ${b.name} → ${a.name} cevap`, await pageA.hasText(`cevap ${label}`));
  await dropFile(pageA, `Teklif ğış ${label}.txt`, "içerik ğüşıöç");
  check(`${label}: dosya ${b.name} ekranında`, await pageB.hasText(`Teklif ğış ${label}`));
  return { pageA, pageB };
}

async function compat() {
  /** Yeni sunucu: 1.14.0 ve yeni istemci bir arada, sonra eski istemci güncelleniyor. */
  let server = await startServer(process.cwd(), "yeni", "sunucu-yeni");
  const eski = await new App("Eski", "old", 9301).start();
  await eski.setup("127.0.0.1");
  const yeni = await new App("Yeni", "new22", 9302).start();
  await yeni.setup("127.0.0.1");
  check("yeni sunucu: 1.14.0 istemcisi bağlanıyor", await eski.connected());
  check("yeni sunucu: yeni istemci bağlanıyor", await yeni.connected());
  const { pageA } = await conversation("eski-yeni", eski, yeni);
  shot("eski-ve-yeni");

  /** Sohbet açıkken sunucu yeniden başlıyor; kopukken yazılan mesaj kaybolmamalı. */
  await stop(server);
  await wait(1500);
  if (pageA) await write(pageA, "kopukken yazıldı eski").catch((e) => note(e.message));
  server = await startServer(process.cwd(), "yeni", "sunucu-yeni");
  check("sunucu yeniden başlayınca ikisi de bağlanıyor", (await eski.connected()) && (await yeni.connected()));
  const again = await yeni.chat("Eski");
  if (again) await write(again, "yeniden baglandim");
  const eskiChat = await eski.chat("Yeni");
  check("yeniden bağlanınca sohbet sürüyor", eskiChat && (await eskiChat.hasText("yeniden baglandim", 20000)));
  note(`kopukken yazılan karşıda: ${again && (await again.text()).includes("kopukken yazıldı eski")}`);

  await eski.stop();
  const guncel = new App("Eski", "new22", 9303);
  await guncel.start();
  check("güncellenen istemci aynı kimlikle bağlanıyor", await guncel.connected());
  const g = await guncel.chat("Yeni");
  check("güncellemeden sonra eski yazışma duruyor", g && (await g.hasText("eski-yeni: ğüşıöç")));
  await guncel.stop();
  const geri = await new App("Eski", "old", 9304).start();
  await wait(5000);
  const notice = await Page.open(9304, (u) => /notify/i.test(u) || u.startsWith("data:"));
  check("anahtarı kayıtlı kişinin eski sürümü uyarı görüyor", Boolean(notice));
  shot("eski-surum-uyarisi");
  await geri.stop();
  await yeni.stop();
  await stop(server);

  /** Eski sunucu: yeni istemci onunla da çalışmalı. */
  server = await startServer(OLD_SRC, "eski", "sunucu-eski");
  const e2 = await new App("Eski2", "old", 9305).start();
  await e2.setup("127.0.0.1");
  const y2 = await new App("Yeni2", "new22", 9306).start();
  await y2.setup("127.0.0.1");
  check("eski sunucu: yeni istemci bağlanıyor", await y2.connected());
  check("eski sunucu: 1.14.0 istemcisi bağlanıyor", await e2.connected());
  await conversation("eskisunucu", y2, e2);
  shot("eski-sunucu");
}

async function snap() {
  const ip = Object.values(os.networkInterfaces()).flat().find((a) => a.family === "IPv4" && !a.internal).address;
  note(`gerçek ağ adresi ${ip}`);
  const tray = run("python3", ["scripts/snap/tray-watcher.py"], { log: "tepsi" });
  let server = await startServer(process.cwd(), "snap", "sunucu");
  const yeni = await new App("Masaüstü", "new45", 9402).start();
  await yeni.setup(ip);
  check("Electron 45 düz sürüm gerçek IP ile bağlanıyor", await yeni.connected());

  /** İlk açılış: ağda sunucu bulunur ve bağlanmadan sorulur. */
  const s = new App("Snap", "snap", 9401);
  await s.start();
  const asked = await until(() => execSync("xdotool search --onlyvisible --name . getwindowname %@ 2>/dev/null || true").toString().trim(), 5000);
  await wait(4000);
  shot("sunucu-onayi");
  note(`pencereler: ${asked?.replace(/\n/g, " | ")}`);
  execSync("xdotool key --clearmodifiers Return || true");
  const host = await until(() => s.main.eval("window.kobiChat.getSettings().then(x=>x.remoteHost)"), 15000).catch(() => "");
  check("ağda bulunan sunucu onaydan sonra kaydediliyor", Boolean(host), `remoteHost=${host}`);
  await s.setup(ip);
  check("snap gerçek IP ile bağlanıyor", await s.connected());
  shot("snap-baglandi");

  const { pageB } = await conversation("snap", yeni, s);
  shot("snap-sohbet");
  if (pageB) {
    await pageB.eval("document.querySelector('.msg-file-card__action').click()");
    const saved = await until(() => {
      const found = execSync(`find ${HOME} -name 'Teklif*' -not -path '*/server-*' 2>/dev/null || true`).toString().trim();
      return found;
    });
    check("indirilen dosya gerçek Belgeler/kobiChat klasöründe", saved === `${HOME}/Belgeler/kobiChat/Teklif ğış snap.txt`, saved);
    if (saved) check("dosya içeriği doğru", fs.readFileSync(saved.split("\n")[0], "utf8") === "içerik ğüşıöç");
    await wait(2500);
    shot("dosya-acildi");
    const r = await pageB.eval(`window.kobiChat.revealDownloaded({ path: ${JSON.stringify(saved.split("\n")[0])} })`);
    note(`klasörde göster: ${JSON.stringify(r)}`);
    await wait(3000);
    shot("klasorde-goster");
  }

  /** Pano ve acil bildirim: sunucu bu bilgisayarda olduğu için düzenlenebilir. */
  await s.main.eval("document.querySelector('.board-handle').click()");
  const board = await Page.open(9401, (u) => /mode=board/.test(u));
  check("pano açılıyor", Boolean(board) && (await until(() => board.eval("Boolean(document.querySelector('.bd-card'))"))));
  check("sunucu bilgisayarında pano düzenlenebiliyor", board && (await until(() => board.eval("Boolean(document.querySelector('.bd-edit-btn'))"))));
  await wait(1200);
  shot("pano");
  await s.main.eval(`window.kobiChat.showShock({ title: "Deneme", message: "Acil bildirim ğüş", okLabel: "Tamam" })`);
  await wait(2500);
  shot("acil-bildirim");
  execSync("xdotool key --clearmodifiers Escape || true");

  const autostart = `${HOME}/snap/kobichat/current/.config/autostart/kobichat.desktop`;
  check("otomatik açılış dosyası yazılıyor", fs.existsSync(autostart));
  await s.main.eval("window.kobiChat.saveSettings({ autoStart: false })");
  check("otomatik açılış kapatılabiliyor", !fs.existsSync(autostart));
  await s.main.eval("window.kobiChat.saveSettings({ autoStart: true })");
  await s.main.eval("window.kobiChat.openSettingsWindow()");
  await wait(2500);
  shot("ayarlar");
  note(`tepsi: ${fs.readFileSync(`${OUT}/tepsi.log`, "utf8").trim() || "kayıt yok"}`);

  /** snap içinde sunucu: dışarıdan gerçek IP ile bağlanılıyor, veri ortak klasörde. */
  await stop(server);
  await s.main.eval(`window.kobiChat.saveSettings({ serverMode: "local" })`);
  const meta = await until(async () => (await fetch(`http://${ip}:3847/api/server-meta`)).json());
  check("snap sunucu oluyor", meta?.app === "kobichat-chat-server");
  check("snap kendi sunucusuna bağlanıyor", await s.connected());
  check("başka istemci snap sunucusuna bağlanıyor", await yeni.connected());
  await conversation("snapsunucu", yeni, s);
  shot("snap-sunucu");
  check("mesajlar ortak klasörde", fs.existsSync(`${HOME}/snap/kobichat/common/server-data/messages.db`));

  await s.stop();
  execSync("snap run --shell kobichat -c 'pkill -x kobichat' || true");
  await wait(2000);
  const s2 = await new App("Snap", "snap", 9403).start();
  check("snap yeniden açılınca bağlanıyor", await s2.connected());
  shot("snap-yeniden");
  await stop(tray);
}

const limit = setTimeout(() => {
  check("süre", false, "deneme 8 dakikayı aştı");
  process.exit(1);
}, 480000);
try {
  await { compat, snap }[mode]();
} catch (e) {
  check("deneme tamamlandı", false, e.stack);
  shot("hata");
}
clearTimeout(limit);
for (const p of [...children]) await stop(p);
process.exit(failed);
