const {
  formatDistance,
  formatPriceSummary,
  formatChargerSummary,
  getStatusMeta,
  getPolicyLabel,
} = require("../../utils/format");

Component({
  properties: {
    item: {
      type: Object,
      value: {},
    },
    compact: {
      type: Boolean,
      value: false,
    },
  },

  data: {
    distanceText: "",
    priceText: "",
    chargerText: "",
    statusMeta: { text: "待核实", className: "tag-unverified" },
    visibleTags: [],
    extraTagCount: 0,
    thumbUrl: "",
  },

  observers: {
    item(lot) {
      if (!lot || !lot.id) return;
      const tags = Array.isArray(lot.policy_tags) ? lot.policy_tags : [];
      const visibleTags = tags.slice(0, 3).map((code) => getPolicyLabel(code));
      const images = Array.isArray(lot.images) ? lot.images : [];

      this.setData({
        distanceText: formatDistance(lot.distance_m),
        priceText: formatPriceSummary(lot),
        chargerText: formatChargerSummary(lot),
        statusMeta: getStatusMeta(lot.status),
        visibleTags,
        extraTagCount: Math.max(0, tags.length - 3),
        thumbUrl: images[0] || "",
      });
    },
  },

  methods: {
    onCardTap() {
      const lot = this.properties.item;
      if (lot && lot.id) {
        this.triggerEvent("select", { id: lot.id, item: lot });
      }
    },

    onNavigateTap() {
      const lot = this.properties.item;
      if (lot && lot.lng && lot.lat) {
        this.triggerEvent("navigate", { item: lot });
      }
    },
  },
});
