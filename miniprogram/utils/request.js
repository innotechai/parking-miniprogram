// 统一请求封装（微信云开发版）：直连 wx.cloud.callFunction，免 JWT 刷新，未配云环境时自动走本地 Mock
const config = require("./config");
const { handleMockCall } = require("./mock-data");

const USER_STORAGE_KEY = "parking_user_profile";

function getStoredToken() {
  return "";
}

function getStoredUser() {
  return wx.getStorageSync(USER_STORAGE_KEY) || null;
}

function saveAuthSession(_token, user) {
  if (user) {
    wx.setStorageSync(USER_STORAGE_KEY, user);
  }
}

function clearAuthSession() {
  wx.removeStorageSync(USER_STORAGE_KEY);
}

function callWxCloudFunction(action, payload) {
  return new Promise((resolve, reject) => {
    if (!wx.cloud || typeof wx.cloud.callFunction !== "function") {
      reject(new Error("当前基础库不支持微信云开发，请升级微信版本"));
      return;
    }

    wx.cloud.callFunction({
      name: config.CLOUD_FUNCTION_NAME,
      data: { action, payload },
      success: (res) => {
        const result = res.result;
        if (!result || typeof result !== "object") {
          reject(new Error("云函数返回格式异常"));
          return;
        }
        if (result.ok === false) {
          const err = new Error(result.error || "请求失败");
          err.code = result.code;
          reject(err);
          return;
        }
        resolve(result.data !== undefined ? result.data : result);
      },
      fail: (err) => {
        reject(new Error(err.errMsg || "云函数调用失败，请检查网络或云环境配置"));
      },
    });
  });
}

async function ensureLogin(nickname) {
  if (config.USE_MOCK_DATA) {
    const res = await handleMockCall("auth-wechat", { nickname });
    saveAuthSession("", res.user);
    return res.user;
  }

  const res = await callWxCloudFunction("auth-wechat", { nickname });
  if (res.user) {
    saveAuthSession("", res.user);
  }
  return res.user;
}

async function callFunction(functionName, payload = {}) {
  if (config.USE_MOCK_DATA) {
    return handleMockCall(functionName, payload);
  }
  return callWxCloudFunction(functionName, payload);
}

module.exports = {
  callFunction,
  ensureLogin,
  getStoredToken,
  getStoredUser,
  saveAuthSession,
  clearAuthSession,
};
