const {
  callFunction,
  ensureLogin,
  getStoredUser,
  saveAuthSession,
  clearAuthSession,
  getStoredToken,
} = require("../../utils/request");
const { uploadAvatar } = require("../../utils/upload");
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
  const isLifetime = Boolean(user && user.membership_type === "lifetime");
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
    loggedIn: false,
    user: null,
    vipInfo: buildVipDisplay(null),
    activeTab: "publications", // 'publications' | 'corrections' | 'favorites' | 'points'
    items: [],
    loading: false,
    // 微信头像与昵称完善弹窗
    showProfileModal: false,
    tempNickname: "",
    tempAvatarPath: "",
    savingProfile: false,
  },

  async onShow() {
    await this.syncUserAndLoad();
  },

  applyUser(user) {
    if (!user) return;
    saveAuthSession(getStoredToken(), user);
    getApp().globalData.user = user;
    this.setData({
      loggedIn: true,
      user,
      vipInfo: buildVipDisplay(user),
    });
  },

  async syncUserAndLoad() {
    const cached = getStoredUser() || getApp().globalData.user;
    if (!cached) {
      this.setData({
        loggedIn: false,
        user: null,
        vipInfo: buildVipDisplay(null),
        items: [],
      });
      return;
    }

    this.applyUser(cached);

    // 拉取服务端最新积分与会员状态
    try {
      const profileRes = await callFunction("user-data", { action: "get_profile" });
      if (profileRes && profileRes.user) {
        this.applyUser(profileRes.user);
      }
    } catch {
      // 网络波动时沿用本地缓存
    }

    await this.loadTabItems();
  },

  // 微信一键登录
  async onWeChatLogin() {
    wx.showLoading({ title: "微信登录中...", mask: true });
    try {
      const user = await ensureLogin();
      wx.hideLoading();
      if (!user) {
        wx.showToast({ title: "登录失败，请稍后重试", icon: "none" });
        return;
      }
      this.applyUser(user);
      wx.showToast({ title: "微信登录成功", icon: "success" });
      await this.loadTabItems();
    } catch (err) {
      wx.hideLoading();
      wx.showModal({
        title: "微信登录失败",
        content: err.message || "请确认已开通微信云开发并上传部署 parking-api 云函数",
        showCancel: false,
      });
    }
  },

  // 打开微信头像/昵称完善弹窗
  onOpenProfileModal() {
    if (!this.data.loggedIn) {
      this.onWeChatLogin();
      return;
    }
    this.setData({
      showProfileModal: true,
      tempNickname: (this.data.user && this.data.user.nickname) || "",
      tempAvatarPath: (this.data.user && this.data.user.avatar_url) || "",
    });
  },

  onCloseProfileModal() {
    this.setData({ showProfileModal: false });
  },

  // 微信官方头像选择回调（open-type="chooseAvatar"）
  onChooseAvatar(e) {
    const avatarUrl = e.detail && e.detail.avatarUrl;
    if (avatarUrl) {
      this.setData({ tempAvatarPath: avatarUrl });
    }
  },

  onNicknameInput(e) {
    this.setData({ tempNickname: e.detail.value });
  },

  async onSaveProfile() {
    if (this.data.savingProfile) return;
    const nickname = (this.data.tempNickname || "").trim();
    if (!nickname) {
      wx.showToast({ title: "请输入或选择微信昵称", icon: "none" });
      return;
    }

    this.setData({ savingProfile: true });
    wx.showLoading({ title: "保存资料中...", mask: true });
    try {
      let avatarUrl = this.data.tempAvatarPath || "";
      // 若为微信新选择的本地临时头像路径，上传至云存储持久化
      if (avatarUrl && !avatarUrl.startsWith("cloud://") && !avatarUrl.startsWith("https://")) {
        avatarUrl = await uploadAvatar(avatarUrl);
      }

      const res = await callFunction("user-data", {
        action: "update_profile",
        nickname,
        avatar_url: avatarUrl,
      });
      wx.hideLoading();
      if (res.user) {
        this.applyUser(res.user);
      }
      this.setData({ showProfileModal: false });
      wx.showToast({ title: "资料已更新", icon: "success" });
    } catch (err) {
      wx.hideLoading();
      wx.showToast({ title: err.message || "保存失败", icon: "none" });
    } finally {
      this.setData({ savingProfile: false });
    }
  },

  onLogout() {
    wx.showModal({
      title: "退出登录",
      content: "确认退出当前微信账号？退出后可随时重新一键登录。",
      success: (res) => {
        if (!res.confirm) return;
        clearAuthSession();
        getApp().globalData.user = null;
        this.setData({
          loggedIn: false,
          user: null,
          vipInfo: buildVipDisplay(null),
          items: [],
        });
        wx.showToast({ title: "已退出登录", icon: "none" });
      },
    });
  },

  onTabChange(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab !== this.data.activeTab) {
      this.setData({ activeTab: tab });
      if (this.data.loggedIn) {
        this.loadTabItems();
      }
    }
  },

  async loadTabItems() {
    if (!this.data.loggedIn) return;
    this.setData({ loading: true });
    try {
      const actionMap = {
        publications: "my_publications",
        corrections: "my_corrections",
        favorites: "my_favorites",
        points: "my_point_logs",
      };
      const action = actionMap[this.data.activeTab];
      const res = await callFunction("user-data", { action });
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
    if (!this.data.loggedIn) {
      this.onWeChatLogin();
      return;
    }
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
          const res = await callFunction("user-data", { action: "redeem_monthly_vip" });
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
    if (!this.data.loggedIn) {
      this.onWeChatLogin();
      return;
    }
    if (this.data.vipInfo.isLifetime) {
      wx.showToast({ title: "您已是终身免广告会员", icon: "none" });
      return;
    }

    wx.showLoading({ title: "创建订单中..." });
    try {
      const orderRes = await callFunction("user-data", { action: "create_lifetime_order" });
      wx.hideLoading();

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
