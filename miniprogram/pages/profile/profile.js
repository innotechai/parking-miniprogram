const config = require("../../utils/config");
const {
  callFunction,
  ensureLogin,
  getStoredUser,
  saveAuthSession,
  getStoredToken,
} = require("../../utils/request");
const { getStatusMeta, getCorrectionTypeLabel } = require("../../utils/format");

const CORRECTION_STATUS_MAP = {
  pending: { text: "待核实", className: "tag-unverified" },
  adopted: { text: "已采纳", className: "tag-verified" },
  dismissed: { text: "已忽略", className: "tag-rejected" },
  rejected: { text: "违规下架", className: "tag-rejected" },
};

function formatDateYMD(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function buildVipDisplay(user) {
  const points = Number((user && user.points) || 0);
  const progressPercent = Math.min(100, Math.round((points / 20) * 100));
  const isLifetime = user && user.membership_type === "lifetime";
  const isVip = Boolean(user && user.is_vip);
  let vipTitle = "普通车主（含广告）";
  let vipSub = "发布车场核实通过奖 2 积分 · 20 积分兑 1 个月免广告";

  if (isLifetime) {
    vipTitle = "终身免广告会员 👑";
    vipSub = "已享永久全站免广告权益";
  } else if (isVip && user.membership_expire_at) {
    vipTitle = "月度免广告会员 ✨";
    vipSub = `免广告有效期至 ${formatDateYMD(user.membership_expire_at)}`;
  }

  return {
    points,
    progressPercent,
    canRedeem: !isLifetime && points >= 20,
    isLifetime,
    vipTitle,
    vipSub,
  };
}

Page({
  data: {
    user: { nickname: "热心车主", role: "user", points: 0, membership_type: "none", is_vip: false },
    vipInfo: buildVipDisplay(null),
    activeTab: "publications", // 'publications' | 'corrections' | 'favorites' | 'points'
    items: [],
    loading: false,
    useMockData: config.USE_MOCK_DATA,
  },

  async onShow() {
    await this.syncUserAndLoad();
  },

  applyUser(user) {
    if (!user) return;
    saveAuthSession(getStoredToken(), user);
    getApp().globalData.user = user;
    this.setData({
      user,
      vipInfo: buildVipDisplay(user),
    });
  },

  async syncUserAndLoad() {
    let user = getStoredUser();
    if (!user) {
      try {
        user = await ensureLogin();
      } catch {
        user = { nickname: "热心车主", role: "user", points: 0, membership_type: "none", is_vip: false };
      }
    }
    this.applyUser(user);

    // 实时同步服务端最新积分与会员状态
    try {
      const profileRes = await callFunction("user-data", { action: "get_profile" }, { requireAuth: true });
      if (profileRes && profileRes.user) {
        this.applyUser(profileRes.user);
      }
    } catch {
      // 忽略首次同步失败，沿用本地缓存
    }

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
        points: "my_point_logs",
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
        if (this.data.activeTab === "points") {
          return {
            ...item,
            dateText: formatDateYMD(item.created_at),
            deltaText: item.delta > 0 ? `+${item.delta}` : `${item.delta}`,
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

  onRedeemMonthlyVip() {
    const { vipInfo } = this.data;
    if (vipInfo.isLifetime) {
      wx.showToast({ title: "您已是终身免广告会员", icon: "none" });
      return;
    }
    if (!vipInfo.canRedeem) {
      wx.showToast({
        title: `还差 ${20 - vipInfo.points} 积分，发车场核实通过每次奖 2 积分`,
        icon: "none",
      });
      return;
    }

    wx.showModal({
      title: "兑换 1 个月免广告会员",
      content: "确认消耗 20 积分兑换 30 天全站免广告会员？（已有月卡将自动顺延 30 天）",
      confirmText: "立即兑换",
      success: async (modalRes) => {
        if (!modalRes.confirm) return;
        wx.showLoading({ title: "兑换中..." });
        try {
          const res = await callFunction(
            "user-data",
            { action: "redeem_monthly_vip" },
            { requireAuth: true },
          );
          wx.hideLoading();
          if (res.user) {
            this.applyUser(res.user);
          }
          wx.showToast({ title: "兑换成功！已享免广告", icon: "success" });
          if (this.data.activeTab === "points") {
            this.loadTabItems();
          }
        } catch (err) {
          wx.hideLoading();
          wx.showToast({ title: err.message || "兑换失败", icon: "none" });
        }
      },
    });
  },

  async onBuyLifetimeVip() {
    if (this.data.vipInfo.isLifetime) {
      wx.showToast({ title: "您已是终身免广告会员", icon: "none" });
      return;
    }

    wx.showLoading({ title: "创建订单中..." });
    try {
      const orderRes = await callFunction(
        "user-data",
        { action: "create_lifetime_order" },
        { requireAuth: true },
      );
      wx.hideLoading();

      // 本地 Mock 演示支付确认
      if (orderRes.mock_pay) {
        wx.showModal({
          title: "演示支付 · 终身免广告会员",
          content: "支付 ¥9.90 即可永久去除小程序全部广告。当前为演示模式，点击确认模拟支付成功。",
          confirmText: "模拟支付 ¥9.9",
          success: async (res) => {
            if (!res.confirm) return;
            const confirmRes = await callFunction("user-data", {
              action: "mock_confirm_lifetime_pay",
            });
            if (confirmRes.user) {
              this.applyUser(confirmRes.user);
              wx.showToast({ title: "已开通终身免广告会员！", icon: "success" });
            }
          },
        });
        return;
      }

      // 真实微信支付调起
      if (orderRes.payment) {
        wx.requestPayment({
          ...orderRes.payment,
          success: () => {
            wx.showToast({ title: "支付成功！正在生效...", icon: "success" });
            setTimeout(() => this.syncUserAndLoad(), 1200);
          },
          fail: (err) => {
            if (err && err.errMsg && err.errMsg.includes("cancel")) return;
            wx.showToast({ title: "支付未完成", icon: "none" });
          },
        });
      }
    } catch (err) {
      wx.hideLoading();
      wx.showModal({
        title: "暂无法发起支付",
        content: err.message || "下单失败，请稍后重试",
        showCancel: false,
      });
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
            this.applyUser(updated.user);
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
        this.applyUser(res.user);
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
