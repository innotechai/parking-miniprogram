// 腾讯位置服务 WebService API 封装（仅用于逆地理编码与地标转坐标，不拉取全量 POI）

export interface ReverseGeocodeResult {
  province: string;
  city: string;
  district: string;
  address: string;
}

export interface LandmarkLocationResult {
  lng: number;
  lat: number;
  title: string;
  address: string;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const MUNICIPALITIES = new Set(["北京市", "上海市", "天津市", "重庆市"]);

export async function reverseGeocode(
  lat: number,
  lng: number,
  key: string,
  fetchFn: FetchLike = fetch,
): Promise<ReverseGeocodeResult> {
  if (!key) {
    throw new Error("未配置腾讯位置服务 TENCENT_LBS_KEY");
  }

  const url = new URL("https://apis.map.qq.com/ws/geocoder/v1/");
  url.searchParams.set("location", `${lat},${lng}`);
  url.searchParams.set("key", key);
  url.searchParams.set("get_poi", "0");

  const resp = await fetchFn(url.toString(), {
    signal: AbortSignal.timeout(5000),
  });
  if (!resp.ok) {
    throw new Error(`腾讯位置服务请求失败: HTTP ${resp.status}`);
  }

  const json = (await resp.json()) as {
    status: number;
    message?: string;
    result?: {
      address?: string;
      address_component?: {
        province?: string;
        city?: string;
        district?: string;
      };
    };
  };

  if (json.status !== 0 || !json.result) {
    throw new Error(`逆地理编码失败: ${json.message ?? `status=${json.status}`}`);
  }

  const comp = json.result.address_component ?? {};
  const province = comp.province ?? "";
  // 直辖市场景下统一以“北京市/上海市”作为标准城市名
  const city = MUNICIPALITIES.has(province) ? province : comp.city || province;
  const district = comp.district ?? "";
  const address = json.result.address ?? "";

  return { province, city, district, address };
}

export async function geocodeLandmark(
  landmark: string,
  city: string,
  key: string,
  fetchFn: FetchLike = fetch,
): Promise<LandmarkLocationResult | null> {
  if (!landmark || !key) return null;

  try {
    const url = new URL("https://apis.map.qq.com/ws/place/v1/search");
    url.searchParams.set("keyword", landmark);
    url.searchParams.set("boundary", `region(${city || "全国"},0)`);
    url.searchParams.set("page_size", "1");
    url.searchParams.set("key", key);

    const resp = await fetchFn(url.toString(), {
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) return null;

    const json = (await resp.json()) as {
      status: number;
      data?: Array<{
        title?: string;
        address?: string;
        location?: { lng?: number; lat?: number };
      }>;
    };

    if (json.status !== 0 || !Array.isArray(json.data) || json.data.length === 0) {
      return null;
    }

    const first = json.data[0];
    if (
      typeof first.location?.lng !== "number" ||
      typeof first.location?.lat !== "number"
    ) {
      return null;
    }

    return {
      lng: first.location.lng,
      lat: first.location.lat,
      title: first.title ?? landmark,
      address: first.address ?? "",
    };
  } catch {
    // 地标解析失败不阻断搜索，安全回退为 null
    return null;
  }
}
