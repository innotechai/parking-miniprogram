// 微信云开发统一入口云函数：parking-api
const cloud = require("wx-server-sdk");
const { handleCloudEvent } = require("./router");

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
});

exports.main = async (event) => {
  try {
    return await handleCloudEvent(event, { cloud, env: process.env });
  } catch (err) {
    return {
      ok: false,
      code: "INTERNAL_ERROR",
      error: err instanceof Error ? err.message : "云函数执行异常",
    };
  }
};
