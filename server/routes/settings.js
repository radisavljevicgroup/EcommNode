const { Router } = require("express");
const { getSettings, updateSettings } = require("../lib/settingsStore");

const router = Router();

// Can't be marked "fiscalized outside the store": "completed" is exactly what
// the tool checks, the rest aren't sales that need a receipt.
const NOT_OUTSIDE_FISCAL = new Set(["completed", "pending", "cancelled", "refunded", "failed"]);

router.get("/settings", (req, res) => {
  res.json(getSettings(req.company));
});

router.put("/settings", (req, res) => {
  const {
    ordersEnabled,
    staleOrderThresholdDays,
    staleTrackingEnabled,
    unfiscalizedTrackingEnabled,
    outsideFiscalStatuses,
    enabledPremiumTools,
    internalOrdersCount,
    personalizationEnabled,
    personalizationProductIds,
  } = req.body || {};
  const patch = {};

  if (staleOrderThresholdDays !== undefined) {
    const n = Number(staleOrderThresholdDays);
    if (!Number.isFinite(n) || n <= 0) {
      return res.status(400).json({ error: "Broj dana mora biti pozitivan broj." });
    }
    patch.staleOrderThresholdDays = n;
  }
  if (ordersEnabled !== undefined) {
    patch.ordersEnabled = Boolean(ordersEnabled);
  }
  if (staleTrackingEnabled !== undefined) {
    patch.staleTrackingEnabled = Boolean(staleTrackingEnabled);
  }
  if (unfiscalizedTrackingEnabled !== undefined) {
    patch.unfiscalizedTrackingEnabled = Boolean(unfiscalizedTrackingEnabled);
  }
  if (outsideFiscalStatuses !== undefined) {
    if (
      !Array.isArray(outsideFiscalStatuses) ||
      !outsideFiscalStatuses.every(
        (s) => typeof s === "string" && /^[a-z0-9_-]+$/.test(s) && !NOT_OUTSIDE_FISCAL.has(s)
      )
    ) {
      return res.status(400).json({ error: "Izabrani statusi nisu ispravni." });
    }
    patch.outsideFiscalStatuses = [...new Set(outsideFiscalStatuses)];
  }
  if (enabledPremiumTools !== undefined) {
    if (
      !Array.isArray(enabledPremiumTools) ||
      !enabledPremiumTools.every((k) => typeof k === "string")
    ) {
      return res.status(400).json({ error: "enabledPremiumTools mora biti niz stringova." });
    }
    patch.enabledPremiumTools = enabledPremiumTools;
    // When each tool was last switched on — a tool can work only from that
    // moment on (e.g. Interni nalozi picks up orders from then). Switching
    // a tool off drops its timestamp, so switching it on again restarts it.
    const current = getSettings(req.company);
    const previous = new Set(current.enabledPremiumTools || []);
    const enabledAt = {};
    enabledPremiumTools.forEach((key) => {
      enabledAt[key] = previous.has(key)
        ? current.premiumToolsEnabledAt?.[key] || new Date().toISOString()
        : new Date().toISOString();
    });
    patch.premiumToolsEnabledAt = enabledAt;
  }
  if (internalOrdersCount !== undefined) {
    const n = Number(internalOrdersCount);
    if (!Number.isInteger(n) || n <= 0) {
      return res.status(400).json({ error: "Broj porudžbina mora biti pozitivan ceo broj." });
    }
    patch.internalOrdersCount = n;
  }
  if (personalizationEnabled !== undefined) {
    patch.personalizationEnabled = Boolean(personalizationEnabled);
  }
  if (personalizationProductIds !== undefined) {
    if (
      !Array.isArray(personalizationProductIds) ||
      !personalizationProductIds.every((id) => typeof id === "string" || typeof id === "number")
    ) {
      return res.status(400).json({ error: "personalizationProductIds mora biti niz ID-jeva." });
    }
    patch.personalizationProductIds = personalizationProductIds.map((id) => String(id).trim()).filter(Boolean);
  }

  res.json(updateSettings(req.company, patch));
});

module.exports = router;
