// 会员免广告推广位组件：isVip 为 true 时自动完全隐藏
Component({
  properties: {
    isVip: {
      type: Boolean,
      value: false,
    },
    unitId: {
      type: String,
      value: "",
    },
  },

  methods: {
    onGoVip() {
      wx.switchTab({ url: "/pages/profile/profile" });
    },
  },
});
