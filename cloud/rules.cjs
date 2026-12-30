// StockistFlow Cafe — shared coupon rules for local Node and Google Apps Script.
// The cashier uses the single local database. This script never authorises a second redemption.
function issueReward(randomInt, makeCode) {
  const roll = randomInt(100);
  return {
    code: makeCode(),
    pct: roll < 55 ? 5 : roll < 85 ? 10 : roll < 95 ? 15 : 20,
  };
}
function verifyReward(c, amountPaise, now) {
  if (!c) return { error: "Coupon code not found." };
  if (c.used) return { error: "This coupon has already been redeemed." };
  if (now >= c.expires) return { error: "This coupon has expired." };
  if (
    !Number.isSafeInteger(amountPaise) ||
    amountPaise < 49900 ||
    amountPaise > 100000000
  )
    return { error: "Enter a bill between ₹499 and ₹10,00,000." };
  const discount = Math.min(15000, Math.round((amountPaise * c.pct) / 100));
  return { discount, net: amountPaise - discount, pct: c.pct };
}
if (typeof module !== "undefined")
  module.exports = { issueReward, verifyReward };
