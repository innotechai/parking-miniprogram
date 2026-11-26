const { POLICY_TAGS, CHARGER_TYPES } = require("../../utils/constants");
const { callFunction } = require("../../utils/request");
const { compressAndUploadImages } = require("../../utils/upload");

function buildInitialForm() {
  return {
    name: "",
    city: "",
    district: "",
    address: "",
    lng: null,
    lat: null,
    fee_desc: "",
    hourly_price: "",
    daily_cap: "",
    monthly_price: "",
    estimated_spaces: "",
    has_charger: true,
    charger_types: ["fast"],
    policy_tags: [],
    custom_tag_input: "",
    description: "",
  };
}

Page({
  data: {
    form: buildInitialForm(),
    presetPolicies: POLICY_TAGS,
    chargerOptions: CHARGER_TYPES,
    customTags: [],
    policySelectedMap: {},
    chargerSelectedMap: { fast: true },
    localImages: [],
    submitting: false,
  },

  onChooseLocation() {
    wx.chooseLocation({
      success: async (res) => {
        const lng = res.longitude;
        const lat = res.latitude;
        const fallbackName = res.name || "";
        const rawAddr = res.address || res.name || "";

        this.setData({
          "form.lng": lng,
          "form.lat": lat,
          "form.address": rawAddr,
          "form.name": this.data.form.name || fallbackName,
        });

        // 1. 逆地理编码取标准城市与区县
        try {
          const geo = await callFunction("lbs-proxy", {
            action: "reverse_geocode",
            lat,
            lng,
          });
          this.setData({
            "form.city": geo.city || getApp().globalData.currentCity,
            "form.district": geo.district || "",
            "form.address": rawAddr || geo.address,
          });
        } catch {
          this.setData({
            "form.city": getApp().globalData.currentCity,
          });
        }

        // 2. 100 米内重复停车场防重提示
        try {
          const dupRes = await callFunction("search-parking", {
            mode: "nearby_duplicates",
            lng,
            lat,
            radius_m: 100,
          });
          const dups = dupRes.duplicates || [];
          if (dups.length > 0) {
            const first = dups[0];
            wx.showModal({
              title: "附近已有相似停车场",
              content: `距离此位置 ${Math.round(first.distance_m)}m 处已有「${first.name}」，是否是同一个车场？`,
              confirmText: "去纠错",
              cancelText: "继续发布",
              success: (modalRes) => {
                if (modalRes.confirm) {
                  wx.navigateTo({
                    url: `/pages/correction/correction?id=${first.id}&name=${encodeURIComponent(first.name)}`,
                  });
                }
              },
            });
          }
        } catch {
          // 防重接口失败不阻塞发布流程
        }
      },
      fail: (err) => {
        if (err && err.errMsg && err.errMsg.includes("cancel")) return;
        wx.showToast({ title: "请在设置中开启位置权限后再选点", icon: "none" });
      },
    });
  },

  onFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ [`form.${field}`]: e.detail.value });
  },

  onToggleHasCharger(e) {
    const hasCharger = Boolean(e.detail.value);
    const chargerTypes = hasCharger ? this.data.form.charger_types : [];
    const map = {};
    chargerTypes.forEach((c) => { map[c] = true; });
    this.setData({
      "form.has_charger": hasCharger,
      "form.charger_types": chargerTypes,
      chargerSelectedMap: map,
    });
  },

  onToggleChargerType(e) {
    const code = e.currentTarget.dataset.code;
    const current = [...this.data.form.charger_types];
    const idx = current.indexOf(code);
    if (idx >= 0) current.splice(idx, 1);
    else current.push(code);

    const map = {};
    current.forEach((c) => { map[c] = true; });
    this.setData({
      "form.charger_types": current,
      chargerSelectedMap: map,
    });
  },

  onTogglePolicyTag(e) {
    const code = e.currentTarget.dataset.code;
    const current = [...this.data.form.policy_tags];
    const idx = current.indexOf(code);
    if (idx >= 0) current.splice(idx, 1);
    else current.push(code);

    const map = {};
    current.forEach((c) => { map[c] = true; });
    this.setData({
      "form.policy_tags": current,
      policySelectedMap: map,
    });
  },

  onAddCustomTag() {
    const raw = (this.data.form.custom_tag_input || "").trim();
    if (!raw) return;
    if (raw.length > 12) {
      wx.showToast({ title: "自定义标签不超过12个字", icon: "none" });
      return;
    }
    const allTags = [...this.data.form.policy_tags];
    if (!allTags.includes(raw)) {
      allTags.push(raw);
    }
    const customTags = this.data.customTags.includes(raw)
      ? this.data.customTags
      : [...this.data.customTags, raw];

    const map = {};
    allTags.forEach((c) => { map[c] = true; });

    this.setData({
      "form.policy_tags": allTags,
      "form.custom_tag_input": "",
      customTags,
      policySelectedMap: map,
    });
  },

  onRemoveCustomTag(e) {
    const tag = e.currentTarget.dataset.tag;
    const nextTags = this.data.form.policy_tags.filter((t) => t !== tag);
    const nextCustom = this.data.customTags.filter((t) => t !== tag);
    const map = {};
    nextTags.forEach((c) => { map[c] = true; });
    this.setData({
      "form.policy_tags": nextTags,
      customTags: nextCustom,
      policySelectedMap: map,
    });
  },

  onChooseImages() {
    const remain = 6 - this.data.localImages.length;
    if (remain <= 0) return;

    wx.chooseMedia({
      count: remain,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (res) => {
        const files = (res.tempFiles || []).map((f) => f.tempFilePath);
        this.setData({
          localImages: [...this.data.localImages, ...files].slice(0, 6),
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
    const { form, localImages } = this.data;

    if (!form.name.trim() || form.name.trim().length < 2) {
      wx.showToast({ title: "请填写至少2个字的停车场名称", icon: "none" });
      return;
    }
    if (!form.lng || !form.lat || !form.address.trim()) {
      wx.showToast({ title: "请先在地图上选择停车场位置", icon: "none" });
      return;
    }
    if (!form.fee_desc.trim()) {
      wx.showToast({ title: "请填写收费标准说明", icon: "none" });
      return;
    }
    if (form.has_charger && form.charger_types.length === 0) {
      wx.showToast({ title: "请至少选择一种充电桩类型", icon: "none" });
      return;
    }

    this.setData({ submitting: true });
    wx.showLoading({ title: "AI 安全审核中...", mask: true });

    try {
      const tmpPaths = await compressAndUploadImages(localImages);
      const res = await callFunction(
        "submit-parking",
        {
          name: form.name.trim(),
          city: form.city || getApp().globalData.currentCity,
          district: form.district,
          address: form.address.trim(),
          lng: form.lng,
          lat: form.lat,
          fee_desc: form.fee_desc.trim(),
          hourly_price: form.hourly_price,
          daily_cap: form.daily_cap,
          monthly_price: form.monthly_price,
          estimated_spaces: form.estimated_spaces,
          has_charger: form.has_charger,
          charger_types: form.has_charger ? form.charger_types : [],
          policy_tags: form.policy_tags,
          description: form.description.trim(),
          tmp_image_paths: tmpPaths,
        },
        { requireAuth: true },
      );

      wx.hideLoading();
      getApp().globalData.needRefreshHome = true;

      wx.showToast({
        title: "发布成功！已展示",
        icon: "success",
      });

      const createdId = res.parking && res.parking.id;
      this.setData({
        form: buildInitialForm(),
        customTags: [],
        policySelectedMap: {},
        chargerSelectedMap: { fast: true },
        localImages: [],
      });

      if (createdId) {
        setTimeout(() => {
          wx.navigateTo({ url: `/pages/detail/detail?id=${createdId}` });
        }, 600);
      }
    } catch (err) {
      wx.hideLoading();
      wx.showModal({
        title: "提交未通过",
        content: err.message || "提交失败，请检查内容后重试",
        showCancel: false,
      });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
