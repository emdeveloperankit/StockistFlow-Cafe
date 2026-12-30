const el = (id) => document.getElementById(id),
  table = new URLSearchParams(location.search).get("table") || "01";
el("table").textContent = "Table " + table;
const film = el("film"),
  ctx = film.getContext("2d", { willReadFrequently: true });
let token = localStorage.getItem("sfToken"),
  opened = localStorage.getItem("sfOpen") === token && !!token,
  rating = 0,
  loading = false,
  timer;
const showErr = (e) => (el("error").textContent = e.message);
async function request(route, data) {
  el("error").textContent = "";
  let r = await fetch("/" + route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...data, token }),
  });
  let d = await r.json();
  if (!r.ok) throw Object.assign(Error(d.error), { status: r.status });
  return d;
}
function reveal() {
  film.hidden = true;
  opened = true;
  localStorage.setItem("sfOpen", token);
  el("reveal").hidden = true;
  el("shown").hidden = false;
  el("prompt").textContent = "Your coupon is ready";
  el("percent").hidden = el("code").hidden = el("expiry").hidden = false;
}
function coat() {
  const w = (film.width = 640),
    h = (film.height = 270);
  ctx.globalCompositeOperation = "source-over";
  let g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#edb557");
  g.addColorStop(0.5, "#ffe1a1");
  g.addColorStop(1, "#ecaa55");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#a165223c";
  for (let i = 8; i < w; i += 23)
    for (let j = 7; j < h; j += 23) ctx.fillRect(i, j, 3, 3);
  ctx.fillStyle = "#663b14";
  ctx.font = "bold 33px system-ui";
  ctx.textAlign = "center";
  ctx.fillText("✦   SCRATCH HERE   ✦", 320, 145);
  ctx.globalCompositeOperation = "destination-out";
  ctx.lineWidth = 71;
  ctx.lineCap = "round";
}
let lastPoint;
function scratch(e) {
  if (!lastPoint && e.type !== "pointerdown") return;
  let r = film.getBoundingClientRect(),
    x = (640 * (e.clientX - r.left)) / r.width,
    y = (270 * (e.clientY - r.top)) / r.height;
  ctx.beginPath();
  ctx.moveTo(...(lastPoint || [x + 0.1, y]));
  ctx.lineTo(x, y);
  ctx.stroke();
  lastPoint = [x, y];
  const pixels = ctx.getImageData(0, 0, 640, 270).data;
  let n = 0;
  for (let i = 3; i < pixels.length; i += 212) if (pixels[i] < 40) n++;
  if (n > 1190) reveal();
}
film.onpointerdown = (e) => {
  film.setPointerCapture(e.pointerId);
  scratch(e);
};
film.onpointermove = scratch;
film.onpointercancel = film.onpointerup = () => (lastPoint = null);
el("reveal").onclick = reveal;
function paint(c) {
  const first = el("card").hidden;
  el("join").hidden = true;
  el("card").hidden = el("again").hidden = false;
  el("percent").textContent = c.pct + "% OFF";
  el("code").textContent = c.code.slice(0, 5) + "-" + c.code.slice(5);
  el("expiry").textContent = "Valid till " + c.expiry + " IST";
  el("tip").textContent =
    "Show this code at the counter. You can leave feedback after payment.";
  if (opened || c.status !== "Active") reveal();
  else if (first) coat();
  if (c.status !== "Active") {
    clearInterval(timer);
    el("refresh").hidden = true;
    el("prompt").textContent =
      c.status === "Expired" ? "Coupon expired" : "Payment confirmed";
    el("tip").textContent =
      c.status === "Expired"
        ? "You can claim a new coupon."
        : "Final bill ₹" + (c.net / 100).toFixed(2);
  }
  if (c.status === "Redeemed") {
    el("after").hidden = false;
    el("private").hidden = c.rated;
    el("saved").hidden = !c.rated;
    const google = el("google");
    google.hidden = !c.review;
    if (c.review) google.href = c.review;
    else google.removeAttribute("href");
  }
  if (first && c.status === "Active")
    timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 12000);
}
async function refresh() {
  if (loading) return;
  loading = true;
  try {
    paint(await request("receipt", {}));
  } catch (e) {
    if (e.status === 404) {
      localStorage.removeItem("sfToken");
      token = null;
    } else showErr(e);
  } finally {
    loading = false;
  }
}
el("join").bday.oninput = (e) => {
  let d = e.target.value.replace(/\D/g, "").slice(0, 4);
  e.target.value = d.length > 2 ? d.slice(0, 2) + "-" + d.slice(2) : d;
};
el("join").onsubmit = async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button");
  btn.disabled = true;
  try {
    let r = await request("claim", {
      ...Object.fromEntries(new FormData(e.target)),
      consent: e.target.elements.consent.checked,
      whatsapp: e.target.elements.whatsapp.checked,
      table,
    });
    token = r.token;
    localStorage.setItem("sfToken", token);
    paint(r);
  } catch (e) {
    showErr(e);
  } finally {
    btn.disabled = false;
  }
};
el("refresh").onclick = refresh;
el("again").onclick = () => {
  if (confirm("Remove this coupon from this browser? Save the code first.")) {
    localStorage.removeItem("sfToken");
    localStorage.removeItem("sfOpen");
    location.reload();
  }
};
for (let i = 1; i <= 5; i++) {
  const b = document.createElement("button");
  b.textContent = "☆";
  b.setAttribute("aria-label", i + " star");
  b.onclick = () => {
    rating = i;
    Array.from(el("stars").children).forEach((a, j) => {
      a.classList.toggle("on", j < i);
      a.textContent = j < i ? "★" : "☆";
    });
  };
  el("stars").append(b);
}
el("save").onclick = async () => {
  try {
    if (!rating) throw Error("Choose a star rating first.");
    await request("feedback", { rating, note: el("note").value });
    await refresh();
  } catch (e) {
    showErr(e);
  }
};
if (token) refresh();
