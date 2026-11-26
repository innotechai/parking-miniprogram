import test from "node:test";
import assert from "node:assert/strict";
import { runSyncModeration } from "../../supabase/functions/_shared/moderation.ts";

const AI_CONFIG = {
  apiBaseUrl: "https://api.example.com/v1",
  apiKey: "test-ai-key",
  textModel: "qwen-turbo",
  visionModel: "qwen-vl-plus",
  timeoutMs: 3000,
};

test("文本与多张图片均合规时放行（且不请求任何腾讯安全接口）", async () => {
  const requestedUrls: string[] = [];
  const mockFetch = async (input: string | URL | Request) => {
    const url = String(input);
    requestedUrls.push(url);
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({ pass: true, category: "safe", reason: "合规内容" }),
            },
          },
        ],
      }),
      { status: 200 },
    );
  };

  const result = await runSyncModeration({
    textPayload: "深圳湾万象城地下车库，前30分钟免费，B2层超充免停2小时",
    signedImageUrls: ["https://storage.example.com/1.jpg", "https://storage.example.com/2.jpg"],
    config: AI_CONFIG,
    fetchFn: mockFetch,
  });

  assert.equal(result.passed, true);
  assert.equal(result.action, "pass");
  assert.equal(requestedUrls.length, 3);
  for (const url of requestedUrls) {
    assert.doesNotMatch(url, /weixin\.qq\.com|tencentcloudapi\.com/i);
  }
});

test("文本包含涉政或涉毒等违规内容时同步拦截", async () => {
  const mockFetch = async (_input: string | URL | Request, init?: RequestInit) => {
    const body = String(init?.body ?? "");
    const isTextCall = !body.includes("image_url");
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify(
                isTextCall
                  ? { pass: false, category: "politics", reason: "包含违规涉政敏感内容" }
                  : { pass: true, category: "safe", reason: "ok" },
              ),
            },
          },
        ],
      }),
      { status: 200 },
    );
  };

  const result = await runSyncModeration({
    textPayload: "模拟违规涉政广告文本",
    signedImageUrls: ["https://storage.example.com/1.jpg"],
    config: AI_CONFIG,
    fetchFn: mockFetch,
  });

  assert.equal(result.passed, false);
  assert.equal(result.action, "blocked");
  assert.match(result.reason, /涉政/);
});

test("任意一张图片包含涉黄或二维码引流时整体同步拦截", async () => {
  const mockFetch = async (_input: string | URL | Request, init?: RequestInit) => {
    const body = String(init?.body ?? "");
    const isBadImage = body.includes("bad.jpg");
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify(
                isBadImage
                  ? { pass: false, category: "porn", reason: "图片含违规低俗信息" }
                  : { pass: true, category: "safe", reason: "ok" },
              ),
            },
          },
        ],
      }),
      { status: 200 },
    );
  };

  const result = await runSyncModeration({
    textPayload: "正常停车场描述",
    signedImageUrls: ["https://storage.example.com/good.jpg", "https://storage.example.com/bad.jpg"],
    config: AI_CONFIG,
    fetchFn: mockFetch,
  });

  assert.equal(result.passed, false);
  assert.equal(result.action, "blocked");
  assert.match(result.reason, /低俗/);
});

test("外部多模态 AI 接口异常或超时时严格 Fail-Closed 拦截", async () => {
  const failFetch = async () => new Response("Service Unavailable", { status: 503 });

  const result1 = await runSyncModeration({
    textPayload: "正常停车场描述",
    signedImageUrls: [],
    config: AI_CONFIG,
    fetchFn: failFetch,
  });

  assert.equal(result1.passed, false);
  assert.equal(result1.action, "error_blocked");
  assert.match(result1.reason, /安全审核服务/);

  const invalidJsonFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: "非JSON回答" } }],
      }),
      { status: 200 },
    );

  const result2 = await runSyncModeration({
    textPayload: "正常停车场描述",
    signedImageUrls: [],
    config: AI_CONFIG,
    fetchFn: invalidJsonFetch,
  });

  assert.equal(result2.passed, false);
  assert.equal(result2.action, "error_blocked");
});
