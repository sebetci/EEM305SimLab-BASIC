/**
 * @file        core/js/panels.js
 * @summary     Osilatör, Timer ve Kesme panelleri: çizim ve düğmeler (hesap yapmaz).
 * @description - Osilatör paneli: çekirdek (ADuC841 / klasik 8051) ve kristal frekansı seçilir; saat periyodu,
 *                bir cycle'ın süresi, son komutun ve programın toplam süresi gösterilir. Altındaki zamanlama
 *                diyagramı son komut için giriş işaretini (XTAL1 saat işareti) ve çıkış işaretini (ALE) çizer.
 *                Otomatik modda bu diyagramın yerine canlı sinyal grafiği (scope.js) gösterilir.
 *              - Timer sekmesi: TMOD/TCON bitleri, TH/TL değerleri, mod, sayım kaynağı ve taşmaya kalan süre.
 *              - Kesmeler sekmesi: her kaynağın bayrak, izin ve öncelik durumu; "Tetikle" düğmeleri.
 *                INT0/INT1 için düğme, ilgili pine (P3.2/P3.3) bir 1→0→1 darbesi uygular (kenar tetiklemede IEx
 *                kurulur); seviye tetiklemede pini 0/1 yapar. Timer kesmeleri için TFx bayrağını elle kurar.
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.4.0 (2026-12-01)
 */

// === Osilatör ===

/**
 * Son çözülen (yoksa son yürütülen) komut: zamanlama diyagramı bunu çizer.
 * @returns {?OpcodeEntry}
 */
function lastEntry() {
  const c = app.cpu;
  if (c.decoded) return c.decoded.entry;
  if (c.ir.length) return OPCODE_TABLE[c.ir[0]];
  return null;
}

/** Osilatör panelini çizer. @returns {void} */
function renderOsc() {
  const c = app.cpu, k = core(), e = lastEntry(), n = e ? instrCycles(e) : 1;
  const over = clock.mhz > k.maxMHz;
  const row = (a, b, note) => "<tr><th>" + a + "</th><td>" + b + "</td><td class=\"muted\">" + (note || "") + "</td></tr>";
  let h = '<div class="oscCtl"><label>' + T("Core", "Çekirdek") + ' <select id="selCore">' + Object.keys(CORES).map(id => '<option value="' + id + '"' + (id === clock.core ? " selected" : "") + ">" + CORES[id].name + "</option>").join("") + "</select></label>" +
    '<label>' + T("Crystal", "Kristal") + ' <input id="inMhz" type="number" min="0.032" max="40" step="0.0001" value="' + clock.mhz + '"> MHz</label>' +
    '<span class="presets">' + XTAL_PRESETS.map(f => '<button class="pre' + (f === clock.mhz ? " on" : "") + '" data-mhz="' + f + '">' + f.toLocaleString(LOCALE) + "</button>").join("") + "</span></div>";
  if (over) h += '<div class="warn">' + T(clock.mhz + " MHz exceeds the maximum of " + k.name + " (" + k.maxMHz + " MHz); a real circuit would not run.", clock.mhz + " MHz, " + k.name + " için en yüksek değeri (" + k.maxMHz + " MHz) aşıyor; gerçek devrede çalışmaz.") + "</div>";
  h += '<table class="oscTab">' +
    row(T("Clock period", "Saat periyodu"), fmtTime(clockPeriodUs()), "T = 1 / f = 1 / " + clock.mhz + " MHz") +
    row("1 cycle", fmtTime(cycleUs()), k.clocksPerCycle + T(" clock period" + (k.clocksPerCycle > 1 ? "s (6 states × 2 phases)" : " (single-cycle core)"), " saat periyodu" + (k.clocksPerCycle > 1 ? " (6 durum × 2 faz)" : " (tek çevrimli çekirdek)"))) +
    row(T("Peak speed", "En yüksek hız"), (clock.mhz / k.clocksPerCycle).toLocaleString(LOCALE, { maximumFractionDigits: 3 }) + " MIPS", T("if 1-cycle instructions run back to back", "1 cycle'lık komutlar art arda çalışırsa")) +
    row(e ? T("Last instruction", "Son komut") : T("Instruction", "Komut"), e ? e.fmt + " · " + n + " cycle = " + cycleTime(n) : "—", e ? n * k.clocksPerCycle + T(" clock periods", " saat periyodu") : "") +
    row(T("Total", "Toplam"), c.cycles + " cycle · " + fmtTime(c.timeUs), T("simulated time since reset", "reset'ten beri geçen simülasyon zamanı")) + "</table>";
  // Manuel modda son komutun zamanlama diyagramı; otomatik modda yerine canlı grafik çizilir (scope.js)
  if (app.mode !== "auto") h += oscDiagram(n, k);
  h += '<div class="portNote">' + k.note + "</div>";
  $("osc").innerHTML = h;
}

/**
 * Son komutun zamanlama diyagramı (SVG): giriş işareti XTAL1 (saat), cycle sınırları ve çıkış işareti ALE.
 *  - Klasik 8051: 1 cycle = 12 periyot = S1–S6 durumları; ALE her cycle'da iki kez 1 olur (f/6).
 *  - ADuC841: 1 cycle = 1 periyot; ALE komutun ilk cycle'ının ilk yarısında 1, sonra 0
 *    (veri sayfası "Other Single-Cycle Core Features → ALE").
 * @param {number} n - Komutun cycle sayısı.
 * @param {Object} k - Çekirdek.
 * @returns {string} SVG.
 */
function oscDiagram(n, k) {
  const clocks = Math.min(n * k.clocksPerCycle, 48), W = 520, X0 = 74, dx = (W - X0 - 8) / clocks, H = 26;
  const yX = 16, yC = 52, yA = 86, hi = y => y, lo = y => y + H - 8;
  let xtal = "M" + X0 + " " + lo(yX);
  for (let i = 0; i < clocks; i++) { const x = X0 + i * dx; xtal += " L" + x + " " + hi(yX) + " L" + (x + dx / 2) + " " + hi(yX) + " L" + (x + dx / 2) + " " + lo(yX) + " L" + (x + dx) + " " + lo(yX); }
  // ALE: 8051'de her cycle'ın 2. ve 8. periyodunda (S1P2–S2P1, S4P2–S5P1) 1; ADuC841'de ilk cycle'ın ilk yarısında 1
  const aleHigh = i => k.clocksPerCycle === 12 ? [1, 2, 7, 8].includes(i % 12) : false;
  let ale = "M" + X0 + " " + (k.clocksPerCycle === 12 ? lo(yA) : hi(yA)), y = k.clocksPerCycle === 12 ? lo(yA) : hi(yA);
  if (k.clocksPerCycle === 12) {
    for (let i = 0; i < clocks; i++) { const ny = aleHigh(i) ? hi(yA) : lo(yA), x = X0 + i * dx; if (ny !== y) { ale += " L" + x + " " + y + " L" + x + " " + ny; y = ny; } }
  } else { const x = X0 + dx / 2; ale += " L" + x + " " + y + " L" + x + " " + lo(yA); y = lo(yA); }
  ale += " L" + (X0 + clocks * dx) + " " + y;
  let cyc = "";
  const per = k.clocksPerCycle, shown = Math.ceil(clocks / per);
  for (let j = 0; j < shown; j++) {
    const x = X0 + j * per * dx, w = Math.min(per, clocks - j * per) * dx;
    cyc += '<rect x="' + x + '" y="' + yC + '" width="' + w + '" height="' + (H - 8) + '" class="cyc' + (j % 2) + '"/><text x="' + (x + w / 2) + '" y="' + (yC + 13) + '" class="ct">C' + (j + 1) + "</text>";
    if (per === 12) for (let s = 0; s < 6 && j * 12 + s * 2 < clocks; s++) cyc += '<text x="' + (X0 + (j * 12 + s * 2 + 1) * dx) + '" y="' + (yC - 3) + '" class="st">S' + (s + 1) + "</text>";
  }
  const more = n * k.clocksPerCycle > clocks ? '<text x="' + (W - 6) + '" y="' + (yC + 13) + '" class="ct" text-anchor="end">…</text>' : "";
  return '<svg class="oscSvg" viewBox="0 0 ' + W + ' 112" role="img" aria-label="' + T("Timing diagram", "Zamanlama diyagramı") + '">' +
    '<text x="4" y="' + (yX + 13) + '" class="lb">XTAL1 ' + T("(in)", "(giriş)") + '</text><path d="' + xtal + '" class="sig in"/>' +
    '<text x="4" y="' + (yC + 13) + '" class="lb">Cycle</text>' + cyc + more +
    '<text x="4" y="' + (yA + 13) + '" class="lb">ALE ' + T("(out)", "(çıkış)") + '</text><path d="' + ale + '" class="sig out"/></svg>';
}

/**
 * Osilatör paneli olayları: çekirdek ya da frekans değişince süreler yeniden hesaplanır (işlemci durumu değişmez).
 * @param {Event} ev
 * @returns {void}
 */
function onOscInput(ev) {
  const t = ev.target;
  if (t.id === "selCore") clock.core = t.value;
  else if (t.id === "inMhz") { const v = parseFloat(t.value); if (!(v > 0)) return; clock.mhz = v; }
  else if (t.dataset && t.dataset.mhz) clock.mhz = +t.dataset.mhz;
  else return;
  saveClock();
  render();
}

// === Timer'lar ===

/** Timer sekmesini çizer. @returns {void} */
function renderTimers() {
  const c = app.cpu, tm = c.sfr[0x89], tc = c.sfr[0x88];
  const bitsRow = (name, addr, v, names) => '<tr><th>' + name + ' <small>' + hex2(addr) + 'h</small></th>' + names.map((nm, i) => '<td class="' + (v >> (7 - i) & 1 ? "hi" : "lo") + '" title="' + nm + '"><small>' + nm + "</small><br>" + (v >> (7 - i) & 1) + "</td>").join("") + "<td>" + hex2(v) + "h</td></tr>";
  let h = '<table class="bitTab">' + bitsRow("TMOD", 0x89, tm, ["GATE", "C/T", "M1", "M0", "GATE", "C/T", "M1", "M0"]) +
    bitsRow("TCON", 0x88, tc, ["TF1", "TR1", "TF0", "TR0", "IE1", "IT1", "IE0", "IT0"]) + "</table>";
  h += '<div class="small muted">' + T("TMOD: upper 4 bits Timer 1, lower 4 bits Timer 0.", "TMOD: üst 4 bit Timer 1, alt 4 bit Timer 0.") + '</div>';
  [0, 1].forEach(k => {
    const t = TIMERS[k], cfg = timerConfig(c, k), runs = timerRuns(c, k), left = countsToOverflow(c, k);
    const val = cfg.mode === 1 ? (c.sfr[t.th] << 8 | c.sfr[t.tl]) : cfg.mode === 0 ? (c.sfr[t.th] << 5 | (c.sfr[t.tl] & 0x1F)) : c.sfr[t.tl];
    const src = cfg.ct ? T("counter: 1→0 transitions on T" + k + " (P3." + t.countPin + ")", "sayaç: T" + k + " (P3." + t.countPin + ") pinindeki 1→0 geçişleri") : T("timer: +1 every cycle", "zamanlayıcı: her cycle +1");
    h += '<div class="tCard' + (runs ? " run" : "") + '"><b>Timer ' + k + "</b> · " + T("mode ", "mod ") + cfg.mode + " (" + TIMER_MODE_TEXT[cfg.mode] + ") · " +
      (runs ? '<span class="ok">' + T("running", "çalışıyor") + '</span>' : '<span class="muted">' + T("stopped", "durdu") + '</span>') + (cfg.gate ? " · GATE: " + T("counts while INT" + k + " (P3." + t.intPin + ") is 1", "INT" + k + " (P3." + t.intPin + ") 1 iken sayar") : "") +
      "<br>TH" + k + " = " + hex2(c.sfr[t.th]) + "h · TL" + k + " = " + hex2(c.sfr[t.tl]) + T("h · count = ", "h · sayım = ") + val + " · TF" + k + " = " + (tc >> t.tf & 1) +
      '<br><span class="muted">' + src + (k === 1 && cfg.mode === 3 ? T(" · Timer 1 stops in mode 3", " · mod 3'te Timer 1 durur") : "") +
      (!cfg.ct && cfg.mode !== 3 ? T(" · to overflow: ", " · taşmaya ") + left + " cycle = " + cycleTime(left) : cfg.mode !== 3 ? T(" · to overflow: " + left + " pulses", " · taşmaya " + left + " darbe") : "") + "</span></div>";
  });
  $("tabTimers").innerHTML = h;
}

// === Kesmeler ===

/** Kesmeler sekmesini çizer. @returns {void} */
function renderIrqs() {
  const c = app.cpu, ea = c.sfr[0xA8] >> 7 & 1, pend = pendingIrq(c);
  let h = '<div class="small">EA (IE.7) = <b class="' + (ea ? "ok" : "bad") + '">' + ea + "</b> · " +
    (c.isr.length ? T("Interrupt in service: ", "Çalışan kesme alt programı: ") + c.isr.map(l => l ? T("high", "yüksek") : T("low", "düşük")).join(" → ") : T("No interrupt in service", "Çalışan kesme yok")) +
    (pend ? ' · <b class="bad">' + T("Pending: ", "Bekleyen: ") + pend.id + "</b>" + T(" (the next Fetch is replaced by the interrupt response)", " (sıradaki Getir yerine kesme yanıtı yapılır)") : "") + "</div>";
  h += '<table class="irqTab"><tr><th>' + [T("Source", "Kaynak"), T("Vector", "Vektör"), T("Flag", "Bayrak"), T("Enable", "İzin"), T("Priority", "Öncelik"), T("Trigger", "Tetikle")].join("</th><th>") + "</th></tr>";
  IRQ_SOURCES.forEach(s => {
    const st = irqState(c, s), ext = s.itBit !== null, edge = ext && (c.sfr[0x88] >> s.itBit & 1);
    const pin = ext ? (s.id === "IE0" ? 2 : 3) : null, pinV = ext ? pinLevel(c, 0xB0) >> pin & 1 : null;
    const btn = !ext ? '<button class="trig" data-irq="' + s.id + '">' + s.id + " ← 1</button>"
      : edge ? '<button class="trig" data-irq="' + s.id + '">1→0→1 ' + T("pulse", "darbe") + '</button>'
      : '<button class="trig" data-irq="' + s.id + '">Pin ← ' + (pinV ? 0 : 1) + "</button>";
    h += "<tr" + (pend === s ? ' class="pend"' : "") + "><td>" + s.id + ' <small class="muted">' + s.name + (ext ? " · " + (edge ? T("edge", "kenar") : T("level", "seviye")) + " · pin " + pinV : "") +
      "</small></td><td>" + hex4(s.vec) + 'h</td><td class="' + (st.flag ? "hi" : "lo") + '">' + st.flag + '</td><td class="' + (st.enabled ? "hi" : "lo") + '">' + st.enabled +
      "</td><td>" + (st.high ? T("high", "yüksek") : T("low", "düşük")) + "</td><td>" + btn + "</td></tr>";
  });
  h += "</table>";
  h += '<div class="portNote">' + T("An interrupt is accepted when its flag is 1, EA and its own enable bit are 1 and its priority is higher than the one in service; " +
    "at the same level the order is IE0 > TF0 > IE1 > TF1. The interrupt response takes " + core().irqCycles + " cycles (" + core().name + "). " +
    "An INT0/INT1 pulse is the same as setting the P3.2/P3.3 switch on the Ports tab to 0 and back to 1.",
    "Bir kesme, bayrağı 1, EA ve kendi izin biti 1 ve önceliği çalışan kesmeden yüksekse kabul edilir; " +
    "aynı seviyede sıra IE0 > TF0 > IE1 > TF1'dir. Kesme yanıtı " + core().irqCycles + " cycle sürer (" + core().name + "). " +
    "INT0/INT1 darbesi, Portlar sekmesindeki P3.2/P3.3 anahtarını 0 yapıp geri 1 yapmakla aynıdır.") + "</div>";
  $("tabIrqs").innerHTML = h;
}

/**
 * Kesme tetikleme düğmesi.
 * @param {MouseEvent} ev
 * @returns {void}
 */
function onIrqClick(ev) {
  const b = ev.target.closest("[data-irq]");
  if (!b) return;
  const c = app.cpu, s = IRQ_SOURCES.find(x => x.id === b.dataset.irq);
  if (s.itBit === null) {
    c.sfr[0x88] |= 1 << s.flagBit; c.changed["sfr" + 0x88] = true;
    c.log.push(T("Manual trigger: ", "Elle tetikleme: ") + s.id + " ← 1 (" + s.name + ")");
  } else {
    const pin = s.id === "IE0" ? 2 : 3, edge = c.sfr[0x88] >> s.itBit & 1;
    c.log.push(T("Manual trigger: ", "Elle tetikleme: ") + s.name + (edge ? T(": 1→0→1 pulse on the pin", " pinine 1→0→1 darbesi") : T(": pin changed", " pini değiştirildi")));
    if (edge) { c.ext[0xB0] |= 1 << pin; samplePins(c); c.ext[0xB0] &= ~(1 << pin); samplePins(c); c.ext[0xB0] |= 1 << pin; samplePins(c); }
    else { c.ext[0xB0] ^= 1 << pin; samplePins(c); }
  }
  render();
}

/**
 * Orta alttaki sekmeli kart: Portlar / Timer'lar / Kesmeler.
 * @param {string} [tab] - Açılacak sekme; verilmezse saklı olan.
 * @returns {void}
 */
function showTab(tab) {
  if (tab) { app.tab = tab; try { localStorage.setItem("eem305basic.tab", tab); } catch (e) {} }
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === app.tab));
  ["ports", "tabTimers", "tabIrqs"].forEach(id => { $(id).hidden = id !== { ports: "ports", timers: "tabTimers", irqs: "tabIrqs" }[app.tab]; });
}
