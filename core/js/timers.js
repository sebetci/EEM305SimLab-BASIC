/**
 * @file        core/js/timers.js
 * @summary     Timer/Counter 0 ve 1 ile pinlerin örneklenmesi (dış kesme ve sayaç girişleri).
 * @description Timer'lar her makine çevriminde (cycle) bir artar. Komut yürütülünce emulator.js
 *              {@link tickTimers} ile komutun cycle sayısını timer'lara ekler. Sayaç (counter) modunda ise timer,
 *              T0 (P3.4) / T1 (P3.5) pinindeki 1→0 geçişlerini sayar; bu geçişler {@link samplePins} ile yakalanır.
 *
 *              TMOD (89h): | GATE1 | C/T1 | M1.1 | M0.1 | GATE0 | C/T0 | M1.0 | M0.0 |
 *              TCON (88h): | TF1 | TR1 | TF0 | TR0 | IE1 | IT1 | IE0 | IT0 |
 *
 *              | Mod | Sayaç                                   | Taşma                          |
 *              |-----|-----------------------------------------|--------------------------------|
 *              | 0   | 13 bit: TH (8) + TL'nin alt 5 biti      | 1FFFh → 0000h, TF ← 1          |
 *              | 1   | 16 bit: TH:TL                           | FFFFh → 0000h, TF ← 1          |
 *              | 2   | 8 bit TL, TH'den otomatik yeniden yükleme | FFh → TL ← TH, TF ← 1        |
 *              | 3   | Timer 0: TL0 (TR0/TF0) ve TH0 (TR1/TF1) iki ayrı 8 bit timer; Timer 1 durur |
 *
 *              GATE = 1 ise timer yalnızca TRx = 1 VE INTx pini 1 iken sayar (darbe genişliği ölçümü).
 *              Dış kesmeler: ITx = 1 ise INTx pinindeki 1→0 geçişi IEx bayrağını kurar (kenar tetikleme);
 *              ITx = 0 ise IEx, pin 0 olduğu sürece 1'dir (seviye tetikleme).
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.4.0 (2026-12-01)
 */

/**
 * Timer tanımları.
 * @type {Array<{n: number, tl: number, th: number, tr: number, tf: number, shift: number, countPin: number, intPin: number}>}
 *  - tr / tf: TCON'daki TRx ve TFx bit numaraları
 *  - shift: TMOD'da bu timer'ın 4 bitinin başladığı bit
 *  - countPin / intPin: P3'te sayaç girişi (T0/T1) ve GATE için INTx pininin bit numarası
 */
const TIMERS = [
  { n: 0, tl: 0x8A, th: 0x8C, tr: 4, tf: 5, shift: 0, countPin: 4, intPin: 2 },
  { n: 1, tl: 0x8B, th: 0x8D, tr: 6, tf: 7, shift: 4, countPin: 5, intPin: 3 }
];

/** Timer modlarının kısa açıklaması. @type {string[]} */
const TIMER_MODE_TEXT = ["13 bit", "16 bit", T("8 bit auto-reload", "8 bit otomatik yükleme"), T("split (Timer 0)", "ikiye bölünmüş (Timer 0)")];

/**
 * Bir timer'ın TMOD ayarı.
 * @param {Cpu} c
 * @param {number} k - Timer numarası (0, 1).
 * @returns {{gate: number, ct: number, mode: number}}
 */
function timerConfig(c, k) {
  const v = (c.sfr[0x89] >> TIMERS[k].shift) & 0xF;
  return { gate: v >> 3 & 1, ct: v >> 2 & 1, mode: v & 3 };
}

/**
 * Timer sayıyor mu? TRx = 1 olmalı; GATE = 1 ise INTx pini de 1 olmalı. Mod 3'te Timer 1 durur.
 * @param {Cpu} c
 * @param {number} k
 * @returns {boolean}
 */
function timerRuns(c, k) {
  const t = TIMERS[k], cfg = timerConfig(c, k);
  if (k === 1 && cfg.mode === 3) return false;
  if (!(c.sfr[0x88] >> t.tr & 1)) return false;
  return !cfg.gate || (pinLevel(c, 0xB0) >> t.intPin & 1) === 1;
}

/**
 * TCON'daki bir taşma bayrağını kurar ve kaydeder.
 * @param {Cpu} c
 * @param {number} bit - TCON bit numarası (5 = TF0, 7 = TF1).
 * @param {string} why - Açıklama.
 * @returns {void}
 */
function setTconFlag(c, bit, why) {
  c.sfr[0x88] |= 1 << bit;
  c.changed["sfr" + 0x88] = true;
  c.log.push(why);
}

/**
 * Bir timer'a n sayım ekler (moduna göre) ve taşmaları işler.
 * @param {Cpu} c
 * @param {number} k - Timer numarası.
 * @param {number} n - Sayım (cycle ya da sayaç darbesi).
 * @param {string} src - Sayımın kaynağı (log için, ör. "+2 cycle").
 * @returns {void}
 */
function countTimer(c, k, n, src) {
  const t = TIMERS[k], { mode } = timerConfig(c, k);
  let tl = c.sfr[t.tl], th = c.sfr[t.th];
  const before = hex2(th) + hex2(tl);
  for (let i = 0; i < n; i++) {
    if (mode === 0) {
      let v = ((th << 5) | (tl & 0x1F)) + 1;
      if (v > 0x1FFF) { v = 0; setTconFlag(c, t.tf, "Timer " + k + T(" overflowed", " taştı") + " (13 bit 1FFFh → 0000h): TF" + k + " ← 1"); }
      th = v >> 5; tl = (tl & 0xE0) | (v & 0x1F);
    } else if (mode === 1) {
      let v = ((th << 8) | tl) + 1;
      if (v > 0xFFFF) { v = 0; setTconFlag(c, t.tf, "Timer " + k + T(" overflowed", " taştı") + " (FFFFh → 0000h): TF" + k + " ← 1"); }
      th = v >> 8; tl = v & 0xFF;
    } else if (mode === 2) {
      tl++;
      if (tl > 0xFF) { tl = th; setTconFlag(c, t.tf, "Timer " + k + T(" overflowed", " taştı") + ": TL" + k + " ← TH" + k + " = " + hex2(th) + T("h (auto-reload), TF", "h (otomatik yükleme), TF") + k + " ← 1"); }
    } else {   // mod 3, yalnızca Timer 0'ın TL0 bölümü (TH0 ayrı sayılır)
      tl++;
      if (tl > 0xFF) { tl = 0; setTconFlag(c, 5, T("TL0 overflowed (mode 3): TF0 ← 1", "TL0 taştı (mod 3): TF0 ← 1")); }
    }
  }
  c.sfr[t.tl] = tl & 0xFF; c.sfr[t.th] = th & 0xFF;
  c.changed["sfr" + t.tl] = c.changed["sfr" + t.tl] || before.slice(2) !== hex2(tl);
  c.changed["sfr" + t.th] = c.changed["sfr" + t.th] || before.slice(0, 2) !== hex2(th);
  c.log.push("Timer " + k + T(" (mode ", " (mod ") + mode + ", " + TIMER_MODE_TEXT[mode] + "): TH" + k + ":TL" + k + " " + before + "h → " + hex2(th) + hex2(tl) + "h (" + src + ")");
}

/**
 * Yürütülen komutun süresi kadar zamanlayıcı (timer) modundaki timer'ları ilerletir.
 * @param {Cpu} c
 * @param {number} cycles - Geçen makine çevrimi.
 * @returns {void}
 */
function tickTimers(c, cycles) {
  [0, 1].forEach(k => {
    const cfg = timerConfig(c, k);
    if (!cfg.ct && timerRuns(c, k)) countTimer(c, k, cycles, "+" + cycles + " cycle");
  });
  // Mod 3: TH0, TR1 ile kontrol edilen ayrı bir 8 bit timer'dır ve TF1'i kurar
  if (timerConfig(c, 0).mode === 3 && (c.sfr[0x88] >> 6 & 1)) {
    let th = c.sfr[0x8C] + cycles;
    if (th > 0xFF) { th &= 0xFF; setTconFlag(c, 7, T("TH0 overflowed (mode 3, runs with TR1): TF1 ← 1", "TH0 taştı (mod 3, TR1 ile çalışır): TF1 ← 1")); }
    c.log.push(T("TH0 (mode 3): ", "TH0 (mod 3): ") + hex2(c.sfr[0x8C]) + "h → " + hex2(th) + "h (+" + cycles + " cycle)");
    c.sfr[0x8C] = th; c.changed["sfr" + 0x8C] = true;
  }
}

/**
 * P3 pinlerini örnekler: INT0/INT1 kenar ya da seviyesine göre IE0/IE1 bayraklarını, sayaç modundaki
 * timer'lar için T0/T1 pinlerindeki 1→0 geçişlerini işler. Her komuttan sonra ve kullanıcı bir pine
 * giriş verdiğinde çağrılır.
 * @param {Cpu} c
 * @returns {void}
 */
function samplePins(c) {
  const now = pinLevel(c, 0xB0), prev = c.p3Prev ?? now;
  const fell = b => (prev >> b & 1) === 1 && (now >> b & 1) === 0;
  // Dış kesmeler: INT0 = P3.2 (IT0 = TCON.0, IE0 = TCON.1), INT1 = P3.3 (IT1 = TCON.2, IE1 = TCON.3)
  [[2, 0, 1, "INT0", "IE0"], [3, 2, 3, "INT1", "IE1"]].forEach(([pin, itBit, ieBit, nm, flag]) => {
    const edge = c.sfr[0x88] >> itBit & 1, low = !(now >> pin & 1), cur = c.sfr[0x88] >> ieBit & 1;
    if (edge && fell(pin)) setTconFlag(c, ieBit, nm + " (P3." + pin + T(") 1→0 edge on the pin: ", ") pininde 1→0 kenarı: ") + flag + " ← 1");
    else if (!edge && low !== !!cur) {
      c.sfr[0x88] = low ? c.sfr[0x88] | (1 << ieBit) : c.sfr[0x88] & ~(1 << ieBit);
      c.changed["sfr" + 0x88] = true;
      c.log.push(nm + " (P3." + pin + T(") level-triggered: pin ", ") seviye tetiklemeli: pin ") + (low ? 0 : 1) + " → " + flag + " ← " + (low ? 1 : 0));
    }
  });
  // Sayaç modu: T0 = P3.4, T1 = P3.5 pinlerindeki her 1→0 geçişi bir sayım
  [0, 1].forEach(k => {
    const cfg = timerConfig(c, k);
    if (cfg.ct && timerRuns(c, k) && fell(TIMERS[k].countPin)) countTimer(c, k, 1, "T" + k + " (P3." + TIMERS[k].countPin + T(") 1→0 on the pin: +1 count", ") pininde 1→0: +1 sayım"));
  });
  c.p3Prev = now;
}

/**
 * Bir timer'ın taşmasına kaç sayım kaldığı (yalnızca bilgi; ekranda gösterilir).
 * @param {Cpu} c
 * @param {number} k
 * @returns {number}
 */
function countsToOverflow(c, k) {
  const t = TIMERS[k], { mode } = timerConfig(c, k), tl = c.sfr[t.tl], th = c.sfr[t.th];
  if (mode === 0) return 0x2000 - ((th << 5) | (tl & 0x1F));
  if (mode === 1) return 0x10000 - ((th << 8) | tl);
  return 0x100 - tl;
}
