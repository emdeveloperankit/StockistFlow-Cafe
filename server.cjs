"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  http = require("node:http"),
  crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite"),
  { issueReward, verifyReward } = require("./Code.gs"),
  qr = require("./qr.cjs");
const columns = require("./columns.json");
const gs = fs.readFileSync(path.join(__dirname, "Code.gs"), "utf8"),
  sheet = gs.match(/SHEET_ID\s*=\s*"([\w-]+)"/)[1];
const port = Number(process.env.PORT || 3210);
const lan = process.argv.includes("--lan"),
  ip =
    process.env.CAFE_IP ||
    Object.values(os.networkInterfaces())
      .flat()
      .find(
        (a) =>
          a.family === "IPv4" &&
          !a.internal &&
          /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address),
      )?.address;
if (lan && !ip) throw Error("Wi-Fi ka local IPv4 CAFE_IP mein set karein.");
const host = lan ? ip : "127.0.0.1",
  publicUrl = "http://" + host + ":" + port;
const store = path.resolve(
  process.env.CAFE_DATA || path.join(__dirname, "data"),
);
fs.mkdirSync(store, { recursive: true, mode: 0o700 });
process.umask(0o077);
const db = new DatabaseSync(path.join(store, "cafe.sqlite"));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS config(k TEXT PRIMARY KEY,v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY,name TEXT,phone TEXT UNIQUE,bday TEXT,first INTEGER,last INTEGER,returns INTEGER);
CREATE TABLE IF NOT EXISTS coupons(id TEXT PRIMARY KEY,cid TEXT REFERENCES people,code TEXT UNIQUE,token TEXT UNIQUE,pct INTEGER,desk TEXT,issued INTEGER,expires INTEGER,used INTEGER,bill TEXT UNIQUE,gross INTEGER,discount INTEGER,net INTEGER);
CREATE INDEX IF NOT EXISTS bycustomer ON coupons(cid,issued);
CREATE TABLE IF NOT EXISTS feedback(id TEXT PRIMARY KEY,cid TEXT REFERENCES people,coupon TEXT UNIQUE REFERENCES coupons,rating INTEGER,note TEXT,at INTEGER);
CREATE TABLE IF NOT EXISTS pending(rev INTEGER PRIMARY KEY AUTOINCREMENT,cid TEXT UNIQUE);
`);
const one = (s, ...x) => db.prepare(s).get(...x),
  all = (s, ...x) => db.prepare(s).all(...x),
  run = (s, ...x) => db.prepare(s).run(...x);
function atomic(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    let v = fn();
    db.exec("COMMIT");
    return v;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
const get = (k) => one("SELECT v FROM config WHERE k=?", k)?.v || "",
  set = (k, v) => run("INSERT OR REPLACE INTO config VALUES(?,?)", k, v);
const random = (n = 24) => crypto.randomBytes(n).toString("hex"),
  id = () => random(8),
  hash = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
for (let k of ["admin", "key"]) if (!get(k)) set(k, random(32));
const admin = get("admin"),
  key = get("key"),
  day = 86400000,
  dt = (t) =>
    t
      ? new Date(t + 19800000).toISOString().slice(0, 16).replace("T", " ")
      : "";
const fail = (message, status = 400) => {
  throw Object.assign(Error(message), { status });
};
function dirty(cid) {
  run("INSERT OR REPLACE INTO pending(cid) VALUES(?)", cid);
}
function migrateDay() {
  let today = dt(Date.now()).slice(0, 10);
  if (get("day") !== today)
    atomic(() => {
      run("INSERT OR REPLACE INTO pending(cid) SELECT id FROM people");
      set("day", today);
    });
}
function state(c) {
  return c.used ? "Redeemed" : Date.now() >= c.expires ? "Expired" : "Active";
}
const stats = `SELECT p.*,count(c.used) paid,coalesce(sum(c.net),0) spend,max(c.used) lastpaid FROM people p LEFT JOIN coupons c ON p.id=c.cid`;
function task(p) {
  let now = Date.now(),
    d = dt(now).slice(5, 10).split("-").reverse().join("-"),
    next = (p.lastpaid || p.last) + 30 * day;
  return [
    p.id,
    p.bday,
    dt(p.lastpaid),
    dt(next),
    p.bday === d
      ? "Aaj birthday"
      : next <= now
        ? p.paid
          ? "30 din se visit nahi"
          : "Coupon use nahi hua"
        : "Abhi kuch nahi",
  ];
}
function rows(ids) {
  let data = { Customers: [], Coupons: [], Feedback: [], Followups: [] };
  for (let cid of ids) {
    const p = one(stats + " WHERE p.id=? GROUP BY p.id", cid);
    data.Customers.push([
      cid,
      p.name,
      p.phone,
      p.bday,
      dt(p.first),
      dt(p.last),
      p.returns,
      p.paid,
      p.spend / 100,
      dt(p.lastpaid),
    ]);
    data.Followups.push(task(p));
    for (let c of all("SELECT * FROM coupons WHERE cid=?", cid))
      data.Coupons.push([
        c.id,
        cid,
        c.code,
        c.pct,
        c.desk,
        dt(c.issued),
        dt(c.expires),
        state(c),
        c.bill || "",
        ...["gross", "discount", "net"].map((k) =>
          c[k] == null ? "" : c[k] / 100,
        ),
        dt(c.used),
      ]);
    for (let f of all("SELECT * FROM feedback WHERE cid=?", cid))
      data.Feedback.push([f.id, cid, f.coupon, f.rating, f.note, dt(f.at)]);
  }
  return data;
}
const mac = (s) => crypto.createHmac("sha256", key).update(s).digest("hex");
async function signed(url, obj) {
  const nonce = random(12),
    data = JSON.stringify({ ...obj, ts: Date.now(), nonce });
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data, sig: mac(data) }),
    signal: AbortSignal.timeout(40000),
  });
  const out = await response.json();
  if (!out.ok || out.ack !== mac("ack:" + nonce))
    throw Error("Google connection failed");
  return out;
}
let busy = false,
  syncError = "";
async function sync() {
  let url = get("url");
  if (!url || busy) return;
  busy = true;
  try {
    let batch = all("SELECT * FROM pending ORDER BY rev LIMIT 12");
    if (!batch.length) return;
    const rev = batch.at(-1).rev;
    const response = await signed(url, {
      rev,
      rows: rows(batch.map((x) => x.cid)),
    });
    if (response.rev !== rev) throw Error("Revision conflict");
    run("DELETE FROM pending WHERE rev<=?", rev);
    set("lastSync", dt(Date.now()));
    syncError = "";
  } catch {
    syncError = "Google sync ruka hai. Local entries safe hain.";
  } finally {
    busy = false;
  }
}
migrateDay();
setInterval(() => {
  migrateDay();
  sync();
}, 30000).unref();
function receipt(token) {
  const c = one("SELECT * FROM coupons WHERE token=?", hash(token));
  if (!c) fail("Coupon nahi mila.", 404);
  return {
    code: c.code,
    pct: c.pct,
    expiry: dt(c.expires),
    status: state(c),
    net: c.net,
    review: get("review"),
    rated: !!one("SELECT id FROM feedback WHERE coupon=?", c.id),
  };
}
function register(a) {
  return atomic(() => {
    if (a.consent !== true) fail("CRM permission zaroori hai.");
    const name = String(a.name || "")
        .trim()
        .normalize("NFC"),
      phone = String(a.phone || "")
        .replace(/[\s()-]/g, "")
        .replace(/^(?:\+91|91)(?=\d{10}$)/, ""),
      bday = String(a.bday || "").trim(),
      desk = String(a.table || "01");
    if (!/^[\p{L}][\p{L}\p{M} .'’-]{0,49}$/u.test(name))
      fail("Sahi naam daalein.");
    if (!/^[6-9][0-9]{9}$/.test(phone))
      fail("10 digit ka Indian mobile number daalein.");
    if (!/^\d{1,3}$/.test(desk)) fail("Table number galat hai.");
    if (bday) {
      const [d, m] = bday.split("-").map(Number);
      if (
        !/^\d\d-\d\d$/.test(bday) ||
        m < 1 ||
        m > 12 ||
        d < 1 ||
        d > new Date(Date.UTC(2000, m, 0)).getUTCDate()
      )
        fail("Birthday DD-MM format mein daalein.");
    }
    const p = one("SELECT * FROM people WHERE phone=?", phone),
      now = Date.now(),
      cid = p?.id || id();
    const prev =
      p &&
      one(
        "SELECT * FROM coupons WHERE cid=? ORDER BY issued DESC LIMIT 1",
        cid,
      );
    if (prev && dt(prev.issued).slice(0, 10) === dt(now).slice(0, 10)) {
      if (prev.token === hash(a.token))
        return { token: a.token, ...receipt(a.token) };
      fail(
        "Aaj ka coupon pehle hi issue hua hai. Pehle wale browser mein kholein.",
        409,
      );
    }
    if (p)
      run(
        "UPDATE people SET name=?,bday=?,last=?,returns=returns+1 WHERE id=?",
        name,
        bday || p.bday,
        now,
        cid,
      );
    else
      run(
        "INSERT INTO people VALUES(?,?,?,?,?,?,1)",
        cid,
        name,
        phone,
        bday,
        now,
        now,
      );
    const token = random(),
      offer = issueReward(
        (n) => crypto.randomInt(n),
        () => random(5).toUpperCase(),
      );
    run(
      "INSERT INTO coupons(id,cid,code,token,pct,desk,issued,expires) VALUES(?,?,?,?,?,?,?,?)",
      id(),
      cid,
      offer.code,
      hash(token),
      offer.pct,
      desk,
      now,
      now + day,
    );
    dirty(cid);
    return { token, ...receipt(token) };
  });
}
function cash(a, redeem) {
  return atomic(() => {
    let code = String(a.code || "")
        .replace(/[\s-]/g, "")
        .toUpperCase(),
      bill = String(a.bill || "")
        .trim()
        .toUpperCase();
    const c = one("SELECT * FROM coupons WHERE code=?", code);
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(String(a.amount)))
      fail("Bill amount check karein.");
    let gross = Math.round(Number(a.amount) * 100),
      r = verifyReward(c, gross, Date.now());
    if (r.error) fail(r.error, 409);
    if (redeem) {
      if (!/^[A-Z0-9][A-Z0-9_/-]{0,39}$/.test(bill))
        fail("Unique bill ID daalein.");
      if (one("SELECT id FROM coupons WHERE bill=?", bill))
        fail("Bill ID pehle use ho chuki hai.", 409);
      run(
        "UPDATE coupons SET used=?,bill=?,gross=?,discount=?,net=? WHERE id=? AND used IS NULL",
        Date.now(),
        bill,
        gross,
        r.discount,
        r.net,
        c.id,
      );
      dirty(c.cid);
    }
    return { ...r, code, redeemed: redeem };
  });
}
const limits = new Map();
setInterval(() => limits.clear(), 60000).unref();
function rate(req, p, n) {
  const k = req.socket.remoteAddress + p,
    v = (limits.get(k) || 0) + 1;
  limits.set(k, v);
  if (v > n) fail("Ek minute baad try karein.", 429);
}
const isLocal = (req) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
const files = {
  "/": "index.html",
  "/owner": "owner.html",
  "/styles.css": "styles.css",
  "/app.js": "app.js",
  "/owner.js": "owner.js",
  "/cup.svg": "cup.svg",
};
async function handler(req, res) {
  const send = (data, type = "application/json", status = 200) => {
    res.writeHead(status, {
      "Content-Type": type + "; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    res.end(type === "application/json" ? JSON.stringify(data) : data);
  };
  try {
    let local = isLocal(req),
      authority = req.headers.host;
    if (
      ![host + ":" + port, "localhost:" + port, "127.0.0.1:" + port].includes(
        authority,
      )
    )
      fail("Host allowed nahi hai.", 403);
    const u = new URL(req.url, "http://" + authority),
      p = u.pathname;
    if ((p.startsWith("/owner") || p.startsWith("/staff/")) && !local)
      fail("Owner panel sirf local laptop par khulega.", 403);
    if (req.method === "GET" && Object.hasOwn(files, p)) {
      let f = files[p];
      return send(
        fs.readFileSync(path.join(__dirname, "web", f)),
        {
          html: "text/html",
          css: "text/css",
          js: "text/javascript",
          svg: "image/svg+xml",
        }[f.split(".").pop()],
      );
    }
    if (
      req.method !== "POST" ||
      !req.headers["content-type"]?.startsWith("application/json") ||
      (req.headers.origin && req.headers.origin !== "http://" + authority)
    )
      fail("Allowed nahi hai.", 403);
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 8192) fail("Request bahut badi hai.", 413);
    }
    let a;
    try {
      a = JSON.parse(body);
    } catch {
      fail("Invalid request");
    }
    if (!a || typeof a !== "object") fail("Invalid request");
    if (p.startsWith("/staff/")) {
      if (req.headers.authorization !== "Bearer " + admin) {
        rate(req, p, 6);
        fail("Terminal se owner login link kholein.", 401);
      }
    }
    if (p === "/claim") {
      rate(req, p, 25);
      send(register(a));
    } else if (p === "/receipt") {
      rate(req, p, 90);
      return send(receipt(a.token));
    } else if (p === "/feedback") {
      rate(req, p, 20);
      const c = one("SELECT * FROM coupons WHERE token=?", hash(a.token));
      if (!c?.used || ![1, 2, 3, 4, 5].includes(a.rating))
        fail("Paid bill aur rating check karein.");
      if (one("SELECT id FROM feedback WHERE coupon=?", c.id))
        fail("Feedback mil chuka hai.", 409);
      atomic(() => {
        run(
          "INSERT INTO feedback VALUES(?,?,?,?,?,?)",
          id(),
          c.cid,
          c.id,
          a.rating,
          String(a.note || "")
            .trim()
            .slice(0, 400),
          Date.now(),
        );
        dirty(c.cid);
      });
      send({ ok: true });
    } else if (p === "/staff/check" || p === "/staff/redeem")
      send(cash(a, p === "/staff/redeem"));
    else if (p === "/staff/data") {
      migrateDay();
      let data = rows(
        all("SELECT id FROM people ORDER BY last DESC").map((p) => p.id),
      );
      return send({
        data,
        columns,
        publicUrl,
        lan,
        sheet,
        review: get("review"),
        pending: one("SELECT count(*) n FROM pending").n,
        connected: !!get("url"),
        syncError,
        lastSync: get("lastSync"),
        busy,
      });
    } else if (p === "/staff/qr") {
      if (!/^\d{1,3}$/.test(a.table)) fail("1 se 3 digits daalein.");
      let url = publicUrl + "/?table=" + a.table;
      return send({
        url,
        png: await qr.toDataURL(url, {
          width: 640,
          margin: 4,
          errorCorrectionLevel: "M",
          color: { dark: "#133e35" },
        }),
      });
    } else if (p === "/staff/script")
      return send({ script: gs.replace("__PRIVATE_KEY__", key) });
    else if (p === "/staff/connect") {
      if (
        !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(a.url)
      )
        fail("Google Apps Script ka /exec link daalein.");
      try {
        const test = await signed(a.url, {});
        if (
          test.rev >
          (one("SELECT seq FROM sqlite_sequence WHERE name='pending'")?.seq ||
            0)
        )
          fail("Alag database");
      } catch {
        fail(
          "Google setup verify nahi hua. Code, key aur deployment permissions check karein.",
        );
      }
      set("url", a.url);
      syncError = "";
      send({ ok: true });
    } else if (p === "/staff/sync") {
      await sync();
      return send({ ok: true });
    } else if (p === "/staff/review") {
      let link = String(a.link || "").trim();
      if (
        link &&
        !/^https:\/\/(?:g\.page|maps\.app\.goo\.gl|search\.google\.com|maps\.google\.com|www\.google\.com)\/[^\s]+$/.test(
          link,
        )
      )
        fail("Google ka official review link daalein.");
      set("review", link);
      return send({ ok: true });
    } else fail("Nahi mila.", 404);
    sync();
  } catch (e) {
    if (!res.headersSent)
      send(
        { error: e.status ? e.message : "Server error. Dobara try karein." },
        "application/json",
        e.status || 500,
      );
  }
}
function openOwner() {
  const link = "http://127.0.0.1:" + port + "/owner#" + admin;
  if (process.argv.includes("--open")) {
    const platform = process.platform;
    const launch =
      platform === "win32"
        ? ["rundll32.exe", "url.dll,FileProtocolHandler", link]
        : platform === "darwin"
          ? ["open", link]
          : ["xdg-open", link];
    const child = require("node:child_process").spawn(
      launch[0],
      launch.slice(1),
      { stdio: "ignore", detached: true },
    );
    child.on("error", () =>
      console.log("Private owner URL browser mein kholein."),
    );
    child.unref();
  }
}
const web = http.createServer(handler);
web.listen(port, lan ? "0.0.0.0" : "127.0.0.1", () => {
  console.log("Customer:", publicUrl);
  console.log("Owner (private): http://127.0.0.1:" + port + "/owner#" + admin);
  openOwner();
  sync();
});
