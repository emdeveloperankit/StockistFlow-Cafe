const el = (id) => document.getElementById(id),
  token = location.hash.slice(1) || sessionStorage.getItem("owner");
if (location.hash) {
  sessionStorage.setItem("owner", token);
  history.replaceState(null, "", "/owner");
}
const money = (n) =>
    "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 }),
  show = (s, ok = false) => {
    el("message").textContent = s;
    el("message").className = "notice" + (ok ? " ok" : "");
  };
let info,
  active = "Counter",
  dirty = false;
const views = [
  "Counter",
  "Customers",
  "Coupons",
  "Feedback",
  "Followups",
  "Settings",
];
async function api(route, data = {}) {
  let r = await fetch("/staff/" + route, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(data),
    }),
    d = await r.json();
  if (!r.ok) {
    if (r.status === 401) {
      el("locked").hidden = false;
      el("desk").hidden = true;
    }
    throw Error(d.error);
  }
  return d;
}
const action = (f) => async (e) => {
  e?.preventDefault();
  show("");
  try {
    await f(e);
  } catch (ex) {
    show(ex.message);
  }
};
function put(target, tag, str, cls) {
  let n = document.createElement(tag);
  n.textContent = str;
  if (cls) n.className = cls;
  target.append(n);
  return n;
}
function table(id, header, data) {
  let root = el(id);
  root.replaceChildren();
  let t = put(root, "table", ""),
    tr = put(t, "tr", "");
  for (let v of header) put(tr, "th", v);
  for (let r of data) {
    tr = put(t, "tr", "");
    for (let v of r)
      put(tr, "td", v, typeof v === "string" && v.length > 36 ? "long" : "");
  }
  if (!data.length) put(root, "p", "No matching records.", "sub");
}
function filtered() {
  let q = el("search").value.toLowerCase().trim();
  return info.data[active].filter((r) => r.join(" ").toLowerCase().includes(q));
}
function recordTable() {
  table("rows", info.columns[active], filtered());
}
function draw() {
  const { Customers: c, Coupons: v, Feedback: f, Followups: h } = info.data;
  el("metrics").replaceChildren();
  for (let [key, val] of [
    ["Customers", c.length],
    ["Active coupons", v.filter((x) => x[7] === "Active").length],
    ["Redeemed", v.filter((x) => x[7] === "Redeemed").length],
    ["Net billing", money(c.reduce((a, x) => a + x[8], 0))],
  ]) {
    let box = put(el("metrics"), "div", "");
    put(box, "small", key);
    put(box, "b", val);
  }
  el("crm").href =
    "https://docs.google.com/spreadsheets/d/" + info.sheet + "/edit";
  el("syncState").textContent = info.pending
    ? info.pending + " updates pending"
    : "Synced · " + info.lastSync + " IST";
  el("lan").textContent = "Scan with your phone camera.";
  if (!dirty) el("review").value = info.review;
  const preview = el("reviewPreview");
  preview.hidden = !info.review;
  if (info.review) preview.href = info.review;
  else preview.removeAttribute("href");
  el("tableName").textContent = active;
  if (active === "Counter")
    table(
      "latest",
      ["Code", "Table", "Offer", "Issue IST", "Status"],
      v
        .slice()
        .sort((a, b) => b[5].localeCompare(a[5]))
        .slice(0, 5)
        .map((x) => [x[2], x[4], x[3] + "%", x[5], x[7]]),
    );
  else if (active !== "Settings") {
    el("hint").textContent =
      active === "Followups"
        ? "Birthdays and 30-day reminders update automatically."
        : "Cloud CRM · " + info.data[active].length + " entries";
    recordTable();
  }
}
async function load() {
  info = await api("data");
  el("desk").hidden = false;
  draw();
}
views.forEach((name, i) => {
  let b = put(el("tabs"), "button", name, i === 0 ? "current" : "");
  b.onclick = () => {
    show("");
    active = name;
    el("search").value = "";
    for (let x of el("tabs").children) x.classList.toggle("current", x === b);
    el("home").hidden = i !== 0;
    el("records").hidden = i === 0 || i === 5;
    el("setup").hidden = i !== 5;
    draw();
  };
});
let qseq = 0;
async function generate() {
  let n = ++qseq,
    t = el("table").value;
  if (!t) return;
  let x = await api("qr", { table: t });
  if (n !== qseq) return;
  el("qr").src = el("download").href = x.png;
  el("target").textContent = el("target").href = x.url;
  el("tableLabel").textContent = "Table " + t;
  el("download").download = "StockistFlow-Table-" + t + ".png";
}
el("table").oninput = action(generate);
el("print").onclick = () => print();
el("search").oninput = recordTable;
el("csv").onclick = () => {
  let csv = [info.columns[active], ...filtered()]
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            (typeof v === "string" && /^[\s]*[=+@-]/.test(v) ? "'" : "") +
            String(v).replace(/"/g, '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  let a = document.createElement("a");
  a.download = active + ".csv";
  a.href = URL.createObjectURL(
    new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
};
const payload = () => ({
  code: el("coupon").value,
  amount: el("gross").value,
  bill: el("bill").value,
});
let validated;
el("billing").oninput = (e) => {
  if (e.target !== el("bill")) {
    el("calc").hidden = el("redeem").hidden = true;
    validated = null;
  }
};
el("billing").onsubmit = action(async () => {
  let body = payload();
  let c = await api("check", body);
  if (body.code !== payload().code || body.amount !== payload().amount) return;
  validated = body;
  el("calc").hidden = el("redeem").hidden = false;
  el("calc").textContent =
    c.pct +
    "% off · Discount " +
    money(c.discount / 100) +
    " · Amount due " +
    money(c.net / 100);
});
el("redeem").onclick = action(async () => {
  let body = payload();
  if (
    !validated ||
    validated.code !== body.code ||
    validated.amount !== body.amount
  )
    throw Error("Verify the code first.");
  if (!body.bill.trim()) throw Error("Enter a bill ID.");
  el("redeem").disabled = true;
  try {
    const c = await api("redeem", body);
    show("Redeemed · " + c.code + " · " + money(c.net / 100) + " paid", true);
    el("billing").reset();
    el("calc").hidden = el("redeem").hidden = true;
    validated = null;
    await load();
  } finally {
    el("redeem").disabled = false;
  }
});
el("links").onsubmit = action(async () => {
  await api("review", { link: el("review").value });
  dirty = false;
  show("Google Maps settings saved.", true);
  await load();
});
el("review").oninput = () => (dirty = true);
el("logout").onclick = () => {
  sessionStorage.removeItem("owner");
  location.reload();
};
el("reload").onclick = action(load);
if (!token) el("locked").hidden = false;
else
  action(async () => {
    await load();
    await generate();
    setInterval(() => {
      if (!document.hidden) load().catch((e) => show(e.message));
    }, 10000);
  })();
