/**
 * Apply a percentage discount to a price.
 * @param {number} price  Price in rupees, must be 0 or more.
 * @param {number} pct    Discount percent, from 0 to 100.
 * @returns {number} The discounted price, rounded to 2 decimals.
 * @throws {RangeError} If pct is outside 0–100.
 */
export function applyDiscount(price, pct) {
  if (pct > 100) throw new RangeError("pct must be 0–100");
  return Math.round(price * (1 - pct / 100) * 100) / 100;
}

/**
 * Total of a cart: the sum of price × qty for each line.
 * @param {{ price: number, qty: number }[]} items
 */
export function cartTotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.qty, 0);
}

/** Format a price for display: 1234.5 → "₹1234.50", -5 → "-₹5.00". */
export function formatPrice(amount) {
  if (amount < 0) return "-₹" + (-amount).toFixed(2);
  return "₹" + amount.toFixed(2);
}
