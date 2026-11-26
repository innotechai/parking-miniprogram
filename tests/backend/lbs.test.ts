import test from "node:test";
import assert from "node:assert/strict";
import {
  reverseGeocode,
  geocodeLandmark,
} from "../../supabase/functions/_shared/lbs.ts";

test("逆地理编码正确解析普通地级市（深圳市南山区）", async () => {
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        status: 0,
        result: {
          address: "广东省深圳市南山区科苑南路2888号",
          address_component: {
            province: "广东省",
            city: "深圳市",
            district: "南山区",
          },
        },
      }),
      { status: 200 },
    );

  const res = await reverseGeocode(22.5177, 113.9499, "TEST_KEY", mockFetch);
  assert.equal(res.city, "深圳市");
  assert.equal(res.district, "南山区");
  assert.equal(res.province, "广东省");
  assert.equal(res.address, "广东省深圳市南山区科苑南路2888号");
});

test("逆地理编码正确兼容直辖市（北京市朝阳区）", async () => {
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        status: 0,
        result: {
          address: "北京市朝阳区建国门外大街1号",
          address_component: {
            province: "北京市",
            city: "北京市",
            district: "朝阳区",
          },
        },
      }),
      { status: 200 },
    );

  const res = await reverseGeocode(39.9096, 116.4586, "TEST_KEY", mockFetch);
  assert.equal(res.city, "北京市");
  assert.equal(res.district, "朝阳区");
});

test("腾讯位置服务返回错误状态时抛出清晰错误", async () => {
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        status: 121,
        message: "Key daily quota exceeded",
      }),
      { status: 200 },
    );

  await assert.rejects(
    () => reverseGeocode(39.9, 116.4, "TEST_KEY", mockFetch),
    /Key daily quota exceeded/,
  );
});

test("地标转坐标正常返回 GCJ-02 坐标，无匹配或异常时安全返回 null", async () => {
  const okFetch = async (input: string | URL | Request) => {
    const url = String(input);
    assert.match(url, /apis\.map\.qq\.com\/ws\/place\/v1\/search/);
    return new Response(
      JSON.stringify({
        status: 0,
        data: [
          {
            title: "深圳湾万象城",
            address: "广东省深圳市南山区科苑南路2888号",
            location: { lng: 113.9499, lat: 22.5177 },
          },
        ],
      }),
      { status: 200 },
    );
  };

  const found = await geocodeLandmark("万象城", "深圳市", "TEST_KEY", okFetch);
  assert.deepEqual(found, {
    lng: 113.9499,
    lat: 22.5177,
    title: "深圳湾万象城",
    address: "广东省深圳市南山区科苑南路2888号",
  });

  const failFetch = async () => {
    throw new Error("Network timeout");
  };
  const notFound = await geocodeLandmark("万象城", "深圳市", "TEST_KEY", failFetch);
  assert.equal(notFound, null);
});
