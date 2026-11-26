// 小程序正式环境全局配置（微信云开发版）
// CLOUD_ENV_ID 留空 "" 时自动使用微信开发者工具/小程序绑定的默认云开发环境；
// 若有多个云环境，请填入指定环境 ID（例如 "cloud1-xxxxxxxx"）
const CLOUD_ENV_ID = "";
const CLOUD_FUNCTION_NAME = "parking-api";

module.exports = {
  CLOUD_ENV_ID,
  CLOUD_FUNCTION_NAME,
  USE_MOCK_DATA: false,
  // 微信流量主广告位 ID（开通流量主后填入；会员自动隐藏所有广告）
  AD_UNIT_ID_HOME: "",
  AD_UNIT_ID_DETAIL: "",
  DEFAULT_CITY: "北京市",
  DEFAULT_COORDS: { lng: 116.4586, lat: 39.9096 },
  SUPPORTED_CITIES: ["北京市", "深圳市", "上海市", "广州市"],
  CITY_CENTER_COORDS: {
    北京市: { lng: 116.4074, lat: 39.9042 },
    深圳市: { lng: 114.0579, lat: 22.5431 },
    上海市: { lng: 121.4737, lat: 31.2304 },
    广州市: { lng: 113.2644, lat: 23.1291 },
  },
};
