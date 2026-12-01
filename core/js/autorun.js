/**
 * @file        core/js/autorun.js
 * @summary     Otomatik çalıştırma: programı seçilen zaman ölçeğinde, yavaşlatılmış gerçek zamanda çalıştırır.
 * @description Manuel modda her aşama bir düğmeyle yapılır. Otomatik modda "Çalıştır" ile program kendiliğinden
 *              ilerler; hızı ZAMAN ÖLÇEĞİ belirler:
 *
 *                  gerçek süre = simülasyon süresi × ölçek
 *
 *              Örnek: ×1 000 000 ölçekte 2 µs süren bir komut ekranda 2 s sürer. Böylece timer'ların sayması,
 *              port değişimleri ve kesmeler gözle takip edilebilir; kristal frekansı ya da çekirdek değişince
 *              program da gerçekte olduğu gibi hızlanır/yavaşlar.
 *
 *              - Bir komut ekranda 0,45 s ya da daha uzun sürüyorsa aşamalar ayrı ayrı gösterilir
 *                (Getir → Çöz → Yürüt, her biri komut süresinin üçte biri).
 *              - Daha kısa komutlar, ekranı ~25 kez/s yenileyecek şekilde gruplar hâlinde çalıştırılır.
 *              - Program biterse, hata olursa ya da kesme noktasına (breakpoint) gelinirse çalışma durur.
 *                Kesme noktası derleme listesinde adres hücresine tıklanarak konur/kaldırılır.
 *              Durdurulduktan sonra "Geri" ile adımlar geri alınabilir. "Çalıştır" gerekirse önce derler, flash'a yükler
 *              ve reset yapar.
 *
 *              GEÇEN SÜRE: "Çalıştır"dan beri geçen gerçek süre (duraklatılan aralıklar sayılmaz) ve aynı aralıkta
 *              ilerleyen simülasyon zamanı üst satırda gösterilir; çalışırken 100 ms'de bir yenilenir. Reset ile sıfırlanır.
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.4.0 (2026-12-01)
 */

/**
 * Seçilebilir hızlar. Pozitif değer: zaman ölçeği (gerçek süre / simülasyon süresi). Negatif değer: sabit hız —
 * her komut |değer| ms ekranda kalır (komutun gerçek süresinden bağımsız; takip etmesi en kolay seçenek).
 * @type {number[]}
 */
const TIME_SCALES = [1, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, -500, -1000, -2000, -5000];

/**
 * Sıradaki işin ekrandaki süresi (ms).
 * @returns {number}
 */
const nextWorkMs = () => auto.scale < 0 ? -auto.scale : nextWorkUs() * auto.scale / 1000;

/**
 * Otomatik çalıştırmanın durumu.
 * @type {{active: boolean, scale: number, timer: ?number, last: number, debtMs: number, startCycles: number}}
 *  - debtMs: önceki karede harcanmamış ya da fazla harcanmış gerçek süre (ms)
 *  - runMs / runSimUs: önceki çalıştırma aralıklarında geçen gerçek süre (ms) ve simülasyon zamanı (µs)
 *  - segStart / segSimUs: içinde bulunulan çalıştırma aralığının başladığı an (performance.now) ve simülasyon zamanı
 */
const auto = { active: false, scale: 1e6, timer: null, last: 0, debtMs: 0, startCycles: 0,
  runMs: 0, runSimUs: 0, segStart: 0, segSimUs: 0, clockTimer: null };
try { auto.scale = +localStorage.getItem("eem305basic.scale") || 1e6; } catch (e) {}

/**
 * Sıradaki işin simülasyon süresi (µs): bekleyen kesme yanıtı ya da sıradaki komut.
 * @returns {number}
 */
function nextWorkUs() {
  const c = app.cpu;
  if (app.phase === "fetch" && pendingIrq(c)) return core().irqCycles * cycleUs();
  const e = app.phase === "fetch" ? OPCODE_TABLE[c.flash[c.pc]] : OPCODE_TABLE[c.ir[0]];
  return (e ? instrCycles(e) : 1) * cycleUs();
}

/** Simülasyon devam edebilir mi? @returns {boolean} */
const canRun = () => app.stage === 3 && !app.halted;

/**
 * Otomatik çalıştırmayı başlatır. Program henüz derlenmemiş, flash'a yüklenmemiş ya da reset yapılmamışsa
 * bu aşamalar önce kendiliğinden yapılır; program bitmişse baştan (reset) başlatılır.
 * @returns {void}
 */
function autoStart() {
  if (app.stage < 1 || !app.asm) { onCompile(); if (!app.asm.ok) return; }
  if (app.stage < 2) onLoad();
  if (app.stage < 3 || app.halted) onReset();
  if (!canRun()) return;
  auto.active = true; auto.last = performance.now(); auto.debtMs = 0; auto.startCycles = app.cpu.cycles; auto.firstStep = true;
  auto.segStart = auto.last; auto.segSimUs = app.cpu.timeUs;
  clearInterval(auto.clockTimer); auto.clockTimer = setInterval(renderClock, 100);
  renderRun(); autoTick();
}

/**
 * Otomatik çalıştırmayı durdurur.
 * @param {string} [why] - Durma sebebi (açıklama listesine eklenir).
 * @returns {void}
 */
function autoStop(why) {
  if (auto.active) { auto.runMs += performance.now() - auto.segStart; auto.runSimUs += app.cpu.timeUs - auto.segSimUs; }
  auto.active = false;
  clearTimeout(auto.timer); clearInterval(auto.clockTimer);
  if (why) app.cpu.log.push(why);
  render();
}

/** Kesme noktasında mıyız? (Çalışmaya başlanan ilk komutta durulmaz.) @returns {boolean} */
function atBreakpoint() {
  return app.phase === "fetch" && app.bp.has(app.cpu.pc) && !auto.firstStep;
}

/**
 * Bir sonraki aşamayı sessizce (ekranı çizmeden) çalıştırır.
 * @returns {void}
 */
function stageQuiet() {
  if (app.phase === "fetch") onFetch(true);
  else if (app.phase === "decode") onDecode(true);
  else onExec(true);
}

/** Otomatik çalıştırmanın bir karesi. @returns {void} */
function autoTick() {
  if (!auto.active) return;
  const now = performance.now();
  auto.debtMs += now - auto.last; auto.last = now;
  const stepMs = nextWorkMs();
  if (stepMs >= 450) {
    // Yavaş: aşamaları tek tek göster (her biri komut süresinin üçte biri)
    if (atBreakpoint()) return autoStop(T("Breakpoint: ", "Kesme noktası: ") + hex4(app.cpu.pc) + T("h. Automatic run stopped.", "h. Otomatik çalıştırma durdu."));
    const irq = app.phase === "fetch" && pendingIrq(app.cpu);
    stageQuiet(); auto.firstStep = false;
    render();
    if (!canRun()) return autoStop();
    auto.debtMs = 0;
    auto.timer = setTimeout(autoTick, irq ? stepMs : stepMs / 3);
    return;
  }
  // Hızlı: bu karede sığan kadar komutu art arda çalıştır
  let guard = 0;
  while (auto.debtMs > 0 && guard++ < 20000 && canRun()) {
    if (atBreakpoint()) return autoStop(T("Breakpoint: ", "Kesme noktası: ") + hex4(app.cpu.pc) + T("h. Automatic run stopped.", "h. Otomatik çalıştırma durdu."));
    auto.debtMs -= nextWorkMs();
    do { stageQuiet(); } while (app.phase !== "fetch" && canRun());
    auto.firstStep = false;
  }
  if (guard >= 20000) auto.debtMs = 0;   // tarayıcı yetişemiyor: biriken süreyi bırak
  render();
  if (!canRun()) return autoStop();
  auto.timer = setTimeout(autoTick, 40);
}

/** "Çalıştır"dan beri geçen süreleri sıfırlar (reset, derleme, yükleme). @returns {void} */
function resetRunClock() {
  auto.runMs = 0; auto.runSimUs = 0; auto.segStart = performance.now(); auto.segSimUs = 0;
}

/**
 * "Çalıştır"dan beri geçen gerçek süreyi dakika:saniye,onda biri biçiminde yazar (ör. 1:05,3).
 * @param {number} ms
 * @returns {string}
 */
function fmtClock(ms) {
  const t = Math.floor(ms / 100), m = Math.floor(t / 600), sec = (t % 600) / 10;
  return m + ":" + (sec < 10 ? "0" : "") + sec.toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** Üst satırdaki süreleri yazar: simülasyon zamanı ve "Çalıştır"dan beri geçen gerçek süre. @returns {void} */
function renderClock() {
  const c = app.cpu, auto_ = app.mode === "auto";
  const realMs = auto.runMs + (auto.active ? performance.now() - auto.segStart : 0);
  const simUs = auto.runSimUs + (auto.active ? c.timeUs - auto.segSimUs : 0);
  let h = '<span title="' + T("Simulated time since reset", "Reset'ten beri geçen simülasyon zamanı") + '">' + T("Simulated time ", "Simülasyon zamanı ") + "<b>" + fmtTime(c.timeUs) + "</b> · " + c.cycles + " cycle</span>";
  if (auto_) {
    h += '<span class="realT' + (auto.active ? " on" : "") + '" title="' + T("Real time since Run was pressed (pauses excluded); cleared by Reset", "Çalıştır'a basıldığından beri geçen gerçek süre (duraklatılan aralıklar sayılmaz); Reset ile sıfırlanır") + '">' +
      (auto.active ? "●" : "⏸") + T(" Since Run: real ", " Çalıştır'dan beri: gerçek ") + "<b>" + fmtClock(realMs) + "</b> · " + T("simulated ", "simülasyon ") + "<b>" + fmtTime(simUs) + "</b></span>";
    if (canRun()) h += "<span>" + T("next instruction on screen ", "sıradaki komut ekranda ") + fmtTime(nextWorkMs() * 1000) + "</span>";
  }
  $("simTime").innerHTML = h;
}

/** Çalıştırma çubuğunu (mod, düğmeler, ölçek, süreler) günceller. @returns {void} */
function renderRun() {
  const auto_ = app.mode === "auto";
  $("modeMan").classList.toggle("on", !auto_); $("modeAuto").classList.toggle("on", auto_);
  $("bRun").hidden = !auto_; $("selScale").hidden = !auto_;
  $("bRun").textContent = auto.active ? T("⏸ Pause", "⏸ Duraklat") : T("▶ Run", "▶ Çalıştır");
  $("bRun").disabled = false;
  document.body.classList.toggle("running", auto.active);
  document.body.classList.toggle("autoMode", auto_);
  renderClock();
}

/**
 * Manuel / otomatik mod seçimi.
 * @param {string} m - "manual" | "auto"
 * @returns {void}
 */
function setMode(m) {
  if (m === "manual" && auto.active) autoStop(T("Switched to manual mode.", "Manuel moda geçildi."));
  app.mode = m;
  try { localStorage.setItem("eem305basic.mode", m); } catch (e) {}
  render();
}
