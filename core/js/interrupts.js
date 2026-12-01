/**
 * @file        core/js/interrupts.js
 * @summary     Kesmeler: bekleyen kesmenin seçilmesi ve kesme yanıtı (donanımın yaptığı LCALL).
 * @description Her komuttan sonra, bir sonraki komut getirilmeden önce bekleyen kesme olup olmadığına bakılır.
 *              Bir kesmenin kabul edilmesi için:
 *                1. Bayrağı 1 olmalı (IE0, TF0, IE1, TF1 — TCON'da).
 *                2. IE'de hem EA hem kendi izin biti 1 olmalı.
 *                3. Önceliği (IP), o anda çalışan kesme alt programının önceliğinden YÜKSEK olmalı.
 *                   Aynı öncelik seviyesindeki kesmeler sabit sırayla seçilir: IE0 > TF0 > IE1 > TF1.
 *                4. Önceki komut RETI ya da IE/IP'ye yazma olmamalı (bu durumda önce bir komut daha çalışır).
 *              Kesme yanıtı: PC stack'e yazılır (önce düşük byte), PC ← vektör adresi. TF0/TF1 ve kenar
 *              tetiklemeli IE0/IE1 bayrakları donanım tarafından silinir. RETI, PC'yi stack'ten alır ve
 *              öncelik seviyesini serbest bırakır.
 *              Kesme yanıtı süresi: klasik 8051'de 2 cycle, ADuC841'de 3 cycle (veri sayfası Table 5, not 3).
 *
 *              | Kaynak | Pin / olay          | Bayrak   | İzin (IE) | Öncelik (IP) | Vektör |
 *              |--------|---------------------|----------|-----------|--------------|--------|
 *              | IE0    | INT0 = P3.2         | TCON.1   | EX0 IE.0  | PX0 IP.0     | 0003h  |
 *              | TF0    | Timer 0 taşması     | TCON.5   | ET0 IE.1  | PT0 IP.1     | 000Bh  |
 *              | IE1    | INT1 = P3.3         | TCON.3   | EX1 IE.2  | PX1 IP.2     | 0013h  |
 *              | TF1    | Timer 1 taşması     | TCON.7   | ET1 IE.3  | PT1 IP.3     | 001Bh  |
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.4.0 (2026-12-01)
 */

/**
 * Kesme kaynakları (aynı öncelik seviyesinde yukarıdan aşağıya sorgulanır).
 * @type {Array<{id: string, name: string, flagBit: number, en: number, pri: number, vec: number, itBit: ?number}>}
 *  - flagBit: TCON'daki bayrak biti · en: IE'deki izin biti · pri: IP'deki öncelik biti
 *  - itBit: dış kesmelerde TCON'daki ITx biti (kenar tetiklemede bayrak yanıtta silinir)
 */
const IRQ_SOURCES = [
  { id: "IE0", name: "INT0 (P3.2)", flagBit: 1, en: 0, pri: 0, vec: 0x03, itBit: 0 },
  { id: "TF0", name: T("Timer 0 overflow", "Timer 0 taşması"), flagBit: 5, en: 1, pri: 1, vec: 0x0B, itBit: null },
  { id: "IE1", name: "INT1 (P3.3)", flagBit: 3, en: 2, pri: 2, vec: 0x13, itBit: 2 },
  { id: "TF1", name: T("Timer 1 overflow", "Timer 1 taşması"), flagBit: 7, en: 3, pri: 3, vec: 0x1B, itBit: null }
];

/**
 * Bir kaynağın durumu (ekran için).
 * @param {Cpu} c
 * @param {Object} s - IRQ_SOURCES kaydı.
 * @returns {{flag: number, enabled: number, high: number}}
 */
const irqState = (c, s) => ({ flag: c.sfr[0x88] >> s.flagBit & 1, enabled: c.sfr[0xA8] >> s.en & 1, high: c.sfr[0xB8] >> s.pri & 1 });

/**
 * Şu anda kabul edilecek kesme (yoksa null).
 * @param {Cpu} c
 * @returns {?Object} IRQ_SOURCES kaydı.
 */
function pendingIrq(c) {
  if (c.irqBlock || !(c.sfr[0xA8] >> 7 & 1)) return null;   // EA = 0 ya da önceki komut RETI / IE / IP
  const level = c.isr.length ? c.isr[c.isr.length - 1] : -1;  // çalışan kesmenin öncelik seviyesi
  for (const want of [1, 0]) {
    if (want <= level) continue;
    const s = IRQ_SOURCES.find(x => { const st = irqState(c, x); return st.flag && st.enabled && st.high === want; });
    if (s) return s;
  }
  return null;
}

/**
 * Kesme yanıtı: PC'yi stack'e yazar, vektöre atlar, bayrağı siler. Süresi kadar timer'lar ilerler.
 * @param {Cpu} c
 * @param {Object} s - Kabul edilen kaynak.
 * @returns {void}
 */
function enterIrq(c, s) {
  const level = irqState(c, s).high;
  c.log.push(T("Interrupt accepted: " + s.id + " · " + s.name + " (" + (level ? "high" : "low") + " priority)",
               "Kesme kabul edildi: " + s.id + " · " + s.name + " (öncelik " + (level ? "yüksek" : "düşük") + ")"));
  c.log.push(T("The hardware performs an LCALL: return address PC = " + hex4(c.pc) + "h is written to the stack",
               "Donanım bir LCALL yapar: dönüş adresi PC = " + hex4(c.pc) + "h stack'e yazılır"));
  push(c, c.pc & 0xFF);
  push(c, c.pc >> 8);
  jumpTo(c, s.vec);
  if (s.itBit === null || (c.sfr[0x88] >> s.itBit & 1)) {
    c.sfr[0x88] &= ~(1 << s.flagBit);
    c.changed["sfr" + 0x88] = true;
    c.log.push(s.id + T(" ← 0 (cleared by hardware)", " ← 0 (donanım siler)"));
  } else c.log.push(s.id + T(" level-triggered: the flag stays 1 while the pin is 0", " seviye tetiklemeli: pin 0 kaldıkça bayrak 1 kalır"));
  c.isr.push(level);
  const n = core().irqCycles;
  c.cycles += n;
  c.timeUs += n * cycleUs();
  c.changed.cycles = true;
  c.log.push(T("Duration: ", "Süre: ") + n + " cycle (" + cycleTime(n) + T(") · cycle counter → ", ") · Cycle sayacı → ") + c.cycles);
  tickTimers(c, n);
}
