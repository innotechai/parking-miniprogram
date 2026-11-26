// 小程序应用入口：管理全局城市、定位坐标与用户登录态
const config = require("./utils/config");
const { callFunction, ensureLogin, getStoredUser } = require("./utils/request");
const { detectCityAndCoords } = require("./utils/location");

App({
  globalData: {
    user: null,
    currentCity: config.DEFAULT_CITY,
    coords: config.DEFAULT_COORDS,
    located: false,
    useMockData: config.USE_MOCK_DATA,
    needRefreshHome: false,
  },

  onLaunch() {
    const cachedUser = getStoredUser();
    if (cachedUser) {
      this.globalData.user = cachedUser;
    } else {
      // 静默尝试登录，失败不阻塞首页逛车场
      ensureLogin()
        .then((user) => {
          this.globalData.user = user;
        })
        .catch(() => {});
    }
  },

  async initLocation() {
    const result = await detectCityAndCoords(callFunction);
    this.globalData.currentCity = result.city;
    this.globalData.coords = result.coords;
    this.globalData.located = result.located;
    return result;
  },
});
