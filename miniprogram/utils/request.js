// 正式环境统一请求封装（连接腾讯云 CloudBase HTTP 网关 + wx.login JWT 自动续期）
const config = require("./config");

const TOKEN_STORAGE_KEY = "parking_jwt_token";
const USER_STORAGE_KEY = "parking_user_profile";

function getStoredToken() {
  return wx.getStorageSync(TOKEN_STORAGE_KEY) || "";
}

function getStoredUser() {
  return wx.getStorageSync(USER_STORAGE_KEY) || null;
}

function saveAuthSession(token, user) {
  if (token) wx.setStorageSync(TOKEN_STORAGE_KEY, token);
  if (user) wx.setStorageSync(USER_STORAGE_KEY, user);
}

function clearAuthSession() {
  wx.removeStorageSync(TOKEN_STORAGE_KEY);
  wx.removeStorageSync(USER_STORAGE_KEY);
}

function wxLogin() {
  return new Promise((resolve, reject) => {
    wx.login({
      success: (res) => {
        if (res.code) resolve(res.code);
        else reject(new Error("获取微信登录 code 失败"));
      },
      fail: (err) => reject(new Error(err.errMsg || "微信登录调用失败")),
    });
  });
}

function requestGatewayRaw(action, payload, token) {
  return new Promise((resolve, reject) => {
    const headers = { "Content-Type": "application/json" };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    wx.request({
      url: config.API_BASE_URL,
      method: "POST",
      data: { action, payload },
      header: headers,
      timeout: 15000,
      success: (res) => {
        const body = res.data;
        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (body && body.ok === false) {
            const err = new Error(body.error || "请求失败");
            err.statusCode = res.statusCode;
            err.code = body.code;
            reject(err);
            return;
          }
          resolve(body && body.data !== undefined ? body.data : body);
          return;
        }
        const errMsg = (body && body.error) || `接口请求失败 (${res.statusCode})`;
        const err = new Error(errMsg);
        err.statusCode = res.statusCode;
        err.code = body && body.code;
        reject(err);
      },
      fail: (err) => {
        reject(new Error(err.errMsg || "网络连接失败，请确认已配置 CloudBase HTTP 网关地址与合法域名"));
      },
    });
  });
}

async function ensureLogin(profile = {}) {
  const code = await wxLogin();
  const payload =
    typeof profile === "string"
      ? { code, nickname: profile }
      : {
          code,
          nickname: profile && profile.nickname ? profile.nickname : undefined,
          avatar_url: profile && profile.avatar_url ? profile.avatar_url : undefined,
        };
  const res = await requestGatewayRaw("auth-wechat", payload, "");
  saveAuthSession(res.token, res.user);
  return res.user;
}

async function callFunction(functionName, payload = {}, options = {}) {
  let token = getStoredToken();
  if (options.requireAuth && !token) {
    await ensureLogin();
    token = getStoredToken();
  }

  try {
    return await requestGatewayRaw(functionName, payload, token);
  } catch (err) {
    // 遇 401 自动重新 wx.login 刷新 JWT 并重试一次
    if (err.statusCode === 401 && !options._retried) {
      clearAuthSession();
      await ensureLogin();
      const newToken = getStoredToken();
      return requestGatewayRaw(functionName, payload, newToken);
    }
    throw err;
  }
}

module.exports = {
  callFunction,
  ensureLogin,
  getStoredToken,
  getStoredUser,
  saveAuthSession,
  clearAuthSession,
};
