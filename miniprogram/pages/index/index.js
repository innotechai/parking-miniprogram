const config = require("../../utils/config");
const { callFunction } = require("../../utils/request");
const { getPolicyShortLabel } = require("../../utils/format");

const app = getApp();

function buildMarkerCalloutText(lot) {
  const tags = Array.isArray(lot.policy_tags) ? lot.policy_tags : [];
  const price =
    lot.hourly_price === 0
      ? "免费"
      : lot.hourly_price !== null && lot.hourly_price !== undefined
        ? `¥${lot.hourly_price}/时`
        : "看详情";
  const prefix = lot.has_charger ? "⚡" : "P ";
  if (tags.includes("charge_free_2h")) return `${prefix}充电免2h · ${price}`;
  if (tags.includes("charge_free_all")) return `${prefix}充电全免`;
  if (tags.includes("all_free")) return `${prefix}免费停`;
  if (tags.includes("free_30m")) return `${prefix}30分免 · ${price}`;
  if (tags.length > 0) return `${prefix}${getPolicyShortLabel(tags[0])} · ${price}`;
  return `${prefix}${price}`;
}

Page({
  data: {
    currentCity: config.DEFAULT_CITY,
    cities: config.SUPPORTED_CITIES,
    cityIndex: 0,
    queryText: "",
    viewMode: "list", // 'list' | 'map'
    loading: false,
    loadingMore: false,
    hasMore: false,
    parkingList: [],
    totalCount: 0,
    availableCities: [],
    useMockData: config.USE_MOCK_DATA,
    isVip: false,
    adUnitId: config.AD_UNIT_ID_HOME,

    // 筛选与自然语言解析条件
    selectedPolicies: [],
    selectedChargers: [],
    hasChargerOnly: false,
    sortBy: "distance",
    parsedChips: [],
    nlpParams: {
      location_landmark: null,
      keyword: null,
      max_hourly_price: null,
      max_monthly_price: null,
      landmark_lng: null,
      landmark_lat: null,
    },

    // 地图状态
    mapCenterLng: config.DEFAULT_COORDS.lng,
    mapCenterLat: config.DEFAULT_COORDS.lat,
    markers: [],
    selectedMapLot: null,
  },

  async onLoad() {
    this.setData({ loading: true });
    try {
      const loc = await app.initLocation();
      const cityIdx = Math.max(0, this.data.cities.indexOf(loc.city));
      this.setData({
        currentCity: loc.city,
        cityIndex: cityIdx,
        mapCenterLng: loc.coords.lng,
        mapCenterLat: loc.coords.lat,
      });
    } catch {
      // 定位失败回落默认城市
    }
    await this.loadParkingList(true);
  },

  onShow() {
    const user = app.globalData.user;
    this.setData({ isVip: Boolean(user && user.is_vip) });
    if (app.globalData.needRefreshHome) {
      app.globalData.needRefreshHome = false;
      this.loadParkingList(true);
    }
  },

  async onPullDownRefresh() {
    await this.loadParkingList(true);
    wx.stopPullDownRefresh();
  },

  onReachBottom() {
    if (this.data.viewMode === "list" && this.data.hasMore && !this.data.loadingMore) {
      this.loadParkingList(false);
    }
  },

  async loadParkingList(reset = true) {
    const offset = reset ? 0 : this.data.parkingList.length;
    this.setData(reset ? { loading: true } : { loadingMore: true });

    try {
      const { nlpParams, selectedPolicies, selectedChargers, hasChargerOnly, sortBy, currentCity } = this.data;
      const searchLng = nlpParams.landmark_lng ?? app.globalData.coords.lng;
      const searchLat = nlpParams.landmark_lat ?? app.globalData.coords.lat;
      const radiusM = nlpParams.landmark_lng ? 3000 : null;

      const res = await callFunction("search-parking", {
        mode: "search",
        city: currentCity,
        lng: searchLng,
        lat: searchLat,
        radius_m: radiusM,
        keyword: nlpParams.keyword,
        policy_tags: selectedPolicies,
        has_charger: hasChargerOnly || selectedChargers.length > 0 ? true : null,
        charger_types: selectedChargers,
        max_hourly_price: nlpParams.max_hourly_price,
        max_monthly_price: nlpParams.max_monthly_price,
        sort_by: sortBy,
        limit: 20,
        offset,
      });

      const incoming = res.items || [];
      const mergedList = reset ? incoming : [...this.data.parkingList, ...incoming];
      const markers = mergedList.map((lot, idx) => ({
        id: idx,
        latitude: Number(lot.lat),
        longitude: Number(lot.lng),
        width: 24,
        height: 32,
        callout: {
          content: buildMarkerCalloutText(lot),
          color: "#0F172A",
          fontSize: 12,
          borderRadius: 12,
          bgColor: lot.has_charger ? "#ECFEFF" : "#FFFFFF",
          borderWidth: 1,
          borderColor: lot.has_charger ? "#0284C7" : "#0D9488",
          padding: 6,
          display: "ALWAYS",
        },
      }));

      this.setData({
        parkingList: mergedList,
        totalCount: res.total_count ?? mergedList.length,
        hasMore: mergedList.length < (res.total_count ?? mergedList.length),
        availableCities: res.available_cities || [],
        markers,
        selectedMapLot: reset ? (mergedList[0] || null) : this.data.selectedMapLot,
        mapCenterLng: nlpParams.landmark_lng ?? this.data.mapCenterLng,
        mapCenterLat: nlpParams.landmark_lat ?? this.data.mapCenterLat,
      });
    } catch (err) {
      wx.showToast({ title: err.message || "加载停车场失败", icon: "none" });
    } finally {
      this.setData({ loading: false, loadingMore: false });
    }
  },

  onCityChange(e) {
    const idx = Number(e.detail.value);
    const city = this.data.cities[idx] || config.DEFAULT_CITY;
    this.switchToCity(city, idx);
  },

  onQuickSwitchCity(e) {
    const city = e.currentTarget.dataset.city;
    const idx = Math.max(0, this.data.cities.indexOf(city));
    this.switchToCity(city, idx);
  },

  switchToCity(city, idx) {
    const center = config.CITY_CENTER_COORDS[city] || config.DEFAULT_COORDS;
    app.globalData.currentCity = city;
    app.globalData.coords = center;
    this.setData({
      currentCity: city,
      cityIndex: idx,
      mapCenterLng: center.lng,
      mapCenterLat: center.lat,
      nlpParams: {
        location_landmark: null,
        keyword: null,
        max_hourly_price: null,
        max_monthly_price: null,
        landmark_lng: null,
        landmark_lat: null,
      },
      parsedChips: [],
    });
    this.loadParkingList(true);
  },

  onQueryInput(e) {
    this.setData({ queryText: e.detail.value });
  },

  onClearQueryInput() {
    this.setData({
      queryText: "",
      parsedChips: [],
      nlpParams: {
        location_landmark: null,
        keyword: null,
        max_hourly_price: null,
        max_monthly_price: null,
        landmark_lng: null,
        landmark_lat: null,
      },
    });
    this.loadParkingList(true);
  },

  async onSearchConfirm() {
    const query = (this.data.queryText || "").trim();
    if (!query) {
      this.onClearQueryInput();
      return;
    }

    wx.showLoading({ title: "智能解析需求中..." });
    try {
      const parsed = await callFunction("parse-query-nlp", {
        query,
        city: this.data.currentCity,
      });

      this.setData({
        selectedPolicies: parsed.policy_tags || [],
        selectedChargers: parsed.charger_types || [],
        hasChargerOnly: Boolean(parsed.has_charger),
        sortBy: parsed.sort_by || "distance",
        parsedChips: parsed.chips || [],
        nlpParams: {
          location_landmark: parsed.location_landmark || null,
          keyword: parsed.keyword || null,
          max_hourly_price: parsed.max_hourly_price ?? null,
          max_monthly_price: parsed.max_monthly_price ?? null,
          landmark_lng: parsed.landmark_location ? parsed.landmark_location.lng : null,
          landmark_lat: parsed.landmark_location ? parsed.landmark_location.lat : null,
        },
      });
      await this.loadParkingList(true);
    } catch (err) {
      wx.showToast({ title: err.message || "搜索解析失败", icon: "none" });
    } finally {
      wx.hideLoading();
    }
  },

  onRemoveChip(e) {
    const { key, value } = e.currentTarget.dataset;
    const nextChips = this.data.parsedChips.filter(
      (c) => !(c.key === key && String(c.value) === String(value)),
    );
    const patch = { parsedChips: nextChips };
    const nextNlp = { ...this.data.nlpParams };

    if (key === "location_landmark") {
      nextNlp.location_landmark = null;
      nextNlp.landmark_lng = null;
      nextNlp.landmark_lat = null;
    } else if (key === "keyword") {
      nextNlp.keyword = null;
    } else if (key === "max_hourly_price") {
      nextNlp.max_hourly_price = null;
    } else if (key === "max_monthly_price") {
      nextNlp.max_monthly_price = null;
    } else if (key === "policy_tags") {
      patch.selectedPolicies = this.data.selectedPolicies.filter((t) => t !== value);
    } else if (key === "charger_types") {
      patch.selectedChargers = this.data.selectedChargers.filter((t) => t !== value);
    } else if (key === "has_charger") {
      patch.hasChargerOnly = false;
    } else if (key === "sort_by") {
      patch.sortBy = "distance";
    }

    patch.nlpParams = nextNlp;
    this.setData(patch);
    this.loadParkingList(true);
  },

  onFilterChange(e) {
    const { selectedPolicies, selectedChargers, hasChargerOnly, sortBy } = e.detail;
    this.setData({
      selectedPolicies,
      selectedChargers,
      hasChargerOnly,
      sortBy,
    });
    this.loadParkingList(true);
  },

  onToggleViewMode() {
    this.setData({
      viewMode: this.data.viewMode === "list" ? "map" : "list",
    });
  },

  onMarkerTap(e) {
    const markerId = Number(e.detail.markerId);
    const lot = this.data.parkingList[markerId];
    if (lot) {
      this.setData({ selectedMapLot: lot });
    }
  },

  async onRecenterMap() {
    const loc = await app.initLocation();
    this.setData({
      mapCenterLng: loc.coords.lng,
      mapCenterLat: loc.coords.lat,
    });
  },

  onSelectLot(e) {
    const id = e.detail.id;
    wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
  },

  onNavigateLot(e) {
    const lot = e.detail.item;
    wx.openLocation({
      latitude: Number(lot.lat),
      longitude: Number(lot.lng),
      name: lot.name,
      address: lot.address,
      scale: 16,
    });
  },

  onMapSheetNavigate() {
    const lot = this.data.selectedMapLot;
    if (!lot) return;
    wx.openLocation({
      latitude: Number(lot.lat),
      longitude: Number(lot.lng),
      name: lot.name,
      address: lot.address,
      scale: 16,
    });
  },

  onGoPublish() {
    wx.switchTab({ url: "/pages/publish/publish" });
  },
});
