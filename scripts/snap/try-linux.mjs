/**
 * Gerçek programı (DevTools protokolüyle) kullanıcı gibi sürer ve sonucu denetler.
 *   node scripts/snap/try-linux.mjs compat|snap|store   (store: mağaza görüntüleri için pencereler)
 * Ortam: NEW22, NEW45, OLD = linux-unpacked klasörleri; OLD_SRC = 1.14.0 kaynak kodu; OUT = çıktı klasörü.
 */
import { spawn, execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { io } from "socket.io-client";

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
  /** Listede başka kimse yokken de bağlı sayılır. */
  online() {
    return until(() => this.main.eval("document.querySelector('.sidebar-users-list')?.innerText.includes('kimse')"), 20000);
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

  /** Bilgisayarı değişen kişi: yeni anahtar reddedilir, sunucu bilgisayarındaki Ayarlar'dan izin verilir. */
  const keyFile = execSync(`find ${guncel.home}/.config -name identity.json`).toString().trim();
  check("anahtar dosyası yalnızca kullanıcıya açık", keyFile && (fs.statSync(keyFile).mode & 0o077) === 0, keyFile);
  fs.rmSync(keyFile);
  const degisen = await new App("Eski", "new22", 9307).start();
  check("tanınmayan bilgisayar bağlanamıyor, izin istemesi yazıyor", await degisen.main.hasText("Sunucu bu bilgisayarı tanımadı", 15000));
  await capture(degisen.main, "izin-bekliyor", 1.5);
  await yeni.main.eval("window.kobiChat.openSettingsWindow()");
  const ayarlar = await Page.open(9302, (u) => u.includes("mode=settings"));
  check("sunucu bilgisayarında izin isteği görünüyor", ayarlar && (await ayarlar.hasText("Kimlik izinleri".toLocaleUpperCase("tr"), 15000)), ayarlar && (await ayarlar.text()));
  await ayarlar.eval("document.querySelector('.identity-request').closest('.settings-card').scrollIntoView({ block: 'center' })");
  await capture(ayarlar, "izin-ekrani", 1.5);
  await ayarlar.eval("document.querySelector('.identity-request button').click()");
  check("izin verilince kendiliğinden bağlanıyor", await degisen.connected());
  const d = await degisen.chat("Yeni");
  check("izin verilen kişinin eski yazışması duruyor", d && (await d.hasText("eski-yeni: ğüşıöç")));
  await degisen.stop();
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
  const documents = execSync("xdg-user-dir DOCUMENTS").toString().trim();
  const tray = run("python3", ["scripts/snap/tray-watcher.py"], { log: "tepsi" });
  let server = await startServer(process.cwd(), "snap", "sunucu");
  const yeni = await new App("Masaüstü", "new45", 9402).start();
  await yeni.setup(ip);
  check("Electron 45 düz sürüm gerçek IP ile bağlanıyor", await yeni.online());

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
    check("indirilen dosya gerçek Belgeler/kobiChat klasöründe", saved === `${documents}/kobiChat/Teklif ğış snap.txt`, saved);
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
  const board = await Page.open(9401, (u) => /mode=boardDrawer/.test(u));
  check("pano açılıyor", Boolean(board) && (await until(() => board.eval("Boolean(document.querySelector('.bd-add-tile, .bd-card'))"))));
  check("sunucu bilgisayarında pano düzenlenebiliyor", board && (await until(() => board.eval("Boolean(document.querySelector('.bd-add-tile, .bd-edit-btn'))"))));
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
  const settings = await Page.open(9401, (u) => u.includes("mode=settings"));
  const box = settings && (await until(() => settings.eval("(() => { const b = document.querySelector('.settings-card input[type=checkbox]'); b?.scrollIntoView({ block: 'center' }); return b ? b.checked : null; })()")));
  check("Ayarlar'da otomatik açılış kutusu işaretli", box === true, String(box));
  if (settings) await capture(settings, "snap-ayarlar", 1);
  note(`tepsi: ${fs.readFileSync(`${OUT}/tepsi.log`, "utf8").trim() || "kayıt yok"}`);

  /** snap içinde sunucu: dışarıdan gerçek IP ile bağlanılıyor, veri ortak klasörde. */
  await stop(server);
  await s.main.eval(`window.kobiChat.saveSettings({ serverMode: "local" })`);
  const meta = await until(async () => (await fetch(`http://${ip}:3847/api/server-meta`)).json());
  check("snap sunucu oluyor", meta?.app === "kobichat-chat-server");
  check("snap kendi sunucusuna bağlanıyor", await s.connected());
  check("başka istemci snap sunucusuna bağlanıyor", await yeni.connected());
  const { pageA: switched } = await conversation("snapsunucu", yeni, s);
  const copies = switched && (await switched.text()).split("snapsunucu: ğüşıöç").length - 1;
  check("sunucu değişince mesaj bir kez görünüyor", copies === 1, `${copies} kez`);
  shot("snap-sunucu");
  check("mesajlar ortak klasörde", fs.existsSync(`${HOME}/snap/kobichat/common/server-data/messages.db`));

  await s.stop();
  execSync("snap run --shell kobichat -c 'pkill -x kobichat' || true");
  await wait(2000);
  const s2 = await new App("Snap", "snap", 9403).start();
  check("snap yeniden açılınca bağlanıyor", await s2.connected());
  check("sunucu yeniden açılınca diğer bilgisayar bağlanıyor", await s2.connected().then(() => until(() => s2.main.eval("document.querySelector('.sidebar-peer-btn')?.innerText.includes('Uygun')"), 20000)));
  shot("snap-yeniden");
  await stop(tray);
}

/** Mağaza görüntüleri: uydurma bir ofis, gerçek pencereler. Birleştirme: scripts/snap/store-compose.py */
const STORE = {
  tr: {
    me: "Elif",
    people: ["Murat · Depo", "Zeynep · Muhasebe", "Can · Üretim", "Selin · Satış", "Emre · Servis"],
    status: ["uygun", "uygun", "mesgul", "uygun", "disarida"],
    talk: [
      [1, "Günaydın Elif, 142 numaralı sevkiyat hazır mı?"],
      [0, "Günaydın! Paketler bandajlandı, irsaliyeyi bekliyoruz."],
      [1, "İrsaliyeyi şimdi kesiyorum 👍"],
      [0, "Harika, kamyon 14.00'te geliyor."],
      [1, "Tamamdır, kapıya yönlendiririm. Kolay gelsin 🙂"]
    ],
    files: ["Teklif 2026-142.pdf", "Fiyat listesi.xlsx"],
    fileNote: "Güncel teklif ve fiyat listesi 👆",
    fileReply: "Aldım, teşekkürler!",
    board: {
      notes: [
        { kind: "important", title: "Yarın sayım var", body: "Depo 09.00–12.00 arası kapalı olacak.", pinned: true },
        { kind: "info", title: "Yeni servis saatleri", body: "Akşam servisi 18.15'te kalkıyor." },
        { kind: "success", title: "Teşekkürler!", body: "Aralık ayını iş kazasız tamamladık." }
      ],
      meal: "Mercimek çorbası\nTavuk sote\nPirinç pilavı\nMevsim salata",
      apps: [["Web mail", "📧"], ["İzin formu", "📝"], ["Stok", "📦"], ["Takvim", "📅"]]
    },
    shock: ["Yangın tatbikatı", "Lütfen toplanma alanına geçin.", "Tamam"]
  },
  en: {
    me: "Emma",
    people: ["Jack · Warehouse", "Olivia · Accounts", "Liam · Production", "Sophie · Sales", "Noah · Service"],
    status: ["uygun", "uygun", "mesgul", "uygun", "disarida"],
    talk: [
      [1, "Morning Emma, is shipment 142 ready?"],
      [0, "Morning! All packed, just waiting for the delivery note."],
      [1, "Printing it now 👍"],
      [0, "Great, the truck arrives at 2 pm."],
      [1, "Perfect, I'll send it to the gate 🙂"]
    ],
    files: ["Quotation 2026-142.pdf", "Price list.xlsx"],
    fileNote: "Latest quotation and price list 👆",
    fileReply: "Got them, thank you!",
    board: {
      notes: [
        { kind: "important", title: "Stock count tomorrow", body: "The warehouse is closed from 9 to 12.", pinned: true },
        { kind: "info", title: "New shuttle times", body: "The evening shuttle leaves at 6:15 pm." },
        { kind: "success", title: "Thank you!", body: "December was accident-free." }
      ],
      meal: "Lentil soup\nChicken sauté\nRice\nGarden salad",
      apps: [["Web mail", "📧"], ["Leave form", "📝"], ["Stock", "📦"], ["Calendar", "📅"]]
    },
    shock: ["Fire drill", "Please go to the assembly point.", "OK"]
  }
};
async function capture(page, name, scale) {
  const { w, h } = await page.eval("({ w: innerWidth, h: innerHeight })");
  const r = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: w, height: h, scale } });
  check(`görüntü ${name}`, Boolean(r.result?.data), JSON.stringify(r.error || ""));
  if (r.result?.data) fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, "base64"));
}
async function store() {
  let port = 9500;
  for (const [lang, d] of Object.entries(STORE)) {
    const server = await startServer(process.cwd(), `store-${lang}`, `sunucu-${lang}`);
    const bots = await Promise.all(
      d.people.map(
        (displayName, i) =>
          new Promise((res) => {
            const socket = io("http://127.0.0.1:3847", { transports: ["websocket"] });
            const bot = { socket, uuid: randomUUID(), displayName };
            socket.on("connect", () => socket.emit("presence:join", { displayName, clientUuid: bot.uuid, status: d.status[i] }));
            socket.on("message:new", (m) => {
              if (m.from_client_uuid === bot.uuid) return;
              socket.emit("message:read", { senderClientUuid: m.from_client_uuid, messageId: m.id, conv_id: m.conv_id });
            });
            socket.once("auth:ok", () => res(bot));
          })
      )
    );
    const admin = bots[0].socket;
    const set = (key, value) => admin.emitWithAck("board:set", { key, value });
    await set("notes", d.board.notes);
    await set("meal", { text: d.board.meal });
    await set("apps", d.board.apps.map(([name, icon]) => ({ name, icon, kind: "web", url: "https://example.com/" })));

    const me = await new App(d.me, "new45", port++).start();
    await me.setup("127.0.0.1");
    await me.main.eval(`window.kobiChat.saveSettings({ language: "${lang}" })`);
    await until(() => me.main.eval("document.querySelectorAll('.sidebar-peer-btn').length === 5"), 25000);
    const myUuid = await me.main.eval("window.kobiChat.getSettings().then((s) => s.clientUuid)");

    const talk = async (peerIndex, lines) => {
      const bot = bots[peerIndex];
      const page = await me.chat(d.people[peerIndex]);
      for (const [who, text] of lines) {
        if (who) {
          bot.socket.emit("chat:message", { text, displayName: bot.displayName, clientUuid: bot.uuid, peerClientUuid: myUuid, clientMsgId: randomUUID() });
        } else {
          await write(page, text);
        }
        await page.hasText(text);
        await wait(300);
      }
      return page;
    };
    const chat = await talk(1, d.talk);
    await wait(1500);
    await capture(chat, `${lang}-chat`, 1.5);

    const files = await talk(3, []);
    for (const f of d.files) {
      await dropFile(files, f, "x".repeat(184000));
      await files.hasText(f);
    }
    await write(files, d.fileNote);
    await files.hasText(d.fileNote);
    await talk(3, [[1, d.fileReply]]);
    await wait(1500);
    await capture(files, `${lang}-files`, 1.5);
    await capture(me.main, `${lang}-roster`, 1.5);

    await me.main.eval("document.querySelector('.board-handle').click()");
    const board = await Page.open(me.port, (u) => u.includes("mode=boardDrawer"));
    await until(() => board.eval("Boolean(document.querySelector('.bd-card'))"));
    await wait(1500);
    await capture(board, `${lang}-board`, 1.5);
    await capture(me.main, `${lang}-roster-open`, 1.5);

    const [title, message, okLabel] = d.shock;
    await me.main.eval(`window.kobiChat.showShock(${JSON.stringify({ title, message, okLabel })})`);
    const shock = await Page.open(me.port, (u) => u.startsWith("data:"));
    if (shock) {
      await until(() => shock.eval("Boolean(document.getElementById('b')) && Boolean(document.body.style.animation = 'none')"));
      await capture(shock, `${lang}-shock`, 1);
    }
    shot(lang);
    for (const b of bots) b.socket.close();
    await stop(server);

    /** Ayar hemen uygulanır: port boşalmadan seçilirse program "sunucu zaten çalışıyor" der. */
    await me.main.eval("window.kobiChat.openSettingsWindow()");
    const settings = await Page.open(me.port, (u) => u.includes("mode=settings"));
    await until(() => settings.eval("(() => { const r = document.querySelector('input[name=connMode]'); r?.click(); return Boolean(r); })()"));
    await settings.eval("document.querySelector('input[name=connMode]').closest('.settings-card').scrollIntoView({ block: 'center' })");
    await until(async () => (await fetch("http://127.0.0.1:3847/api/server-meta")).ok);
    await wait(1000);
    await capture(settings, `${lang}-settings`, 1.5);

    await me.stop();
  }
}

const limit = setTimeout(() => {
  check("süre", false, "deneme 8 dakikayı aştı");
  process.exit(1);
}, 480000);
try {
  await { compat, snap, store }[mode]();
} catch (e) {
  check("deneme tamamlandı", false, e.stack);
  shot("hata");
}
clearTimeout(limit);
for (const p of [...children]) await stop(p);
process.exit(failed);
