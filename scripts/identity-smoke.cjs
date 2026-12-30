/**
 * Kimlik doğrulaması: başkasının clientUuid'siyle okuma/yazma/yükleme engellenir,
 * 1.14.0 istemcileri ve bağlantı kopukken yazılan mesajlar çalışmaya devam eder.
 * Çalıştır: node scripts/identity-smoke.cjs
 */
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { io } = require("socket.io-client");
const { createChatServer } = require("../server/chat-server.cjs");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ELECTRON_UA = "Mozilla/5.0 Chrome/108 Electron/22.3.27 Safari/537.36";
const newKey = () => crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });

function sign(key, nonce, uuid) {
  return {
    publicKey: key.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    signature: crypto.sign("sha256", Buffer.from(`kobichat-auth-v1|${nonce}|${uuid}`), key.privateKey).toString("base64")
  };
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kobichat-identity-"));
  let chat = await createChatServer({ dataDir, staticDir: null });
  await new Promise((r) => chat.listen("127.0.0.1", 0, r));
  const { port } = chat.server.address();
  const url = `http://127.0.0.1:${port}`;
  const sockets = [];

  async function connect(extraHeaders) {
    const s = io(url, { transports: ["websocket"], reconnection: false, extraHeaders });
    sockets.push(s);
    s.log = [];
    s.onAny((event, data) => s.log.push([event, data]));
    s.got = (event) => s.log.filter(([e]) => e === event).map(([, d]) => d);
    await new Promise((res, rej) => {
      s.once("connect", res);
      s.once("connect_error", rej);
    });
    await wait(60);
    return s;
  }
  async function join(s, uuid, name, key) {
    const auth = key ? sign(key, s.got("auth:nonce").at(-1).nonce, uuid) : undefined;
    s.emit("presence:join", { displayName: name, clientUuid: uuid, status: "available", auth });
    await wait(80);
  }
  const say = (s, from, to, text, id = crypto.randomUUID()) =>
    s.emit("chat:message", { text, displayName: "Sahte Ad", clientUuid: from, peerClientUuid: to, clientMsgId: id });
  async function upload(from, to, socketId, token) {
    const form = new FormData();
    form.append("file", new Blob(["x"]), "a.txt");
    for (const [k, v] of Object.entries({ clientUuid: from, peerClientUuid: to, fromSocketId: socketId })) form.append(k, v);
    const headers = token ? { "x-kobichat-upload-token": token } : {};
    return (await fetch(`${url}/api/upload`, { method: "POST", body: form, headers })).status;
  }
  const [ayse, mehmet, eski] = ["uuid-ayse", "uuid-mehmet", "uuid-eski"];
  const [ayseKey, mehmetKey, evilKey] = [newKey(), newKey(), newKey()];

  const a = await connect();
  assert.equal(a.log[0][0], "auth:nonce", "nonce listeden önce gelmeli");
  await join(a, ayse, "Ayşe", ayseKey);
  const m = await connect();
  await join(m, mehmet, "Mehmet", mehmetKey);
  assert.equal(a.got("auth:ok").length, 1);
  say(a, ayse, mehmet, "gizli");
  await wait(80);
  const msg = m.got("message:new")[0];
  assert.equal(msg.text_content, "gizli");
  assert.equal(msg.sender, "Ayşe", "gönderen adı katılımdan alınmalı");

  const evil = await connect();
  evil.emit("dm:open", { myClientUuid: ayse, peerClientUuid: mehmet });
  await join(evil, ayse, "Ayşe");
  assert.equal(evil.got("board:notify").length, 1, "eski istemci güncelleme bildirimi görmeli");
  await join(evil, ayse, "Ayşe", evilKey);
  assert.equal(evil.got("auth:rejected").length, 1);
  assert.ok(a.connected, "gerçek kişi düşürülmemeli");
  await join(evil, "uuid-evil", "Evil", evilKey);
  evil.emit("dm:open", { myClientUuid: ayse, peerClientUuid: mehmet });
  say(evil, ayse, mehmet, "sahte");
  evil.emit("message:read", { messageId: msg.id, senderClientUuid: ayse });
  evil.emit("chat:typing", { peerClientUuid: mehmet, clientUuid: ayse, isTyping: true });
  await wait(120);
  assert.ok(evil.got("history").every((h) => h.messages.length === 0), "yabancı geçmiş okunmamalı");
  assert.equal(m.got("message:new").length, 1, "sahte mesaj gitmemeli");
  assert.equal(a.got("message:status").length, 0, "başkasının mesajı okundu yapılamamalı");
  assert.equal(m.got("chat:typing")[0].from_client_uuid, "uuid-evil");
  assert.equal(await upload(ayse, mehmet, a.id), 409, "belirteçsiz yükleme");
  assert.equal(await upload(ayse, mehmet, a.id, evil.got("auth:ok").at(-1).uploadToken), 409, "başkasının belirteci");
  assert.equal(await upload(ayse, mehmet, a.id, a.got("auth:ok")[0].uploadToken), 200);
  m.emit("message:read", { messageId: msg.id, senderClientUuid: "yanlis" });
  a.emit("dm:open", { myClientUuid: ayse, peerClientUuid: mehmet });
  await wait(80);
  assert.equal(a.got("message:status")[0].status, "read");
  assert.equal(a.got("history")[0].messages.length, 2);

  /** İmza başka bağlantıda yeniden kullanılamaz. */
  const replay = await connect();
  replay.emit("presence:join", { clientUuid: ayse, auth: sign(ayseKey, a.got("auth:nonce")[0].nonce, ayse) });
  await wait(80);
  assert.equal(replay.got("auth:ok").length, 0);

  /** 1.14.0 istemcisi: anahtarsız katılır; kopukken yazdığı mesaj katılımdan önce gelir. */
  const old = await connect();
  say(old, eski, mehmet, "kopukken yazıldı");
  await join(old, eski, "Eski");
  assert.equal(m.got("message:new").at(-1).text_content, "kopukken yazıldı");
  assert.equal(await upload(eski, mehmet, old.id), 200);

  /** Güncellenince anahtar bağlanır, sonra anahtarsız giriş kapanır. */
  const updated = await connect();
  await join(updated, eski, "Eski", newKey());
  const again = await connect();
  await join(again, eski, "Eski");
  assert.equal(again.got("auth:ok").length, 0);

  /** Köken denetimi ve sunucu bilgisayarından onay. */
  const api = (p, headers, body) =>
    fetch(url + p, { headers: { "Content-Type": "application/json", ...headers }, ...(body && { method: "POST", body: JSON.stringify(body) }) });
  assert.equal((await api("/api/auth/requests", { origin: "https://evil.example" })).status, 403);
  assert.equal((await api("/api/auth/requests", { origin: "null" })).status, 403);
  await assert.rejects(connect({ origin: "https://evil.example" }));
  await assert.rejects(connect({ origin: "null" }));
  await connect({ origin: "file://", "user-agent": ELECTRON_UA });

  const newPcKey = newKey();
  const newPc = await connect();
  await join(newPc, mehmet, "Mehmet", newPcKey);
  const { requests } = await (await api("/api/auth/requests", { origin: "null", "user-agent": ELECTRON_UA })).json();
  assert.equal(requests[0].displayName, "Mehmet");
  assert.equal(requests[0].key, undefined);
  assert.equal((await api("/api/auth/approve", {}, { id: requests[0].id })).status, 200);
  await wait(60);
  assert.equal(newPc.got("auth:nonce").length, 2, "onaydan sonra yeniden katılması istenmeli");
  await join(newPc, mehmet, "Mehmet", newPcKey);
  assert.equal(newPc.got("auth:ok").length, 1);

  /** Anahtarlar sunucu yeniden başlayınca da geçerli. */
  sockets.forEach((s) => s.close());
  await wait(80);
  await new Promise((r) => chat.close(r));
  chat = await createChatServer({ dataDir, staticDir: null });
  await new Promise((r) => chat.listen("127.0.0.1", port, r));
  const evil2 = await connect();
  await join(evil2, ayse, "Ayşe", evilKey);
  assert.equal(evil2.got("auth:ok").length, 0);
  const a2 = await connect();
  await join(a2, ayse, "Ayşe", ayseKey);
  assert.equal(a2.got("auth:ok").length, 1);

  sockets.forEach((s) => s.close());
  await wait(80);
  await new Promise((r) => chat.close(r));
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log("identity-smoke: OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
