import { notifyOwner, notifyCustomer, thankCustomer } from './owner-alert.mjs';
import crypto from "node:crypto";
import qr from "qrcode";
import rules from "./rules.cjs";
import columns from "../columns.json" with { type: "json" };
const { issueReward, verifyReward } = rules;
const random = (n = 24) => crypto.randomBytes(n).toString("hex"),
  id = () => random(8),
  hash = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const day = 86400000,
  dt = (t) =>
    t
      ? new Date(t + 19800000).toISOString().slice(0, 16).replace("T", " ")
      : "";
function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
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
      ? "Birthday today"
      : next <= now
        ? p.paid
          ? "No visit in 30 days"
          : "Unused coupon"
        : "No action needed",
  ];
}
async function records(env, ids) {
  const stmt = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const one = (...args) => stmt(...args).first();
  const all = async (...args) => (await stmt(...args).all()).results;

  let data = { Customers: [], Coupons: [], Feedback: [], Followups: [] };
  for (let cid of ids) {
    const p = await one(stats + " WHERE p.id=? GROUP BY p.id", cid);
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
    for (let c of await all("SELECT * FROM coupons WHERE cid=?", cid))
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
    for (let f of await all("SELECT * FROM feedback WHERE cid=?", cid))
      data.Feedback.push([f.id, cid, f.coupon, f.rating, f.note, dt(f.at)]);
  }
  return data;
}

async function syncSheet(env, refresh = false) {
  const db = env.DB;
  if (refresh)
    await db
      .prepare("INSERT INTO sheet_queue(cid) SELECT id FROM people")
      .run();
  const batch = (
    await db
      .prepare("SELECT rev,cid FROM sheet_queue ORDER BY rev LIMIT 10")
      .all()
  ).results;
  if (!batch.length) return;
  const last = batch.at(-1).rev;
  // The local writer retired after signed revision 15.
  const rev = 15 + last;
  const ids = [...new Set(batch.map((item) => item.cid))];
  const nonce = random(12);
  const mac = (value) =>
    crypto.createHmac("sha256", env.SHEETS_KEY).update(value).digest("hex");
  const data = JSON.stringify({
    rev,
    rows: await records(env, ids),
    nonce,
    ts: Date.now(),
  });
  const response = await fetch(env.SHEETS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data, sig: mac(data) }),
    signal: AbortSignal.timeout(24000),
  });
  if (!response.ok) throw Error("Sheets response failed");
  const reply = await response.json();
  if (!reply.ok || reply.ack !== mac("ack:" + nonce) || reply.rev !== rev)
    throw Error("Sheets acknowledgment failed");
  await db.batch([
    db.prepare("DELETE FROM sheet_queue WHERE rev<=?").bind(last),
    db
      .prepare("INSERT OR REPLACE INTO config VALUES('lastSync',?)")
      .bind(dt(Date.now())),
  ]);
}

export default {
  async scheduled(event, env) {
    await syncSheet(env, event.cron === "31 18 * * *");
  },
  async fetch(req, env, ctx) {
    const enqueueSync = () =>
      ctx.waitUntil(
        syncSheet(env).catch(() =>
          console.warn("Sheets sync deferred to scheduled retry"),
        ),
      );
    const url = new URL(req.url),
      p = url.pathname;
    const headers = {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    };
    const json = (data, status = 200) =>
      Response.json(data, { status, headers });
    const stmt = (sql, ...args) => env.DB.prepare(sql).bind(...args);
    const one = (...args) => stmt(...args).first();
    const all = async (...args) => (await stmt(...args).all()).results;
    const review = async () =>
      (await one("SELECT v FROM config WHERE k='review'"))?.v || "";
    async function receipt(token) {
      const c = await one("SELECT * FROM coupons WHERE token=?", hash(token));
      if (!c) fail("Coupon not found.", 404);
      return {
        code: c.code,
        pct: c.pct,
        expiry: dt(c.expires),
        status: state(c),
        net: c.net,
        review: c.used ? await review() : "",
        rated: !!(await one("SELECT id FROM feedback WHERE coupon=?", c.id)),
      };
    }
    async function sendAlert(registration) {
      const result = await notifyOwner(env, registration);
      const record = { ...result, coupon: registration.code, time: dt(Date.now()) };
      await stmt("INSERT OR REPLACE INTO config VALUES('lastOwnerAlert',?)",JSON.stringify(record)).run();
      return record;
    }
    async function sendCustomerCoupon(registration) {
      const target = await one("SELECT v FROM config WHERE k='customerTest'");
      if (target?.v !== hash(registration.phone)) return;
      const result = await notifyCustomer(env, registration, dt(registration.issued + day));
      const record = { ...result, coupon: registration.code, time: dt(Date.now()) };
      await stmt("INSERT OR REPLACE INTO config VALUES('lastCustomerAlert',?)", JSON.stringify(record)).run();
    }
    async function register(a) {
      if (a.consent !== true)
        fail("Please agree to storage of your visit details.");
      const name = String(a.name || "")
          .trim()
          .normalize("NFC"),
        phone = String(a.phone || "")
          .replace(/[\s()-]/g, "")
          .replace(/^(?:\+91|91)(?=\d{10}$)/, ""),
        bday = String(a.bday || "").trim(),
        desk = String(a.table || "01");
      if (!/^[\p{L}][\p{L}\p{M} .'’-]{0,49}$/u.test(name))
        fail("Enter a valid name.");
      if (!/^[6-9][0-9]{9}$/.test(phone))
        fail("Enter a 10-digit Indian mobile number.");
      if (!/^\d{1,3}$/.test(desk)) fail("Invalid table number.");
      if (bday) {
        const [d, m] = bday.split("-").map(Number);
        if (
          !/^\d\d-\d\d$/.test(bday) ||
          m < 1 ||
          m > 12 ||
          d < 1 ||
          d > new Date(Date.UTC(2000, m, 0)).getUTCDate()
        )
          fail("Enter a valid birthday in DD-MM format.");
      }
      const p = await one("SELECT * FROM people WHERE phone=?", phone),
        now = Date.now(),
        cid = p?.id || id();
      const prev =
        p &&
        (await one(
          "SELECT * FROM coupons WHERE cid=? ORDER BY issued DESC LIMIT 1",
          cid,
        ));
      let demoClaim = false;
      if (prev && dt(prev.issued).slice(0, 10) === dt(now).slice(0, 10)) {
        if (prev.token === hash(a.token))
          return { token: a.token, ...(await receipt(a.token)) };
        // One extra visit for the owner's Table 04 demonstration.
        demoClaim = prev.code === "DC8E60AD68" && prev.used && desk === "04" &&
          env.WA_OWNER === "91" + phone && a.whatsapp === true;
        if (!demoClaim)
          fail("You already claimed a coupon today. Open it in the original browser.", 409);
      }
      const token = random(),
        offer = issueReward(
          (n) => crypto.randomInt(n),
          () => random(5).toUpperCase(),
        );
      const person = stmt(
        "INSERT INTO people VALUES(?,?,?,?,?,?,1) ON CONFLICT(phone) DO UPDATE SET name=excluded.name,bday=coalesce(nullif(excluded.bday,''),people.bday),last=excluded.last,returns=people.returns+1",
        cid,
        name,
        phone,
        bday,
        now,
        now,
      );
      await env.DB.batch([
        person,
        stmt(
          "INSERT OR REPLACE INTO whatsapp_consent(cid,opted_in,recorded_at,policy) VALUES(?,?,?,?)",
          cid,
          a.whatsapp === true ? 1 : 0,
          now,
          "coupon-review-birthday-v1",
        ),
        stmt(
          "INSERT INTO coupons(id,cid,code,token,pct,desk,issued,expires) VALUES(?,?,?,?,?,?,?,?)",
          demoClaim ? hash("demo:" + prev.id).slice(0, 16) : id(),
          cid,
          offer.code,
          hash(token),
          offer.pct,
          desk,
          now,
          now + day,
        ),
      ]);
      enqueueSync();
      const registration = { name, phone, bday: bday || p?.bday, desk, issued: now, code: offer.code, pct: offer.pct };
      ctx.waitUntil(sendAlert(registration));
      if (a.whatsapp === true) ctx.waitUntil(sendCustomerCoupon(registration));
      return { token, ...(await receipt(token)) };
    }
    async function sendPaymentThanks(coupon) {
      const customer = await one(
        "SELECT p.name,p.phone FROM people p JOIN whatsapp_consent w ON w.cid=p.id WHERE p.id=? AND w.opted_in=1",
        coupon.cid,
      );
      if (!customer) return;
      const target = await one("SELECT v FROM config WHERE k='customerTest'");
      if (target?.v !== hash(customer.phone)) return;
      const link = await review();
      const result = link ? await thankCustomer(env, customer, link) : { status: "missing_review_link" };
      const record = { ...result, coupon: coupon.code, time: dt(Date.now()) };
      await stmt("INSERT OR REPLACE INTO config VALUES('lastPaymentThanks',?)", JSON.stringify(record)).run();
    }
    async function cash(a, redeem) {
      let code = String(a.code || "")
          .replace(/[\s-]/g, "")
          .toUpperCase(),
        bill = String(a.bill || "")
          .trim()
          .toUpperCase();
      const c = await one("SELECT * FROM coupons WHERE code=?", code);
      if (!/^\d{1,7}(\.\d{1,2})?$/.test(String(a.amount)))
        fail("Check the bill amount.");
      let gross = Math.round(Number(a.amount) * 100),
        r = verifyReward(c, gross, Date.now());
      if (r.error) fail(r.error, 409);
      if (redeem) {
        if (!/^[A-Z0-9][A-Z0-9_/-]{0,39}$/.test(bill))
          fail("Enter a unique bill ID.");
        if (await one("SELECT id FROM coupons WHERE bill=?", bill))
          fail("This bill ID has already been used.", 409);
        const result = await stmt(
          "UPDATE coupons SET used=?,bill=?,gross=?,discount=?,net=? WHERE id=? AND used IS NULL AND expires>?",
          Date.now(),
          bill,
          gross,
          r.discount,
          r.net,
          c.id,
          Date.now(),
        ).run();
        if (!result.meta.changes) fail("Coupon unavailable", 409);
        enqueueSync();
        ctx.waitUntil(sendPaymentThanks(c));
      }
      return { ...r, code, redeemed: redeem };
    }

    try {
      if (
        ["GET", "HEAD"].includes(req.method) &&
        (/^\/codes\/Table-(0[1-9]|10)\.png$/.test(p) ||
          [
            "/tables",
            "/tables/",
            "/tables.js",
            "/tables.css",
            "/codes/StockistFlow-Tables-01-10.zip",
            "/",
            "/owner",
            "/app.js",
            "/owner.js",
            "/styles.css",
            "/cup.svg",
          ].includes(p))
      ) {
        const asset = await env.ASSETS.fetch(req);
        const result = new Response(asset.body, asset);
        for (const [key, value] of Object.entries(headers))
          result.headers.set(key, value);
        return result;
      }
      if (
        req.method !== "POST" ||
        !req.headers.get("content-type")?.startsWith("application/json") ||
        (req.headers.has("origin") && req.headers.get("origin") !== url.origin)
      )
        fail("Access denied.", 403);
      if (p.startsWith("/staff/")) {
        if (
          !env.ADMIN ||
          !crypto.timingSafeEqual(
            Buffer.from(hash(req.headers.get("authorization"))),
            Buffer.from(hash("Bearer " + env.ADMIN)),
          )
        )
          fail("Owner login required.", 401);
      } else {
        if (!["/claim", "/receipt", "/feedback"].includes(p))
          fail("Not found.", 404);
        const slot = Math.floor(Date.now() / 60000);
        const limit = await one(
          "INSERT INTO limits VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN slot=excluded.slot THEN n+1 ELSE 1 END,slot=excluded.slot RETURNING n",
          hash(p + req.headers.get("cf-connecting-ip")),
          slot,
        );
        if (limit.n > (p === "/receipt" ? 90 : 20))
          fail("Try again in one minute.", 429);
      }
      const body = await req.text();
      if (body.length > 8192) fail("Request too large", 413);
      let a;
      try {
        a = JSON.parse(body);
      } catch {
        fail("Invalid request");
      }
      if (!a || typeof a !== "object") fail("Invalid request");
      if (p === "/claim") return json(await register(a));
      if (p === "/receipt") return json(await receipt(a.token));
      if (p === "/feedback") {
        const c = await one(
          "SELECT * FROM coupons WHERE token=?",
          hash(a.token),
        );
        if (!c?.used || ![1, 2, 3, 4, 5].includes(a.rating))
          fail("Confirm payment and choose a valid rating.");
        await stmt(
          "INSERT INTO feedback VALUES(?,?,?,?,?,?)",
          id(),
          c.cid,
          c.id,
          a.rating,
          String(a.note || "")
            .trim()
            .slice(0, 400),
          Date.now(),
        ).run();
        enqueueSync();
        return json({ ok: true });
      }
      if (p === "/staff/check" || p === "/staff/redeem")
        return json(await cash(a, p.endsWith("redeem")));
      if (p === "/staff/customer-test") {
        if (a.phone !== undefined) {
          if (!/^[6-9][0-9]{9}$/.test(a.phone)) fail("Enter a 10-digit Indian mobile number.");
          await stmt("INSERT OR REPLACE INTO config VALUES('customerTest',?)", hash(a.phone)).run();
        }
        const last = await one("SELECT v FROM config WHERE k='lastCustomerAlert'");
        const thanks = await one("SELECT v FROM config WHERE k='lastPaymentThanks'");
        return json({ last: JSON.parse(last?.v || "null"), thanks: JSON.parse(thanks?.v || "null") });
      }
      if (p === "/staff/alert-status" || p === "/staff/retry-alert") {
        const last = await one("SELECT v FROM config WHERE k='lastOwnerAlert'");
        const prev = JSON.parse(last?.v || "null");
        if (p === "/staff/alert-status" || (prev?.coupon===a.code && prev?.status==='accepted')) return json(prev);
        const c = await one("SELECT c.code,c.pct,c.desk,c.issued,p.name,p.phone,p.bday FROM coupons c JOIN people p ON p.id=c.cid WHERE c.code=? AND c.issued>? AND c.used IS NULL",String(a.code),Date.now()-3600000);
        if (!c) fail("Recent active coupon required",404);
        return json(await sendAlert(c));
      }
      if (p === "/staff/data") {
        const ids = await all("SELECT id FROM people ORDER BY last DESC");
        return json({
          pending: (await one("SELECT count(*) n FROM sheet_queue")).n,
          lastSync: (await one("SELECT v FROM config WHERE k='lastSync'"))?.v,
          sheet: "1Q1VDGOCcs4eT_Yv4R0vDbm0ZCk-n2LR3NRSixRJS0v4",
          data: await records(
            env,
            ids.map((x) => x.id),
          ),
          columns: {
            ...columns,
            Customers: [
              "Customer ID",
              "Name",
              "Mobile (+91)",
              "Birthday DD-MM",
              "First visit IST",
              "Last visit IST",
              "Registrations",
              "Paid bills",
              "Net spend INR",
              "Last payment IST",
            ],
          },
          review: await review(),
          publicUrl: url.origin,
        });
      }
      if (p === "/staff/qr") {
        if (!/^\d{1,3}$/.test(a.table)) fail("Invalid table number.");
        const link = url.origin + "/?table=" + a.table;
        return json({
          url: link,
          png: await qr.toDataURL(link, {
            width: 640,
            margin: 4,
            color: { dark: "#133e35" },
          }),
        });
      }
      if (p === "/staff/review") {
        const link = String(a.link || "").trim();
        if (link) {
          const destination = URL.canParse(link) ? new URL(link) : null;
          if (
            !destination ||
            link.length > 2048 ||
            /[\s\\]/.test(link) ||
            destination.protocol !== "https:" ||
            destination.username ||
            destination.password ||
            destination.port
          )
            fail("Enter a valid HTTPS link for Google Maps.");
          const { hostname, pathname, searchParams } = destination;
          const valid =
            (hostname === "g.page" &&
              /^\/(?:r\/)?[\w.-]+\/review\/?$/.test(pathname)) ||
            (["maps.app.goo.gl", "share.google"].includes(hostname) &&
              /^\/[\w-]+\/?$/.test(pathname)) ||
            (hostname === "goo.gl" && /^\/maps\/[\w-]+\/?$/.test(pathname)) ||
            (hostname === "search.google.com" &&
              pathname === "/local/writereview" &&
              searchParams.get("placeid")) ||
            ([
              "www.google.com",
              "google.com",
              "www.google.co.in",
              "google.co.in",
            ].includes(hostname) &&
              /^\/maps(?:\/|$)/.test(pathname)) ||
            (["maps.google.com", "maps.google.co.in"].includes(hostname) &&
              (pathname === "/" || /^\/maps(?:\/|$)/.test(pathname)));
          if (!valid)
            fail("Enter a Google Maps or Google Business Profile review link.");
        }
        await stmt(
          "INSERT OR REPLACE INTO config VALUES('review',?)",
          link,
        ).run();
        return json({ ok: true });
      }
      fail("Not found.", 404);
    } catch (e) {
      if (/UNIQUE constraint/i.test(e.message))
        return json(
          { error: "This coupon, bill or feedback has already been recorded." },
          409,
        );
      return json(
        { error: e.status ? e.message : "Server error. Please try again." },
        e.status || 500,
      );
    }
  },
};
