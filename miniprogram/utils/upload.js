// 图片压缩与微信云存储临时目录上传封装（审核未通过时由云函数立即物理删除）
const config = require("./config");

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

function uploadToWxCloud(filePath) {
  return new Promise((resolve, reject) => {
    const extMatch = filePath.match(/\.([a-zA-Z0-9]+)$/);
    const ext = extMatch ? extMatch[1].toLowerCase() : "jpg";
    const random = Math.random().toString(36).slice(2, 10);
    const cloudPath = `tmp/uploads/${Date.now()}_${random}.${ext}`;

    wx.cloud.uploadFile({
      cloudPath,
      filePath,
      success: (res) => {
        if (res.fileID) resolve(res.fileID);
        else reject(new Error("上传云存储未返回 fileID"));
      },
      fail: (err) => reject(new Error(err.errMsg || "上传图片到云存储失败")),
    });
  });
}

async function compressAndUploadImages(tempFilePaths) {
  if (!Array.isArray(tempFilePaths) || tempFilePaths.length === 0) {
    return [];
  }

  if (config.USE_MOCK_DATA) {
    return Promise.all(tempFilePaths.map((p) => compressSingleImage(p)));
  }

  const fileIds = [];
  for (const filePath of tempFilePaths) {
    const compressedPath = await compressSingleImage(filePath);
    const fileID = await uploadToWxCloud(compressedPath);
    fileIds.push(fileID);
  }
  return fileIds;
}

module.exports = {
  compressAndUploadImages,
};
