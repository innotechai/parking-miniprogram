// 小程序应用入口（正式环境模式：自动初始化微信云开发并完成微信登录）
const config = require("./utils/config");
const { callFunction, ensureLogin, getStoredUser } = require("./utils/request");
const { detectCityAndCoords } = require("./utils/location");

App({
  globalData: {
    user: null,
    currentCity: config.DEFAULT_CITY,
    coords: config.DEFAULT_COORDS,
    located: false,
    needRefreshHome: false,
  },

  onLaunch() {
    if (wx.cloud) {
      const initOpts = { traceUser: true };
      if (config.CLOUD_ENV_ID) {
        initOpts.env = config.CLOUD_ENV_ID;
      }
      wx.cloud.init(initOpts);
    }

    const cachedUser = getStoredUser();
    if (cachedUser) {
      this.globalData.user = cachedUser;
    }

    // 静默同步微信云开发真实身份与最新积分/会员状态
    ensureLogin()
      .then((user) => {
        if (user) {
          this.globalData.user = user;
        }
      })
      .catch(() => {});
  },

  async initLocation() {
    const result = await detectCityAndCoords(callFunction);
    this.globalData.currentCity = result.city;
    this.globalData.coords = result.coords;
    this.globalData.located = result.located;
    return result;
  },
});
