const path = require("path");
const fs = require("fs");

// "Promet bez PDV-a" under "Ukupan prihod" and "Besplatne dostave" in the
// logistics card on the manager home page.
//
// Line item totals and shipping in the orders cache include VAT: none of
// the stores computes tax in WooCommerce (checked 2026-11-23 — items +
// shipping equal the order total on every store), so prices are entered
// gross. Each line comes out at its own rate from Eurocom's ERP (OpPIS VAT
// code per SKU, premium eurocom/articleCosts.js); a SKU without one, and
// shipping, at DEFAULT_VAT_RATE.

// What the store pays the courier for one parcel it ships for free, excl.
// VAT (given by the merchant, 2026-11-23).
const FREE_SHIPPING_COST_NET = Number(process.env.FREE_SHIPPING_COST_NET) || 416;
const DEFAULT_VAT_RATE = 20;

function toNumber(value) {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

// Shipped (not picked up in person) and the customer paid nothing for it.
// No shipping method at all (manually entered orders) isn't counted — no
// way to tell whether anything was shipped.
function isFreeShipping(order) {
  return Boolean(order.shippingMethod) && !order.isPickup && toNumber(order.shippingTotal) === 0;
}

function freeShippingStats(orders) {
  const count = orders.filter(isFreeShipping).length;
  return { count, cost: count * FREE_SHIPPING_COST_NET };
}

// VAT rates come from Eurocom's ERP through the premium eurocom module —
// absent in a public checkout, so loaded only if it's there.
function loadVatRatesModule() {
  const file = path.join(__dirname, "..", "premium", "eurocom", "articleCosts.js");
  return fs.existsSync(file) ? require(file) : null;
}

// orders: realized orders of the period. vatRates: Map<SKU upper, rate>.
function netRevenue(orders, vatRates) {
  let total = 0;
  orders.forEach((order) => {
    (order.items || []).forEach((item) => {
      const sku = item.sku ? String(item.sku).trim().toUpperCase() : "";
      const rate = (sku ? vatRates.get(sku) : undefined) ?? DEFAULT_VAT_RATE;
      total += toNumber(item.total) / (1 + rate / 100);
    });
    total += toNumber(order.shippingTotal) / (1 + DEFAULT_VAT_RATE / 100);
  });
  return total;
}

module.exports = { FREE_SHIPPING_COST_NET, isFreeShipping, freeShippingStats, loadVatRatesModule, netRevenue };
