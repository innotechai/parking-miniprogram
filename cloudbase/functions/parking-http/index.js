// 腾讯云 CloudBase HTTP 云函数 / 云托管双模式入口
const http = require("http");
const { handleRequest } = require("./handler");

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

// 模式 1：腾讯云 CloudBase 云函数 / HTTP 网关触发入口
exports.main = async (event = {}) => {
  const method = (event.httpMethod || "POST").toUpperCase();
  if (method === "OPTIONS") {
    return { statusCode: 200, headers: CORS_HEADERS, body: "ok" };
  }

  try {
    const bodyObj =
      typeof event.body === "string"
        ? JSON.parse(event.body || "{}")
        : event.body && typeof event.body === "object"
          ? event.body
          : event;

    const result = await handleRequest({
      action: bodyObj.action || "",
      payload: bodyObj.payload || {},
      headers: event.headers || {},
    });

    return {
      statusCode: result.statusCode,
      headers: CORS_HEADERS,
      body: JSON.stringify(result.body),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        ok: false,
        code: "INTERNAL_ERROR",
        error: err instanceof Error ? err.message : "服务内部异常",
      }),
    };
  }
};

// 模式 2：直接 `node index.js` 运行（适用于云托管容器或本地联调）
if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const server = http.createServer((req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(200, CORS_HEADERS);
      res.end("ok");
      return;
    }

    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", async () => {
      try {
        const bodyObj = raw ? JSON.parse(raw) : {};
        const result = await handleRequest({
          action: bodyObj.action || "",
          payload: bodyObj.payload || {},
          headers: req.headers,
        });
        res.writeHead(result.statusCode, CORS_HEADERS);
        res.end(JSON.stringify(result.body));
      } catch (err) {
        res.writeHead(500, CORS_HEADERS);
        res.end(
          JSON.stringify({
            ok: false,
            code: "INTERNAL_ERROR",
            error: err instanceof Error ? err.message : "服务异常",
          }),
        );
      }
    });
  });

  server.listen(port, () => {
    console.log(`[parking-http] listening on :${port}`);
  });
}
