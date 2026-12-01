/**
 * @file        core/js/clock.js
 * @summary     Saat (osilatör) ve çekirdek modeli: bir komutun gerçekte ne kadar sürdüğü.
 * @description Kodun çalışma süresini üç şey belirler:
 *                1. Komutun makine çevrimi (machine cycle, ekranda "cycle") sayısı — opcodes.js'teki tablo.
 *                2. Bir makine çevriminin kaç saat periyodu sürdüğü — çekirdeğe bağlıdır:
 *                     - Klasik 8051: 1 cycle = 12 saat periyodu (Intel MCS-51).
 *                     - ADuC841: tek çevrimli (single-cycle) 8052 çekirdeği, 1 cycle = 1 saat periyodu
 *                       (ADuC841/842/843 veri sayfası, Table 5 notu: "One cycle is one clock").
 *                3. Kristal frekansı f: 1 saat periyodu = 1 / f.
 *
 *                  Komut süresi = cycle sayısı × (saat periyodu / cycle) / f
 *
 *              Aynı komutun cycle sayısı da çekirdeğe göre değişir (ör. LJMP: 8051'de 2, ADuC841'de 4 cycle);
 *              bu yüzden opcode tablosunda her komut için iki değer vardır.
 *              Timer'lar her makine çevriminde bir artar; ADuC841'de bu, çekirdek saatiyle aynı hızdır.
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.4.0 (2026-12-01)
 */

/**
 * Desteklenen çekirdekler.
 * @type {Object<string, {name: string, clocksPerCycle: number, maxMHz: number, irqCycles: number, note: string}>}
 *  - clocksPerCycle: bir makine çevrimindeki saat periyodu sayısı
 *  - maxMHz: en yüksek kristal frekansı (ADuC841: 5 V'ta 20 MHz, veri sayfası "MCU Clock Rate")
 *  - irqCycles: kesmeye girişin (donanımın yaptığı LCALL) süresi
 */
const CORES = {
  aduc841: { name: T("ADuC841 (single-cycle 8052)", "ADuC841 (tek çevrimli 8052)"), clocksPerCycle: 1, maxMHz: 20, irqCycles: 3,
    note: T("1 cycle = 1 clock period. The core runs directly from the crystal; at most 20 MHz at 5 V. P1 is input only (analog/digital).",
             "1 cycle = 1 saat periyodu. Çekirdek doğrudan kristalden çalışır; 5 V'ta en fazla 20 MHz. P1 yalnızca giriştir (analog/dijital).") },
  i8051: { name: T("Classic 8051 (Intel MCS-51)", "Klasik 8051 (Intel MCS-51)"), clocksPerCycle: 12, maxMHz: 24, irqCycles: 2,
    note: T("1 cycle = 12 clock periods = 6 states (S1–S6), each with 2 phases (P1, P2). ALE pulses twice per cycle.",
             "1 cycle = 12 saat periyodu = 6 durum (S1–S6), her durum 2 faz (P1, P2). ALE her cycle'da iki kez darbe verir.") }
};

/** Hazır kristal değerleri (MHz). 11,0592 MHz ADuC841 değerlendirme kartındaki ve seri port için yaygın değerdir. @type {number[]} */
const XTAL_PRESETS = [1, 4, 8, 11.0592, 12, 16, 20];

/**
 * Geçerli saat ayarı. Tarayıcıda saklanır ("eem305basic.clock").
 * @type {{core: string, mhz: number}}
 */
const clock = (() => {
  const d = { core: "aduc841", mhz: 11.0592 };
  try { return Object.assign(d, JSON.parse(localStorage.getItem("eem305basic.clock") || "{}")); } catch (e) { return d; }
})();

/** Saat ayarını saklar. @returns {void} */
function saveClock() { try { localStorage.setItem("eem305basic.clock", JSON.stringify(clock)); } catch (e) {} }

/** Geçerli çekirdek. @returns {{name: string, clocksPerCycle: number, maxMHz: number, irqCycles: number, note: string}} */
const core = () => CORES[clock.core] || CORES.aduc841;

/** Saat periyodu (µs). @returns {number} */
const clockPeriodUs = () => 1 / clock.mhz;

/** Bir makine çevriminin süresi (µs). @returns {number} */
const cycleUs = () => core().clocksPerCycle / clock.mhz;

/**
 * Bir komutun geçerli çekirdekteki makine çevrimi sayısı.
 * @param {OpcodeEntry} entry
 * @returns {number}
 */
const instrCycles = entry => entry.cyc[clock.core] ?? entry.cyc.aduc841;

/**
 * Süreyi okunur metne çevirir (ns, µs, ms ya da s).
 * @param {number} us - Mikrosaniye.
 * @returns {string}
 */
function fmtTime(us) {
  const f = (v, d) => v.toLocaleString(LOCALE, { maximumFractionDigits: d });
  if (us < 1) return f(us * 1000, 2) + " ns";
  if (us < 1000) return f(us, 3) + " µs";
  if (us < 1e6) return f(us / 1000, 3) + " ms";
  return f(us / 1e6, 3) + " s";
}

/**
 * Makine çevrimi sayısının süresi (ör. 2 → "180,85 ns" ADuC841 @ 11,0592 MHz).
 * @param {number} n - Makine çevrimi.
 * @returns {string}
 */
const cycleTime = n => fmtTime(n * cycleUs());
