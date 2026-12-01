/**
 * @file        core/js/scope.js
 * @summary     Canlı sinyal grafiği (otomatik mod): XTAL1 saat girişi, ALE çıkışı ve programın kullandığı port pinleri.
 * @description Otomatik modda Osilatör panelinde bir mantık analizörü gibi çalışır. Sağ kenar "şimdi"dir; pencere son
 *              {@link SCOPE_REAL_MS} ms'lik ekran süresine karşılık gelen simülasyon zamanını gösterir:
 *
 *                  pencere (µs) = 8 s × 1 000 000 / ölçek        (×1 000 000 ölçekte son 8 µs)
 *
 *              - XTAL1 ve ALE hesaplanarak çizilir (her saat periyodu ayrı ayrı kaydedilmez). Bir periyot ekranda
 *                3 pikselden kısaysa tek tek çizilemez; o zaman bant olarak çizilir ve frekansı yazılır.
 *                ALE: klasik 8051'de f/6 (her cycle'da iki darbe); ADuC841'de her komutun ilk yarım periyodu.
 *              - Port pinleri kaydedilir: her komut (ya da kesme yanıtı) bitince pin seviyeleri değiştiyse
 *                {@link trace}'e eklenir (ui.js → runStage → traceSegment). Gösterilen pinler: programın okuduğu ya da
 *                yazdığı pinler ve çalışma sırasında seviyesi değişen pinler.
 *              - Bir pin düzenli olarak 1/0 oluyorsa (yazılımla PWM, kare dalga) son tam periyodundan frekans ve
 *                görev oranı (duty) hesaplanıp grafiğin altına yazılır. Bu çekirdekte PWM donanımı yoktur; PWM
 *                port pininden yazılımla üretilir ve burada görünür.
 *              - Komutlar arasında grafik kesik kesik değil akarak ilerler: "şimdi", son komutun bitiş zamanından
 *                sıradaki komutun süresi boyunca gerçek zamanla ilerletilir.
 *              Bu dosya işlemcinin durumunu değiştirmez; yalnızca kaydeder ve çizer.
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.4.0 (2026-12-01)
 */

/** Grafik penceresinin ekran süresi (ms). @type {number} */
const SCOPE_REAL_MS = 8000;

/** Kayıtta tutulan en fazla eleman; aşılınca en eski çeyrek silinir. @type {number} */
const TRACE_MAX = 20000;

/** Gösterilen en fazla pin satırı. @type {number} */
const SCOPE_MAX_PINS = 10;

/**
 * Çalışma kaydı.
 * @type {{segs: {t0: number, t1: number}[], pins: {t: number, v: number[]}[], lastReal: number}}
 *  - segs: komut ya da kesme yanıtı aralıkları (µs) — ADuC841'de ALE darbeleri bunlardan çizilir
 *  - pins: pin seviyeleri (P0…P3) ve değiştikleri an (µs)
 *  - lastReal: son kaydın yapıldığı gerçek an (performance.now)
 */
const trace = { segs: [], pins: [], lastReal: 0 };

/** Dört portun pin seviyeleri. @param {Cpu} c @returns {number[]} */
const pinsOf = c => PORTS.map(([, a]) => pinLevel(c, a));

/** Kaydı sıfırlar (derleme, reset). @param {Cpu} c @returns {void} */
function traceClear(c) {
  trace.segs = []; trace.pins = [{ t: c.timeUs, v: pinsOf(c) }]; trace.lastReal = performance.now();
}

/**
 * Biten bir komutu ya da kesme yanıtını kaydeder.
 * @param {Cpu} c
 * @param {number} t0 - Başlangıç zamanı (µs); bitiş `c.timeUs`.
 * @returns {void}
 */
function traceSegment(c, t0) {
  trace.segs.push({ t0, t1: c.timeUs });
  const v = pinsOf(c), last = trace.pins[trace.pins.length - 1];
  if (!last || v.some((x, k) => x !== last.v[k])) trace.pins.push({ t: c.timeUs, v });
  trace.lastReal = performance.now();
  if (trace.segs.length > TRACE_MAX) trace.segs.splice(0, TRACE_MAX / 4);
  if (trace.pins.length > TRACE_MAX) trace.pins.splice(0, TRACE_MAX / 4);
}

/** "Geri" ile dönülen andan sonraki kaydı siler. @param {number} t - µs @returns {void} */
function traceTrim(t) {
  while (trace.segs.length && trace.segs[trace.segs.length - 1].t1 > t) trace.segs.pop();
  while (trace.pins.length > 1 && trace.pins[trace.pins.length - 1].t > t) trace.pins.pop();
}

/**
 * Pencerenin genişliği (µs simülasyon zamanı).
 * Sabit hızda (ölçek < 0) her komut aynı ekran süresini alır; pencere son komutların ortalama süresinden bulunur.
 * @returns {number}
 */
function scopeWindowUs() {
  if (auto.scale > 0) return SCOPE_REAL_MS * 1000 / auto.scale;
  const s = trace.segs.slice(-20), avg = s.length ? s.reduce((a, x) => a + x.t1 - x.t0, 0) / s.length : cycleUs();
  return SCOPE_REAL_MS / -auto.scale * avg;
}

/**
 * Grafiğin sağ kenarı ("şimdi", µs). Çalışırken son komutun bitişinden itibaren sıradaki komutun süresi boyunca
 * gerçek zamanla ilerler; böylece grafik akar.
 * @returns {number}
 */
function scopeNowUs() {
  const c = app.cpu;
  if (!auto.active || !canRun()) return c.timeUs;
  const ms = nextWorkMs();
  const frac = ms > 0 ? Math.min(1, (performance.now() - trace.lastReal) / ms) : 0;
  return c.timeUs + frac * nextWorkUs();
}

/**
 * Gösterilecek pinler: programın kullandığı (ports.js) ya da kayıtta seviyesi değişen pinler.
 * @returns {{p: number, bit: number, name: string}[]}
 */
function scopePins() {
  const out = [];
  PORTS.forEach(([n, a], p) => {
    for (let bit = 0; bit < 8; bit++) {
      const u = app.portUse && app.portUse[a];
      const used = u && pinRole(u, bit) !== "free";
      const first = trace.pins[0].v[p] >> bit & 1;
      const moved = trace.pins.some(x => (x.v[p] >> bit & 1) !== first);
      if (used || moved) out.push({ p, bit, name: n + "." + bit });
    }
  });
  return out.slice(0, SCOPE_MAX_PINS);
}

/**
 * Bir pinin son tam periyodu: yükselen kenar → düşen kenar → yükselen kenar.
 * @param {number} p - Port sırası (0…3).
 * @param {number} bit
 * @returns {?{period: number, duty: number}} µs ve 0…1.
 */
function pinPeriod(p, bit) {
  const edges = [];
  for (let i = trace.pins.length - 1; i > 0 && edges.length < 3; i--) {
    const now = trace.pins[i].v[p] >> bit & 1, prev = trace.pins[i - 1].v[p] >> bit & 1;
    if (now !== prev) edges.push({ t: trace.pins[i].t, up: now === 1 });
  }
  if (edges.length < 3) return null;
  const [e2, e1, e0] = edges;              // e0 en eski
  const period = e2.t - e0.t;
  if (!(period > 0)) return null;
  const high = e0.up ? e1.t - e0.t : e2.t - e1.t;
  return { period, duty: high / period };
}

/** Frekansı okunur metne çevirir. @param {number} hz @returns {string} */
function fmtHz(hz) {
  const f = (v, d) => v.toLocaleString(LOCALE, { maximumFractionDigits: d });
  if (hz >= 1e6) return f(hz / 1e6, 4) + " MHz";
  if (hz >= 1e3) return f(hz / 1e3, 3) + " kHz";
  return f(hz, 2) + " Hz";
}

/** Grafiği çizer. @returns {void} */
function drawScope() {
  const cv = $("scope"), wrap = $("scopeWrap");
  const show = app.mode === "auto" && app.stage === 3;
  wrap.hidden = !show;
  if (!show) return;
  const pins = scopePins();
  const LBL = 66, ROW = 24, TOP = 18, rows = 2 + pins.length;
  const W = Math.max(200, wrap.clientWidth), H = TOP + rows * ROW + 4, dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + "px";
  }
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const tNow = scopeNowUs(), win = scopeWindowUs(), tStart = tNow - win, plotW = W - LBL - 6;
  const X = t => LBL + (t - tStart) / win * plotW;
  const yHi = r => TOP + r * ROW + 5, yLo = r => TOP + r * ROW + ROW - 5;

  // Zaman ekseni: sağ kenar "şimdi"
  g.font = "10px Consolas, monospace"; g.textAlign = "center"; g.textBaseline = "alphabetic";
  for (let k = 0; k <= 4; k++) {
    const x = LBL + k * plotW / 4;
    g.strokeStyle = "#e2e8f0"; g.beginPath(); g.moveTo(x + .5, TOP - 2); g.lineTo(x + .5, H - 2); g.stroke();
    g.fillStyle = "#64748b"; g.fillText(k === 4 ? T("now", "şimdi") : "−" + fmtTime(win * (4 - k) / 4), Math.min(x, W - 22), 11);
  }

  // Satır etiketleri
  const label = (r, text, color) => { g.fillStyle = color; g.font = "600 11px 'Segoe UI', Arial, sans-serif"; g.textAlign = "left"; g.fillText(text, 4, yLo(r) - 2); };

  /** Periyodik işaret: [kT + a, kT + b) aralıklarında 1. Çizilemeyecek kadar sıksa bant. */
  const periodic = (r, P, a, b, color, bandText) => {
    if (plotW * P / win < 3) {
      g.fillStyle = color + "22"; g.fillRect(LBL, yHi(r), plotW, yLo(r) - yHi(r));
      g.fillStyle = color; g.font = "10px Consolas, monospace"; g.textAlign = "left"; g.fillText(bandText, LBL + 6, yLo(r) - 4);
      return;
    }
    g.strokeStyle = color; g.lineWidth = 1.5; g.beginPath();
    let y = yLo(r); g.moveTo(LBL, y);
    for (let k = Math.floor(tStart / P); k * P < tNow; k++) {
      [[k * P + a, yHi(r)], [k * P + b, yLo(r)]].forEach(([t, ny]) => {
        if (t < tStart || t > tNow) return;
        const x = X(t); g.lineTo(x, y); g.lineTo(x, ny); y = ny;
      });
    }
    g.lineTo(X(tNow), y); g.stroke();
  };

  // XTAL1: kristal kare dalgası (giriş)
  const Tc = clockPeriodUs();
  label(0, "XTAL1", "#1d4ed8");
  periodic(0, Tc, 0, Tc / 2, "#1d4ed8", clock.mhz.toLocaleString(LOCALE) + T(" MHz square wave · period ", " MHz kare dalga · periyot ") + fmtTime(Tc) + T(" (too fast to draw at this scale)", " (bu ölçekte tek tek çizilemez)"));

  // ALE (çıkış)
  label(1, "ALE", "#c2410c");
  if (core().clocksPerCycle === 12) {
    periodic(1, 6 * Tc, Tc, 3 * Tc, "#c2410c", "f/6 = " + fmtHz(clock.mhz * 1e6 / 6) + T(" pulse train (too fast to draw at this scale)", " darbe dizisi (bu ölçekte tek tek çizilemez)"));
  } else {
    const segs = trace.segs.filter(s => s.t1 > tStart);
    if (segs.length > plotW / 2) periodic(1, 1e-9, 0, 0, "#c2410c", T("a T/2 pulse at every instruction start · " + segs.length + " instructions (too fast to draw at this scale)", "her komutun başında T/2'lik darbe · " + segs.length + " komut (bu ölçekte tek tek çizilemez)"));
    else {
      g.strokeStyle = "#c2410c"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(LBL, yLo(1));
      segs.forEach(s => {
        if (s.t0 < tStart) return;
        const x0 = X(s.t0), x1 = Math.max(x0 + 1.5, X(s.t0 + Tc / 2));
        g.lineTo(x0, yLo(1)); g.lineTo(x0, yHi(1)); g.lineTo(x1, yHi(1)); g.lineTo(x1, yLo(1));
      });
      g.lineTo(X(tNow), yLo(1)); g.stroke();
    }
  }

  // Port pinleri: kayıttan basamak çizgisi
  let i0 = 0;
  for (let lo = 0, hi = trace.pins.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (trace.pins[m].t <= tStart) { i0 = m; lo = m + 1; } else hi = m - 1; }
  const info = [];
  pins.forEach((pin, k) => {
    const r = 2 + k, lvl = x => (x.v[pin.p] >> pin.bit & 1) ? yHi(r) : yLo(r);
    label(r, pin.name, "#15803d");
    g.strokeStyle = "#15803d"; g.lineWidth = 1.5; g.beginPath();
    let y = lvl(trace.pins[i0]); g.moveTo(LBL, y);
    for (let i = i0 + 1; i < trace.pins.length && trace.pins[i].t <= tNow; i++) {
      const ny = lvl(trace.pins[i]); if (ny === y) continue;
      const x = X(trace.pins[i].t); g.lineTo(x, y); g.lineTo(x, ny); y = ny;
    }
    g.lineTo(X(tNow), y); g.stroke();
    const pp = pinPeriod(pin.p, pin.bit);
    if (pp) info.push("<b>" + pin.name + "</b>: f = " + fmtHz(1e6 / pp.period) + T(" · period ", " · periyot ") + fmtTime(pp.period) + T(" · duty ", " · görev oranı ") + "%" + (pp.duty * 100).toLocaleString(LOCALE, { maximumFractionDigits: 1 }));
  });

  // "Şimdi" çizgisi
  g.strokeStyle = "#7c3aed"; g.lineWidth = 1; g.beginPath(); g.moveTo(LBL + plotW + .5, TOP - 2); g.lineTo(LBL + plotW + .5, H - 2); g.stroke();

  const html = T("Window: last " + fmtTime(win) + " of simulated time", "Pencere: son " + fmtTime(win) + " simülasyon zamanı") + (auto.scale > 0 ? " (= " + SCOPE_REAL_MS / 1000 + T(" s on screen)", " s ekran süresi)") : "") +
    (pins.length ? "" : T(" · the program uses no port pin", " · program hiçbir port pinini kullanmıyor")) +
    (info.length ? '<div class="pwm">' + T("Periodic pins (software PWM / square wave): ", "Periyodik pinler (yazılımla PWM / kare dalga): ") + info.join(" · ") + "</div>" : "");
  if ($("scopeInfo").innerHTML !== html) $("scopeInfo").innerHTML = html;
}

// Grafik saniyede ~30 kez yeniden çizilir (yalnızca otomatik modda ve simülasyon açıkken görünür).
// Döngü sayfa tamamen yüklendikten sonra başlar: ekran (ui.js) bu dosyadan sonra yüklenir.
window.addEventListener("load", () => {
  let last = 0;
  const frame = now => { if (now - last > 33) { last = now; drawScope(); } requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
});
