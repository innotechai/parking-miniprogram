// 腾讯位置服务 WebService API 封装（仅用于逆地理编码与地标转坐标）
const MUNICIPALITIES = new Set(["北京市", "上海市", "天津市", "重庆市"]);

async function reverseGeocode(lat, lng, key, fetchFn = fetch) {
  if (!key) {
    throw new Error("未配置腾讯位置服务 TENCENT_LBS_KEY");
  }
  const url = new URL("https://apis.map.qq.com/ws/geocoder/v1/");
  url.searchParams.set("location", `${lat},${lng}`);
  url.searchParams.set("key", key);
  url.searchParams.set("get_poi", "0");

  const resp = await fetchFn(url.toString(), { signal: AbortSignal.timeout(5000) });
  if (!resp.ok) throw new Error(`腾讯位置服务请求失败: HTTP ${resp.status}`);

  const json = await resp.json();
  if (json.status !== 0 || !json.result) {
    throw new Error(`逆地理编码失败: ${json.message || `status=${json.status}`}`);
  }

  const comp = json.result.address_component || {};
  const province = comp.province || "";
  const city = MUNICIPALITIES.has(province) ? province : comp.city || province;
  return {
    province,
    city,
    district: comp.district || "",
    address: json.result.address || "",
  };
}

async function geocodeLandmark(landmark, city, key, fetchFn = fetch) {
  if (!landmark || !key) return null;
  try {
    const url = new URL("https://apis.map.qq.com/ws/place/v1/search");
    url.searchParams.set("keyword", landmark);
    url.searchParams.set("boundary", `region(${city || "全国"},0)`);
    url.searchParams.set("page_size", "1");
    url.searchParams.set("key", key);

    const resp = await fetchFn(url.toString(), { signal: AbortSignal.timeout(4000) });
    if (!resp.ok) return null;

    const json = await resp.json();
    if (json.status !== 0 || !Array.isArray(json.data) || json.data.length === 0) {
      return null;
    }
    const first = json.data[0];
    if (typeof first.location?.lng !== "number" || typeof first.location?.lat !== "number") {
      return null;
    }
    return {
      lng: first.location.lng,
      lat: first.location.lat,
      title: first.title || landmark,
      address: first.address || "",
    };
  } catch {
    return null;
  }
}

module.exports = { reverseGeocode, geocodeLandmark };
