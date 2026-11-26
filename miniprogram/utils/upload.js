// 正式环境图片压缩与 DataURL/外链处理（供独立多模态 AI 同步审核）

function compressSingleImage(filePath) {
  return new Promise((resolve) => {
    wx.compressImage({
      src: filePath,
      quality: 70,
      compressedWidth: 1080,
      success: (res) => resolve(res.tempFilePath || filePath),
      fail: () => resolve(filePath),
    });
  });
}

function readAsDataUrl(filePath) {
  return new Promise((resolve, reject) => {
    const extMatch = filePath.match(/\.([a-zA-Z0-9]+)$/);
    const ext = extMatch ? extMatch[1].toLowerCase() : "jpeg";
    const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    const fs = wx.getFileSystemManager();
    fs.readFile({
      filePath,
      encoding: "base64",
      success: (res) => resolve(`data:${mime};base64,${res.data}`),
      fail: (err) => reject(new Error(err.errMsg || "读取本地图片失败")),
    });
  });
}

async function compressAndUploadImages(tempFilePaths) {
  if (!Array.isArray(tempFilePaths) || tempFilePaths.length === 0) {
    return [];
  }
  const results = [];
  for (const filePath of tempFilePaths) {
    const compressed = await compressSingleImage(filePath);
    const dataUrl = await readAsDataUrl(compressed);
    results.push(dataUrl);
  }
  return results;
}

async function uploadAvatar(tempFilePath) {
  const compressed = await new Promise((resolve) => {
    wx.compressImage({
      src: tempFilePath,
      quality: 65,
      compressedWidth: 240,
      success: (res) => resolve(res.tempFilePath || tempFilePath),
      fail: () => resolve(tempFilePath),
    });
  });
  return readAsDataUrl(compressed);
}

module.exports = {
  compressAndUploadImages,
  uploadAvatar,
};
