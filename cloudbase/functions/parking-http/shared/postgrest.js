// 轻量零依赖 PostgREST 客户端（适配腾讯云 CloudBase PostgreSQL REST API）

function createPostgrestClient({ restUrl, apiKey, fetchFn = fetch }) {
  const base = String(restUrl || "").replace(/\/+$/, "");

  function headers(extra = {}) {
    return {
      "Content-Type": "application/json",
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
      ...extra,
    };
  }

  function buildUrl(table, queryParams = {}) {
    const url = new URL(`${base}/${table}`);
    for (const [k, v] of Object.entries(queryParams)) {
      if (v !== undefined && v !== null && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }
    return url.toString();
  }

  async function requestJson(url, options) {
    const resp = await fetchFn(url, {
      ...options,
      signal: AbortSignal.timeout(10000),
    });
    const text = await resp.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    if (!resp.ok) {
      const msg = (json && (json.message || json.error || json.hint)) || `PostgREST HTTP ${resp.status}`;
      throw new Error(msg);
    }
    return json;
  }

  return {
    async select(table, queryParams = {}) {
      const url = buildUrl(table, queryParams);
      const data = await requestJson(url, { method: "GET", headers: headers() });
      return Array.isArray(data) ? data : [];
    },

    async insert(table, row) {
      const url = buildUrl(table);
      const data = await requestJson(url, {
        method: "POST",
        headers: headers({ Prefer: "return=representation" }),
        body: JSON.stringify(row),
      });
      return Array.isArray(data) ? data[0] : data;
    },

    async update(table, queryParams, patch) {
      const url = buildUrl(table, queryParams);
      const data = await requestJson(url, {
        method: "PATCH",
        headers: headers({ Prefer: "return=representation" }),
        body: JSON.stringify(patch),
      });
      return Array.isArray(data) ? data : [];
    },

    async remove(table, queryParams) {
      const url = buildUrl(table, queryParams);
      await requestJson(url, {
        method: "DELETE",
        headers: headers({ Prefer: "return=minimal" }),
      });
    },
  };
}

module.exports = { createPostgrestClient };
