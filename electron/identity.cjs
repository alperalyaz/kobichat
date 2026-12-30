const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

/**
 * Bu bilgisayarın kimlik anahtarı. Sunucu, clientUuid'yi ilk bağlantıda bu anahtarla eşleştirir;
 * gizli anahtar bilgisayardan çıkmaz, sunucuya yalnızca imza gider.
 *
 * Windows'ta .exe ve Microsoft Store kurulumları aynı clientUuid'yi (kayıt defteri) kullanabildiği
 * için anahtar, Store paketinin sanallaştırmadığı kullanıcı klasöründe ortak durur.
 */
function identityFilePath(userDataPath) {
  const dir = process.platform === "win32" ? path.join(os.homedir(), ".kobichat") : userDataPath;
  return path.join(dir, "identity.json");
}

function readKeys(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    if (e?.code === "ENOENT") return {};
    /** Bozuk dosyanın üstüne yazılırsa kayıtlı kimlik geri dönülmez biçimde kaybolur. */
    if (e instanceof SyntaxError) fs.renameSync(file, `${file}.bozuk-${Date.now()}`);
    else throw e;
    return {};
  }
}

function loadOrCreateKey(file, clientUuid) {
  const keys = readKeys(file);
  if (typeof keys[clientUuid] === "string") {
    return crypto.createPrivateKey({ key: Buffer.from(keys[clientUuid], "base64"), format: "der", type: "pkcs8" });
  }
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  keys[clientUuid] = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(keys), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return privateKey;
}

function createIdentity(userDataPath) {
  const file = identityFilePath(userDataPath);
  const cache = new Map();
  /** Anahtar kaydedilemiyorsa null döner: saklanamayan anahtarla kaydolan kişi sonra giremez. */
  return function signJoin(clientUuid, nonce) {
    const uuid = String(clientUuid || "").trim().toLowerCase();
    if (!uuid || typeof nonce !== "string" || !nonce || nonce.length > 200) return null;
    try {
      if (!cache.has(uuid)) cache.set(uuid, loadOrCreateKey(file, uuid));
      const key = cache.get(uuid);
      return {
        publicKey: crypto.createPublicKey(key).export({ format: "der", type: "spki" }).toString("base64"),
        signature: crypto
          .sign("sha256", Buffer.from(`kobichat-auth-v1|${nonce}|${uuid}`, "utf8"), key)
          .toString("base64")
      };
    } catch (e) {
      console.error("Kimlik anahtarı kullanılamadı:", e?.message || e);
      return null;
    }
  };
}

module.exports = { createIdentity };
