// 统一网络请求封装：自动附加 JWT、遇 401 静默重登重试、未配置线上地址时无感走 Mock 模式
const config = require("./config");
const { handleMockCall } = require("./mock-data");

const TOKEN_STORAGE_KEY = "parking_jwt_token";
const USER_STORAGE_KEY = "parking_user_profile";

function getStoredToken() {
  return wx.getStorageSync(TOKEN_STORAGE_KEY) || "";
}

function getStoredUser() {
  return wx.getStorageSync(USER_STORAGE_KEY) || null;
}

function saveAuthSession(token, user) {
  wx.setStorageSync(TOKEN_STORAGE_KEY, token);
  wx.setStorageSync(USER_STORAGE_KEY, user);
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
        else reject(new Error("获取微信登录凭证失败"));
      },
      fail: reject,
    });
  });
}

function requestEdgeRaw(functionName, data, token) {
  return new Promise((resolve, reject) => {
    const url = `${config.SUPABASE_URL.replace(/\/+$/, "")}/functions/v1/${functionName}`;
    const headers = {
      "Content-Type": "application/json",
      apikey: config.SUPABASE_ANON_KEY,
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    wx.request({
      url,
      method: "POST",
      data,
      header: headers,
      timeout: 15000,
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
          return;
        }
        const errMsg = (res.data && res.data.error) || `请求失败 (${res.statusCode})`;
        const err = new Error(errMsg);
        err.statusCode = res.statusCode;
        err.code = res.data && res.data.code;
        reject(err);
      },
      fail: (err) => {
        reject(new Error(err.errMsg || "网络连接异常，请检查网络"));
      },
    });
  });
}

async function ensureLogin(nickname) {
  if (config.USE_MOCK_DATA) {
    const res = await handleMockCall("auth-wechat", { nickname });
    saveAuthSession(res.token, res.user);
    return res.user;
  }

  const code = await wxLogin();
  const res = await requestEdgeRaw("auth-wechat", { code, nickname }, "");
  saveAuthSession(res.token, res.user);
  return res.user;
}

async function callFunction(functionName, payload = {}, options = {}) {
  if (config.USE_MOCK_DATA) {
    return handleMockCall(functionName, payload);
  }

  let token = getStoredToken();
  if (options.requireAuth && !token) {
    await ensureLogin();
    token = getStoredToken();
  }

  try {
    return await requestEdgeRaw(functionName, payload, token);
  } catch (err) {
    // 若遇 401 失效，自动静默重新登录并重试一次
    if (err.statusCode === 401 && !options._retried) {
      clearAuthSession();
      await ensureLogin();
      const newToken = getStoredToken();
      return requestEdgeRaw(functionName, payload, newToken);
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
