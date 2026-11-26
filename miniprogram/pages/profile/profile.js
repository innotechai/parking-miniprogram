const config = require("../../utils/config");
const { callFunction, ensureLogin, getStoredUser, saveAuthSession, getStoredToken } = require("../../utils/request");
const { getStatusMeta, getCorrectionTypeLabel } = require("../../utils/format");

const CORRECTION_STATUS_MAP = {
  pending: { text: "待核实", className: "tag-unverified" },
  adopted: { text: "已采纳", className: "tag-verified" },
  dismissed: { text: "已忽略", className: "tag-rejected" },
  rejected: { text: "违规下架", className: "tag-rejected" },
};

Page({
  data: {
    user: { nickname: "热心车主", role: "user" },
    activeTab: "publications", // 'publications' | 'corrections' | 'favorites'
    items: [],
    loading: false,
    useMockData: config.USE_MOCK_DATA,
  },

  async onShow() {
    await this.syncUserAndLoad();
  },

  async syncUserAndLoad() {
    let user = getStoredUser();
    if (!user) {
      try {
        user = await ensureLogin();
      } catch {
        user = { nickname: "热心车主", role: "user" };
      }
    }
    this.setData({ user });
    await this.loadTabItems();
  },

  onTabChange(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab !== this.data.activeTab) {
      this.setData({ activeTab: tab });
      this.loadTabItems();
    }
  },

  async loadTabItems() {
    this.setData({ loading: true });
    try {
      const actionMap = {
        publications: "my_publications",
        corrections: "my_corrections",
        favorites: "my_favorites",
      };
      const action = actionMap[this.data.activeTab];
      const res = await callFunction("user-data", { action }, { requireAuth: true });
      const rawItems = res.items || [];

      const items = rawItems.map((item) => {
        if (this.data.activeTab === "corrections") {
          const st = CORRECTION_STATUS_MAP[item.status] || CORRECTION_STATUS_MAP.pending;
          return {
            ...item,
            statusText: st.text,
            statusClass: st.className,
            typeLabels: (item.types || []).map((t) => getCorrectionTypeLabel(t)).join(" / "),
          };
        }
        return {
          ...item,
          statusMeta: getStatusMeta(item.status),
        };
      });

      this.setData({ items });
    } catch (err) {
      wx.showToast({ title: err.message || "加载数据失败", icon: "none" });
    } finally {
      this.setData({ loading: false });
    }
  },

  onEditNickname() {
    wx.showModal({
      title: "修改车主昵称",
      editable: true,
      placeholderText: this.data.user.nickname || "请输入新昵称",
      success: async (res) => {
        if (!res.confirm) return;
        const nickname = (res.content || "").trim();
        if (!nickname) return;
        try {
          const updated = await callFunction(
            "user-data",
            { action: "update_nickname", nickname },
            { requireAuth: true },
          );
          if (updated.user) {
            saveAuthSession(getStoredToken(), updated.user);
            getApp().globalData.user = updated.user;
            this.setData({ user: updated.user });
            wx.showToast({ title: "昵称已更新", icon: "success" });
          }
        } catch (err) {
          wx.showToast({ title: err.message || "更新失败", icon: "none" });
        }
      },
    });
  },

  async onMockToggleAdmin() {
    try {
      const res = await callFunction("user-data", { action: "mock_toggle_role" });
      if (res.user) {
        saveAuthSession(getStoredToken(), res.user);
        getApp().globalData.user = res.user;
        this.setData({ user: res.user });
        wx.showToast({
          title: res.user.role === "admin" ? "已切换为演示管理员" : "已切回普通车主",
          icon: "none",
        });
      }
    } catch (err) {
      wx.showToast({ title: err.message || "切换失败", icon: "none" });
    }
  },

  onGoAdmin() {
    wx.navigateTo({ url: "/pages/admin/admin" });
  },

  onSelectParking(e) {
    const id = e.currentTarget.dataset.id || (e.detail && e.detail.id);
    if (id) {
      wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
    }
  },

  onNavigateParking(e) {
    const lot = e.detail.item;
    wx.openLocation({
      latitude: Number(lot.lat),
      longitude: Number(lot.lng),
      name: lot.name,
      address: lot.address,
      scale: 16,
    });
  },
});
