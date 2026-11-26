// 图片压缩与临时隔离桶上传封装（严禁直接上传至公开目录）
const config = require("./config");
const { callFunction } = require("./request");

function compressSingleImage(filePath) {
  return new Promise((resolve) => {
    wx.compressImage({
      src: filePath,
      quality: 75,
      compressedWidth: 1080,
      success: (res) => resolve(res.tempFilePath || filePath),
      fail: () => resolve(filePath),
    });
  });
}

function readFileAsArrayBuffer(filePath) {
  return new Promise((resolve, reject) => {
    const fs = wx.getFileSystemManager();
    fs.readFile({
      filePath,
      success: (res) => resolve(res.data),
      fail: (err) => reject(new Error(err.errMsg || "读取本地图片失败")),
    });
  });
}

function putToSignedUrl(signedUrl, arrayBuffer, contentType) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: signedUrl,
      method: "PUT",
      data: arrayBuffer,
      header: {
        "Content-Type": contentType,
      },
      timeout: 15000,
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve();
        } else {
          reject(new Error(`图片上传失败 (${res.statusCode})`));
        }
      },
      fail: () => reject(new Error("上传图片网络超时")),
    });
  });
}

async function compressAndUploadImages(tempFilePaths) {
  if (!Array.isArray(tempFilePaths) || tempFilePaths.length === 0) {
    return [];
  }

  // Mock 模式下直接压缩并返回本地路径，跳过远程上传
  if (config.USE_MOCK_DATA) {
    return Promise.all(tempFilePaths.map((p) => compressSingleImage(p)));
  }

  const uploadedPaths = [];
  for (const filePath of tempFilePaths) {
    const compressedPath = await compressSingleImage(filePath);
    const extMatch = compressedPath.match(/\.([a-zA-Z0-9]+)$/);
    const ext = extMatch ? extMatch[1].toLowerCase() : "jpg";
    const contentType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";

    const urlInfo = await callFunction(
      "create-upload-url",
      { ext },
      { requireAuth: true },
    );
    const buffer = await readFileAsArrayBuffer(compressedPath);
    await putToSignedUrl(urlInfo.signedUrl, buffer, contentType);
    uploadedPaths.push(urlInfo.path);
  }

  return uploadedPaths;
}

module.exports = {
  compressAndUploadImages,
};
