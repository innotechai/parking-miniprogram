const { CORRECTION_TYPES } = require("../../utils/constants");
const { callFunction } = require("../../utils/request");
const { compressAndUploadImages } = require("../../utils/upload");

Page({
  data: {
    parkingId: "",
    parkingName: "",
    typeOptions: CORRECTION_TYPES,
    selectedTypes: [],
    typeSelectedMap: {},
    content: "",
    localImages: [],
    submitting: false,
  },

  onLoad(options) {
    this.setData({
      parkingId: options.id || "",
      parkingName: options.name ? decodeURIComponent(options.name) : "目标停车场",
    });
  },

  onToggleType(e) {
    const code = e.currentTarget.dataset.code;
    const current = [...this.data.selectedTypes];
    const idx = current.indexOf(code);
    if (idx >= 0) current.splice(idx, 1);
    else current.push(code);

    const map = {};
    current.forEach((c) => { map[c] = true; });
    this.setData({ selectedTypes: current, typeSelectedMap: map });
  },

  onContentInput(e) {
    this.setData({ content: e.detail.value });
  },

  onChooseImages() {
    const remain = 3 - this.data.localImages.length;
    if (remain <= 0) return;

    wx.chooseMedia({
      count: remain,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (res) => {
        const files = (res.tempFiles || []).map((f) => f.tempFilePath);
        this.setData({
          localImages: [...this.data.localImages, ...files].slice(0, 3),
        });
      },
    });
  },

  onRemoveImage(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const next = [...this.data.localImages];
    next.splice(idx, 1);
    this.setData({ localImages: next });
  },

  async onSubmit() {
    if (this.data.submitting) return;
    const { parkingId, selectedTypes, content, localImages } = this.data;

    if (selectedTypes.length === 0) {
      wx.showToast({ title: "请至少选择一种纠错类型", icon: "none" });
      return;
    }
    if (content.trim().length < 10) {
      wx.showToast({ title: "纠错说明请至少填写10个字", icon: "none" });
      return;
    }

    this.setData({ submitting: true });
    wx.showLoading({ title: "AI 安全审核中...", mask: true });

    try {
      const tmpPaths = await compressAndUploadImages(localImages);
      await callFunction(
        "submit-correction",
        {
          parking_id: parkingId,
          types: selectedTypes,
          content: content.trim(),
          tmp_image_paths: tmpPaths,
        },
        { requireAuth: true },
      );

      wx.hideLoading();
      wx.showToast({ title: "感谢反馈！已提交核实", icon: "success" });
      setTimeout(() => {
        wx.navigateBack();
      }, 900);
    } catch (err) {
      wx.hideLoading();
      wx.showModal({
        title: "提交未通过",
        content: err.message || "提交纠错失败，请重试",
        showCancel: false,
      });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
