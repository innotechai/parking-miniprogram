// 定位与逆地理编码封装：优先精确定位，自动降级模糊定位，最后兜底预设默认城市
const config = require("./config");

function callWxLocation(apiName) {
  return new Promise((resolve, reject) => {
    if (typeof wx[apiName] !== "function") {
      reject(new Error(`${apiName} 不可用`));
      return;
    }
    wx[apiName]({
      type: "gcj02",
      success: (res) => resolve({ lng: res.longitude, lat: res.latitude }),
      fail: (err) => reject(err),
    });
  });
}

async function getCurrentCoords() {
  try {
    return await callWxLocation("getLocation");
  } catch {
    try {
      return await callWxLocation("getFuzzyLocation");
    } catch {
      return null;
    }
  }
}

async function detectCityAndCoords(callFunction) {
  const coords = await getCurrentCoords();
  if (!coords) {
    return {
      city: config.DEFAULT_CITY,
      coords: config.DEFAULT_COORDS,
      located: false,
    };
  }

  try {
    const res = await callFunction("lbs-proxy", {
      action: "reverse_geocode",
      lat: coords.lat,
      lng: coords.lng,
    });
    return {
      city: res.city || config.DEFAULT_CITY,
      district: res.district || "",
      address: res.address || "",
      coords,
      located: true,
    };
  } catch {
    return {
      city: config.DEFAULT_CITY,
      coords,
      located: true,
    };
  }
}

module.exports = {
  getCurrentCoords,
  detectCityAndCoords,
};
