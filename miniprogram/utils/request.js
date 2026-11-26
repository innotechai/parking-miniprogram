// 正式环境统一请求封装（直连微信云开发 wx.cloud.callFunction）
const config = require("./config");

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
      reject(new Error("当前基础库不支持微信云开发，请升级微信客户端"));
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
        reject(new Error(err.errMsg || "云函数调用失败，请确认已部署 parking-api 云函数"));
      },
    });
  });
}

async function ensureLogin(profile = {}) {
  const payload =
    typeof profile === "string"
      ? { nickname: profile }
      : {
          nickname: profile && profile.nickname ? profile.nickname : undefined,
          avatar_url: profile && profile.avatar_url ? profile.avatar_url : undefined,
        };
  const res = await callWxCloudFunction("auth-wechat", payload);
  if (res.user) {
    saveAuthSession("", res.user);
  }
  return res.user;
}

async function callFunction(functionName, payload = {}) {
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
