const config = require("../../utils/config");
const { callFunction } = require("../../utils/request");
const {
  formatDistance,
  formatChargerSummary,
  getStatusMeta,
  getPolicyLabel,
} = require("../../utils/format");

function haversineMeters(lng1, lat1, lng2, lat2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

Page({
  data: {
    parkingId: "",
    loading: true,
    lot: null,
    isFavorited: false,
    statusMeta: { text: "", className: "" },
    policyLabels: [],
    chargerText: "",
    distanceText: "",
    isVip: false,
    adUnitId: config.AD_UNIT_ID_DETAIL,
  },

  onLoad(options) {
    if (options.id) {
      this.setData({ parkingId: options.id });
    }
  },

  onShow() {
    const user = getApp().globalData.user;
    this.setData({ isVip: Boolean(user && user.is_vip) });
    if (this.data.parkingId) {
      this.loadDetail();
    }
  },

  async loadDetail() {
    this.setData({ loading: true });
    try {
      const res = await callFunction("search-parking", {
        mode: "detail",
        parking_id: this.data.parkingId,
      });
      const lot = res.item;
      const app = getApp();
      const coords = app.globalData.coords;
      const dist =
        coords && lot.lng && lot.lat
          ? haversineMeters(coords.lng, coords.lat, lot.lng, lot.lat)
          : null;

      this.setData({
        lot,
        isFavorited: Boolean(res.is_favorited),
        statusMeta: getStatusMeta(lot.status),
        policyLabels: (lot.policy_tags || []).map((c) => getPolicyLabel(c)),
        chargerText: formatChargerSummary(lot),
        distanceText: formatDistance(dist),
      });
    } catch (err) {
      wx.showToast({ title: err.message || "加载详情失败", icon: "none" });
    } finally {
      this.setData({ loading: false });
    }
  },

  onPreviewImage(e) {
    const current = e.currentTarget.dataset.url;
    wx.previewImage({
      current,
      urls: this.data.lot.images || [],
    });
  },

  onNavigate() {
    const lot = this.data.lot;
    if (!lot) return;
    wx.openLocation({
      latitude: Number(lot.lat),
      longitude: Number(lot.lng),
      name: lot.name,
      address: lot.address,
      scale: 16,
    });
  },

  async onToggleFavorite() {
    if (!this.data.lot) return;
    try {
      const res = await callFunction(
        "user-data",
        { action: "toggle_favorite", parking_id: this.data.lot.id },
        { requireAuth: true },
      );
      this.setData({ isFavorited: Boolean(res.favorited) });
      wx.showToast({
        title: res.favorited ? "已加入收藏" : "已取消收藏",
        icon: "none",
      });
    } catch (err) {
      wx.showToast({ title: err.message || "操作失败", icon: "none" });
    }
  },

  onGoCorrection() {
    const lot = this.data.lot;
    if (!lot) return;
    wx.navigateTo({
      url: `/pages/correction/correction?id=${lot.id}&name=${encodeURIComponent(lot.name)}`,
    });
  },
});
