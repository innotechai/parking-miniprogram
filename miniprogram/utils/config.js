// 小程序正式环境全局配置（腾讯云 CloudBase PostgreSQL 环境：glad-toad）
// 在 CloudBase 控制台「HTTP 网关」绑定 parking-http 云函数后，将下方 API_BASE_URL 核对为控制台显示的实际触发地址
const CLOUDBASE_ENV_ID = "glad-toad-d4gj6wgsq3c47543b";
const API_BASE_URL = "https://glad-toad-d4gj6wgsq3c47543b-1340308396.ap-shanghai.app.tcloudbase.com/parking-api";

module.exports = {
  CLOUDBASE_ENV_ID,
  API_BASE_URL,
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
