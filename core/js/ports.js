/**
 * @file        core/js/ports.js
 * @summary     Port kullanım analizi: program hangi port pinini OKUYOR, hangisine YAZIYOR?
 * @description Derleme listesindeki her komutun `dir` ve `bit` operandlarına bakılır:
 *                - İlk operandı hedef olan komutlar (MOV P1,A · SETB P1.0 · ANL P1,#0Fh …) o pinlere YAZAR.
 *                - Diğer operandlar (MOV A,P1 · JB P1.0,… · MOV C,P1.3 · PUSH P1 …) pinleri OKUR.
 *                - Oku-değiştir-yaz komutları (ANL P1,… · SETB P1.0 · INC P1 …) latch'i okur, pinleri değil;
 *                  bu yüzden "pin okuma" sayılmaz.
 *
 *              Her pinin yönü (rolü) buna göre belirlenir:
 *                | Rol   | Anlamı                                      | Kullanıcı girişi |
 *                |-------|---------------------------------------------|------------------|
 *                | "out" | yalnızca yazılıyor: çıkış (LED, röle …)     | kapalı           |
 *                | "in"  | yalnızca okunuyor: giriş (buton, anahtar …) | açık             |
 *                | "io"  | hem yazılıyor hem okunuyor                  | açık             |
 *                | "free"| program kullanmıyor                         | açık             |
 *
 *              Girişin okunabilmesi için pinin latch biti 1 olmalıdır (reset sonrası FFh). Program bir
 *              giriş pinine 0 yazarsa pin 0'a sürülür ve kullanıcı girişi okunamaz; ekran bunu ayrıca gösterir.
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.1.0 (2026-11-25)
 */

/**
 * Bir portun kullanımı. Her alan 8 bitlik bir maskedir: bit n = 1 → Px.n o şekilde kullanılıyor.
 * @typedef  {Object} PortUsage
 * @property {number} write  Programın yazdığı pinler.
 * @property {number} read   Programın PİN olarak okuduğu pinler.
 */

/**
 * Derleme listesinden port kullanımını çıkarır.
 * @param {ListingLine[]} listing - assemble() sonucundaki liste.
 * @returns {Object<number, PortUsage>} Port adresi → kullanım.
 */
function analyzePorts(listing) {
  const use = {};
  PORTS.forEach(([, a]) => { use[a] = { write: 0, read: 0 }; });
  listing.forEach(row => {
    const e = row.entry;
    if (!e) return;
    let k = 1;   // row.bytes[0] opcode'dur; operand byte'ları biçimdeki sırayla gelir
    e.kinds.forEach((kind, i) => {
      let addr = null, mask = 0;
      if (kind === "dir") { addr = row.bytes[k]; mask = 0xFF; }
      else if (kind === "bit") { const loc = bitLocation(row.bytes[k]); addr = loc.addr; mask = 1 << loc.bit; }
      k += OPERAND_BYTES[kind] || 0;
      if (addr === null || !isPort(addr)) return;
      if (i === 0 && e.writesFirst) use[addr].write |= mask;   // hedef operand (oku-değiştir-yaz ise latch okunur)
      else use[addr].read |= mask;                              // kaynak operand: pinler okunur
    });
  });
  return use;
}

/**
 * Bir pinin rolü.
 * @param {PortUsage} u
 * @param {number} bit - 0–7.
 * @returns {"out"|"in"|"io"|"free"}
 */
function pinRole(u, bit) {
  const w = u.write >> bit & 1, r = u.read >> bit & 1;
  return w && r ? "io" : w ? "out" : r ? "in" : "free";
}

/**
 * Program bu portu kullanıyor mu?
 * @param {PortUsage} u
 * @returns {boolean}
 */
const portUsed = u => (u.write | u.read) !== 0;
