// 小程序全局配置（微信云开发版）
// 1. 在微信开发者工具中开通「云开发」，复制你的云环境 ID 填入下方 CLOUD_ENV_ID
// 2. 右键 cloudfunctions/parking-api 选择「上传并部署：云端安装依赖」
// 3. 在未填写真实云环境 ID 时，自动开启本地 Mock 演示模式以便预览全流程
const CLOUD_ENV_ID = "YOUR_CLOUD_ENV_ID";
const CLOUD_FUNCTION_NAME = "parking-api";

const isPlaceholder = !CLOUD_ENV_ID || CLOUD_ENV_ID.includes("YOUR_CLOUD_ENV_ID");

module.exports = {
  CLOUD_ENV_ID,
  CLOUD_FUNCTION_NAME,
  USE_MOCK_DATA: isPlaceholder,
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
