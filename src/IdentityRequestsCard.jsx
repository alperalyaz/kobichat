import React, { useCallback, useEffect, useState } from "react";

/**
 * Sunucunun anahtarını tanımadığı bilgisayarlar. Sunucu bu listeyi yalnızca kendi
 * bilgisayarına verir; başka bilgisayarda ve bekleyen yokken kart görünmez.
 */
export function IdentityRequestsCard({ baseUrl, t, locale }) {
  const [requests, setRequests] = useState([]);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${baseUrl}/api/auth/requests`, { cache: "no-store" });
      const data = res.ok ? await res.json() : null;
      setRequests(Array.isArray(data?.requests) ? data.requests : []);
    } catch {
      setRequests([]);
    }
  }, [baseUrl]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  }, [load]);

  async function allow(id) {
    try {
      await fetch(`${baseUrl}/api/auth/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id })
      });
    } catch {
      // liste yenilenince istek hâlâ görünür
    }
    await load();
  }

  if (requests.length === 0) return null;
  return (
    <div className="settings-card">
      <span className="settings-section-label">{t("identitySection")}</span>
      <div className="field-hint">{t("identityHint")}</div>
      {requests.map((r) => (
        <div key={r.id} className="identity-request">
          <span>
            <strong>{r.displayName}</strong>
            <span className="field-hint">
              {" "}
              {String(r.ip).replace(/^::ffff:/, "")} · {new Date(r.at).toLocaleString(locale)}
            </span>
          </span>
          <button type="button" className="btn" onClick={() => void allow(r.id)}>
            {t("identityAllow")}
          </button>
        </div>
      ))}
    </div>
  );
}
