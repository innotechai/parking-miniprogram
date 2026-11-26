const { callFunction } = require("../../utils/request");
const { getCorrectionTypeLabel, getPolicyLabel, getChargerLabel } = require("../../utils/format");

Page({
  data: {
    activeTab: "unverified", // 'unverified' | 'corrections'
    unverifiedList: [],
    correctionList: [],
    loading: false,
    editingId: "",
    editForm: {
      fee_desc: "",
      hourly_price: "",
      monthly_price: "",
      reviewer_note: "",
    },
  },

  onShow() {
    this.loadData();
  },

  onTabChange(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab !== this.data.activeTab) {
      this.setData({ activeTab: tab, editingId: "" });
      this.loadData();
    }
  },

  async loadData() {
    this.setData({ loading: true });
    try {
      if (this.data.activeTab === "unverified") {
        const res = await callFunction(
          "admin-review",
          { action: "list_unverified" },
          { requireAuth: true },
        );
        const list = (res.items || []).map((item) => ({
          ...item,
          policyLabels: (item.policy_tags || []).map((t) => getPolicyLabel(t)).join("、"),
          chargerLabels: (item.charger_types || []).map((t) => getChargerLabel(t)).join("、"),
        }));
        this.setData({ unverifiedList: list });
      } else {
        const res = await callFunction(
          "admin-review",
          { action: "list_corrections" },
          { requireAuth: true },
        );
        const list = (res.items || []).map((c) => ({
          ...c,
          typeLabels: (c.types || []).map((t) => getCorrectionTypeLabel(t)).join("、"),
        }));
        this.setData({ correctionList: list });
      }
    } catch (err) {
      wx.showToast({ title: err.message || "加载审核队列失败", icon: "none" });
    } finally {
      this.setData({ loading: false });
    }
  },

  onOpenEdit(e) {
    const { id, feeDesc, hourlyPrice, monthlyPrice } = e.currentTarget.dataset;
    if (this.data.editingId === id) {
      this.setData({ editingId: "" });
      return;
    }
    this.setData({
      editingId: id,
      editForm: {
        fee_desc: feeDesc || "",
        hourly_price: hourlyPrice !== null && hourlyPrice !== undefined ? String(hourlyPrice) : "",
        monthly_price: monthlyPrice !== null && monthlyPrice !== undefined ? String(monthlyPrice) : "",
        reviewer_note: "",
      },
    });
  },

  onEditInput(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ [`editForm.${field}`]: e.detail.value });
  },

  async onReviewParking(e) {
    const { id, decision } = e.currentTarget.dataset;
    const isEditing = this.data.editingId === id;
    const updates = {};

    if (isEditing && decision === "verified") {
      if (this.data.editForm.fee_desc.trim()) {
        updates.fee_desc = this.data.editForm.fee_desc.trim();
      }
      if (this.data.editForm.hourly_price !== "") {
        updates.hourly_price = Number(this.data.editForm.hourly_price);
      }
      if (this.data.editForm.monthly_price !== "") {
        updates.monthly_price = Number(this.data.editForm.monthly_price);
      }
    }

    try {
      const res = await callFunction(
        "admin-review",
        {
          action: "review_parking",
          parking_id: id,
          decision,
          updates,
        },
        { requireAuth: true },
      );
      getApp().globalData.needRefreshHome = true;
      const reward = res && res.reward_points_granted ? `，已奖发布者 +${res.reward_points_granted} 积分` : "";
      wx.showToast({
        title: decision === "verified" ? `已核实通过${reward}` : "已下架",
        icon: "none",
      });
      this.setData({ editingId: "" });
      this.loadData();
    } catch (err) {
      wx.showToast({ title: err.message || "操作失败", icon: "none" });
    }
  },

  async onReviewCorrection(e) {
    const { id, decision } = e.currentTarget.dataset;
    const isEditing = this.data.editingId === id;
    const parkingUpdates = {};

    if (decision === "adopted" && isEditing) {
      if (this.data.editForm.fee_desc.trim()) {
        parkingUpdates.fee_desc = this.data.editForm.fee_desc.trim();
      }
      if (this.data.editForm.hourly_price !== "") {
        parkingUpdates.hourly_price = Number(this.data.editForm.hourly_price);
      }
      if (this.data.editForm.monthly_price !== "") {
        parkingUpdates.monthly_price = Number(this.data.editForm.monthly_price);
      }
    }

    try {
      await callFunction(
        "admin-review",
        {
          action: "review_correction",
          correction_id: id,
          decision,
          reviewer_note: isEditing ? this.data.editForm.reviewer_note : "",
          parking_updates: parkingUpdates,
        },
        { requireAuth: true },
      );
      getApp().globalData.needRefreshHome = true;
      wx.showToast({
        title: decision === "adopted" ? "已采纳并更新" : "已忽略工单",
        icon: "success",
      });
      this.setData({ editingId: "" });
      this.loadData();
    } catch (err) {
      wx.showToast({ title: err.message || "处理失败", icon: "none" });
    }
  },

  onPreviewImage(e) {
    wx.previewImage({
      current: e.currentTarget.dataset.url,
      urls: e.currentTarget.dataset.urls || [],
    });
  },
});
