const { POLICY_TAGS, CHARGER_TYPES, SORT_OPTIONS } = require("../../utils/constants");

Component({
  properties: {
    selectedPolicies: {
      type: Array,
      value: [],
    },
    selectedChargers: {
      type: Array,
      value: [],
    },
    hasChargerOnly: {
      type: Boolean,
      value: false,
    },
    sortBy: {
      type: String,
      value: "distance",
    },
  },

  data: {
    policyTags: POLICY_TAGS,
    chargerTypes: CHARGER_TYPES,
    sortOptions: SORT_OPTIONS,
    policySelectedMap: {},
    chargerSelectedMap: {},
    hasAnyFilter: false,
  },

  observers: {
    "selectedPolicies, selectedChargers, hasChargerOnly"(policies, chargers, hasChargerOnly) {
      const pMap = {};
      (policies || []).forEach((c) => { pMap[c] = true; });
      const cMap = {};
      (chargers || []).forEach((c) => { cMap[c] = true; });

      this.setData({
        policySelectedMap: pMap,
        chargerSelectedMap: cMap,
        hasAnyFilter:
          (policies && policies.length > 0) ||
          (chargers && chargers.length > 0) ||
          Boolean(hasChargerOnly),
      });
    },
  },

  methods: {
    onTogglePolicy(e) {
      const code = e.currentTarget.dataset.code;
      const current = [...(this.properties.selectedPolicies || [])];
      const idx = current.indexOf(code);
      if (idx >= 0) current.splice(idx, 1);
      else current.push(code);

      this.emitChange({ selectedPolicies: current });
    },

    onToggleHasCharger() {
      this.emitChange({ hasChargerOnly: !this.properties.hasChargerOnly });
    },

    onToggleChargerType(e) {
      const code = e.currentTarget.dataset.code;
      const current = [...(this.properties.selectedChargers || [])];
      const idx = current.indexOf(code);
      if (idx >= 0) current.splice(idx, 1);
      else current.push(code);

      this.emitChange({ selectedChargers: current });
    },

    onSortTap(e) {
      const value = e.currentTarget.dataset.value;
      if (value !== this.properties.sortBy) {
        this.emitChange({ sortBy: value });
      }
    },

    onResetAll() {
      this.emitChange({
        selectedPolicies: [],
        selectedChargers: [],
        hasChargerOnly: false,
        sortBy: "distance",
      });
    },

    emitChange(patch) {
      this.triggerEvent("change", {
        selectedPolicies: patch.selectedPolicies ?? this.properties.selectedPolicies,
        selectedChargers: patch.selectedChargers ?? this.properties.selectedChargers,
        hasChargerOnly: patch.hasChargerOnly ?? this.properties.hasChargerOnly,
        sortBy: patch.sortBy ?? this.properties.sortBy,
      });
    },
  },
});
