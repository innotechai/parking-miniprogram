// 小程序全局配置：已连接新建的 Supabase 项目（parking-miniprogram）
const SUPABASE_URL = "https://afnzsfaoxgacdrdmdgcq.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_X8B64htGC8YAfhY4LqzZtg_kwepkf1D";

const isPlaceholder =
  !SUPABASE_URL ||
  SUPABASE_URL.includes("YOUR_PROJECT_REF") ||
  !SUPABASE_ANON_KEY ||
  SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY");

module.exports = {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  // 当尚未配置真实 Supabase URL 与 Key 时，自动启用本地交互式 Mock 模式
  USE_MOCK_DATA: isPlaceholder,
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
