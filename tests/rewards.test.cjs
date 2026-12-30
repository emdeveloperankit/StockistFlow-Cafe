const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  os = require("node:os"),
  cp = require("node:child_process"),
  vm = require("node:vm"),
  { once } = require("node:events"),
  { DatabaseSync } = require("node:sqlite");
const { verifyReward, issueReward } = require("../Code.gs");
test("Offer bands, expiry and discount cap", () => {
  assert.deepEqual(
    [0, 54, 55, 84, 85, 94, 95, 99].map(
      (x) =>
        issueReward(
          () => x,
          () => null,
        ).pct,
    ),
    [5, 5, 10, 10, 15, 15, 20, 20],
  );
  let c = { expires: 200, pct: 20 };
  assert.equal(verifyReward(c, 100000, 100).discount, 15000);
  for (let a of [
    verifyReward(c, 49899, 100),
    verifyReward(c, 50000, 200),
    verifyReward({ ...c, used: 200 }, 50000, 100),
  ])
    assert(a.error);
});
test("Signed Sheets request, replay, upsert and rejecting tampering (mock Google runtime)", () => {
  const fake = {},
    cols = require("../columns.json"),
    props = new Map(),
    secret = "a".repeat(64);
  for (let [n, items] of Object.entries(cols)) fake[n] = [items];
  const sheet = (n) => ({
    getLastRow: () => fake[n].length,
    getMaxRows: () => 1000,
    getRange: (r, c, h, w) => ({
      getValues: () =>
        fake[n]
          .slice(r - 1, r - 1 + h)
          .map((row) => row.slice(c - 1, c - 1 + w)),
      setValues: ([vs]) => {
        fake[n][r - 1] = vs.map((v) =>
          typeof v === "string" ? v.replace(/^'/, "") : v,
        );
      },
    }),
  });
  const ctx = {
    SpreadsheetApp: {
      openById: () => ({ getSheetByName: sheet }),
      flush: () => {},
    },
    ContentService: {
      createTextOutput: (str) => ({ setMimeType: () => JSON.parse(str) }),
      MimeType: { JSON: 1 },
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.get(k),
        setProperty: (k, v) => props.set(k, v),
      }),
    },
    Utilities: {
      computeHmacSha256Signature: (s, k) => [
        ...crypto.createHmac("sha256", k).update(s).digest(),
      ],
    },
  };
  vm.runInNewContext(
    fs
      .readFileSync(path.resolve(__dirname, "../Code.gs"), "utf8")
      .replace("__PRIVATE_KEY__", secret),
    ctx,
  );
  function post(rev, text, tamper = false) {
    const data = JSON.stringify({
      ts: Date.now(),
      nonce: "123",
      rev,
      rows: { Feedback: [["id1", "id2", "id3", 4, text, "date"]] },
    });
    let sig = crypto.createHmac("sha256", secret).update(data).digest("hex");
    return ctx.doPost({
      postData: { contents: JSON.stringify({ data, sig: tamper ? "x" : sig }) },
    });
  }
  assert(!post(1, "bad", true).ok);
  assert(post(1, "A").ok);
  assert(post(2, "B").ok);
  post(1, "A");
  assert.equal(fake.Feedback.length, 2);
  assert.equal(fake.Feedback[1][4], "B");
});
test("Real SQLite, QR decode, authentication, cooldown, one use, concurrency, feedback and restart", async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "sf-tests-")),
    port = 33800 + crypto.randomInt(500),
    base = "http://127.0.0.1:" + port;
  let child, key;
  async function start() {
    child = cp.spawn(process.execPath, ["server.cjs"], {
      cwd: path.join(__dirname, ".."),
      env: { ...process.env, PORT: "" + port, CAFE_DATA: data },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let msg = "";
    for await (const part of child.stdout) {
      msg += part;
      if (msg.includes("/owner#")) {
        key = msg.trim().split("#").at(-1);
        break;
      }
    }
  }
  async function stop() {
    if (child.exitCode === null) {
      child.kill();
      await once(child, "exit");
    }
  }
  t.after(async () => {
    await stop();
    fs.rmSync(data, { recursive: true, force: true });
  });
  await start();
  async function post(name, body = {}, auth = true) {
    let r = await fetch(base + "/" + name, {
      method: "POST",
      headers: {
        Authorization: auth ? "Bearer " + key : "",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  }
  assert.equal((await post("staff/data", {}, false)).status, 401);
  let qr = await post("staff/qr", { table: "05" }),
    img = require("pngjs").PNG.sync.read(
      Buffer.from(qr.png.split(",")[1], "base64"),
    );
  assert.equal(
    require("jsqr")(img.data, img.width, img.height).data,
    base + "/?table=05",
  );
  const a = { name: "Demo", phone: "9999999900", bday: "29-02", consent: true };
  assert.equal((await post("claim", { ...a, bday: "31-02" })).status, 400);
  assert.equal((await post("claim", { ...a, consent: false })).status, 400);
  let { token, code } = await post("claim", a);
  assert.equal(code.length, 10);
  assert.equal((await post("claim", a)).status, 409);
  assert.equal((await post("claim", { ...a, token })).code, code);
  assert.equal((await post("feedback", { token, rating: 5 })).status, 400);
  const check = { code, bill: "bill-test", amount: "750.50" };
  assert.equal((await post("staff/check", check)).status, 200);
  let re = await Promise.all([1, 2].map(() => post("staff/redeem", check)));
  assert.deepEqual(re.map((x) => x.status).sort(), [200, 409]);
  assert.equal(
    (await post("staff/review", { link: "https://g.page/r/test/review" }))
      .status,
    200,
  );
  assert.equal(
    (await post("feedback", { token, rating: 1, note: "=2+2" })).status,
    200,
  );
  assert.equal((await post("feedback", { token, rating: 5 })).status, 409);
  assert.equal(
    (await post("receipt", { token })).review,
    "https://g.page/r/test/review",
  );
  await stop();
  let db = new DatabaseSync(path.join(data, "cafe.sqlite"));
  db.exec("UPDATE coupons SET issued=issued-86400000");
  db.close();
  await start();
  assert.equal((await post("receipt", { token })).status, "Redeemed");
  const second = await post("claim", a);
  assert.notEqual(second.code, code);
  assert.equal(
    (await post("staff/redeem", { ...check, code: second.code })).status,
    409,
  );
  let result = await post("staff/data");
  assert.equal(result.data.Customers.length, 1);
  assert.equal(result.data.Customers[0][6], 2);
  assert.equal(result.pending, 1);
  assert.equal(result.data.Coupons.length, 2);
});
