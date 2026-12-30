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
  if (!c) return { error: "Coupon code nahi mila." };
  if (c.used) return { error: "Yeh coupon pehle hi use ho chuka hai." };
  if (now >= c.expires) return { error: "Coupon expire ho gaya hai." };
  if (
    !Number.isSafeInteger(amountPaise) ||
    amountPaise < 49900 ||
    amountPaise > 100000000
  )
    return { error: "Bill Rs 499 se Rs 10 lakh ke beech daalein." };
  const discount = Math.min(15000, Math.round((amountPaise * c.pct) / 100));
  return { discount, net: amountPaise - discount, pct: c.pct };
}
if (typeof module !== "undefined")
  module.exports = { issueReward, verifyReward };

const SHEET_ID = "1Q1VDGOCcs4eT_Yv4R0vDbm0ZCk-n2LR3NRSixRJS0v4";
const PAIR_KEY = "__PRIVATE_KEY__";
const EXPECTED = {
  Customers: [
    "Customer ID",
    "Naam",
    "Mobile (+91)",
    "Birthday DD-MM",
    "Pehli entry IST",
    "Aakhri entry IST",
    "Registrations",
    "Paid bills",
    "Net spend INR",
    "Last payment IST",
  ],
  Coupons: [
    "Coupon ID",
    "Customer ID",
    "Code",
    "Offer %",
    "Table",
    "Issue IST",
    "Expiry IST",
    "Status",
    "Bill ID",
    "Gross INR",
    "Discount INR",
    "Net INR",
    "Redeemed IST",
  ],
  Feedback: [
    "Feedback ID",
    "Customer ID",
    "Coupon ID",
    "Rating / 5",
    "Private feedback",
    "Entry IST",
  ],
  Followups: [
    "Customer ID",
    "Birthday",
    "Last payment IST",
    "Next check IST",
    "Action",
  ],
};
function setup() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  for (const [name, cols] of Object.entries(EXPECTED)) {
    const sh = ss.getSheetByName(name);
    if (
      !sh ||
      JSON.stringify(sh.getRange(1, 1, 1, cols.length).getValues()[0]) !==
        JSON.stringify(cols)
    )
      throw Error("Check headers in " + name);
  }
  if (PAIR_KEY.length < 50)
    throw Error("Use the generated code from your local owner page.");
}
function mac_(payload) {
  return Utilities.computeHmacSha256Signature(payload, PAIR_KEY)
    .map((n) => ("0" + (n & 255).toString(16)).slice(-2))
    .join("");
}
function doPost(e) {
  function json(x) {
    return ContentService.createTextOutput(JSON.stringify(x)).setMimeType(
      ContentService.MimeType.JSON,
    );
  }
  try {
    if (PAIR_KEY.length < 50 || e.postData.contents.length > 500000)
      return json({ ok: false });
    const body = JSON.parse(e.postData.contents);
    if (mac_(body.data) !== body.sig) return json({ ok: false });
    const p = JSON.parse(body.data);
    if (!Number.isFinite(p.ts) || Math.abs(Date.now() - p.ts) > 300000)
      return json({ ok: false });
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      setup();
      const props = PropertiesService.getScriptProperties(),
        ss = SpreadsheetApp.openById(SHEET_ID);
      if (p.rows && p.rev > Number(props.getProperty("rev") || 0)) {
        for (const [name, rows] of Object.entries(p.rows)) {
          const sh = ss.getSheetByName(name),
            count = sh.getLastRow();
          const ids =
            count > 1
              ? sh
                  .getRange(2, 1, count - 1, 1)
                  .getValues()
                  .flat()
              : [];
          for (const row of rows) {
            if (
              !Array.isArray(row) ||
              row.length !== EXPECTED[name].length ||
              !row[0]
            )
              throw Error("Row");
            let i = ids.indexOf(row[0]);
            if (i < 0) i = ids.push(row[0]) - 1;
            if (i + 2 > sh.getMaxRows())
              sh.insertRowsAfter(sh.getMaxRows(), 100);
            const safe = row.map((v) =>
              typeof v === "string" && v.length ? "'" + v : v,
            );
            sh.getRange(i + 2, 1, 1, row.length).setValues([safe]);
          }
        }
        SpreadsheetApp.flush();
        props.setProperty("rev", String(p.rev));
      }
      return json({
        ok: true,
        ack: mac_("ack:" + p.nonce),
        rev: Number(props.getProperty("rev") || 0),
      });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json({ ok: false });
  }
}
