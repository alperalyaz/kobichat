const http = require("http");
const os = require("os");

const PROBE_TIMEOUT_MS = 1500;

function probe(host, port) {
  return new Promise((resolve) => {
    const req = http.get({ host, port, path: "/api/server-meta", timeout: PROBE_TIMEOUT_MS }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
        if (body.length > 10000) req.destroy();
      });
      res.on("end", () => {
        try {
          const meta = JSON.parse(body);
          if (meta.app !== "kobichat-chat-server") return resolve(null);
          resolve({ socketUrl: `http://${host}:${port}`, onlineUsers: Number(meta.onlineUsers) || 0 });
        } catch {
          resolve(null);
        }
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
    req.on("close", () => resolve(null));
  });
}

/**
 * Bilgisayarın bulunduğu /24 ağlarda KobiChat sunucusu arar. Birden çok bulunursa
 * en kalabalık olan başa gelir (bir bilgisayarda yanlışlıkla açılmış boş sunucu seçilmesin).
 */
async function findLanServers(port) {
  const hosts = new Set();
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.internal || a.family !== "IPv4") continue;
      const prefix = a.address.split(".").slice(0, 3).join(".");
      for (let i = 1; i < 255; i++) hosts.add(`${prefix}.${i}`);
    }
  }
  const found = (await Promise.all([...hosts].map((h) => probe(h, port)))).filter(Boolean);
  return found.sort((a, b) => b.onlineUsers - a.onlineUsers);
}

module.exports = { findLanServers };
