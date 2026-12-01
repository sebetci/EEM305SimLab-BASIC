/**
 * @file        core/js/opcodes.js
 * @summary     Opcode tablosu: her komutun opcode'u, uzunluğu ve işlemciye etkisi.
 * @description Programın merkezindeki tablodur ve İKİ yerden kullanılır:
 *                - assembler.js (derleme): "MOV A,#05h" satırı için opcode'u buradan bulur → 74h.
 *                - emulator.js  (çözme):   flash'tan okunan 74h byte'ının hangi komut olduğunu buradan bulur.
 *              Yani opcode'u "oluşturan", bu tablodaki sabit değerdir; 8051 kullanıcı kılavuzundaki
 *              opcode haritasının bir parçasıdır.
 *
 *              Biçimlerdeki operand türleri ve makine kodunda kapladıkları byte sayısı:
 *                A, C, DPTR, @A+DPTR  → 0 byte (opcode'un içindedir)
 *                Rn (R0–R7)           → 0 byte; register numarası opcode'un son 3 bitidir (ör. MOV A,R3 = E8h + 3 = EBh)
 *                @Ri (@R0, @R1)       → 0 byte; i opcode'un son bitidir
 *                #data   → 1 byte sabit        #data16 → 2 byte sabit (önce yüksek byte)
 *                dir     → 1 byte adres (00h–7Fh RAM, 80h–FFh SFR)
 *                bit     → 1 byte bit adresi (P1.0 = 90h, ACC.7 = E7h, 20h.0 = 00h)
 *                rel     → 1 byte işaretli ofset (−128…+127); hedef = sıradaki komutun adresi + ofset
 *                addr16  → 2 byte adres (önce yüksek byte)
 *
 *              Bu uygulama 8051 komut kümesinin öğretim için seçilmiş bir alt kümesini içerir.
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.4.0 (2026-12-01)
 */

/**
 * Çözülmüş operand değerleri (decode() üretir, komutun run() fonksiyonu kullanır).
 * @typedef  {Object} Operands
 * @property {number} [n]       Rn register numarası (0–7).
 * @property {number} [i]       @Ri register numarası (0–1).
 * @property {number} [data]    #data değeri.
 * @property {number} [data16]  #data16 değeri.
 * @property {number} [dir]     Doğrudan adres.
 * @property {number} [bit]     Bit adresi (00h–FFh; ör. P1.0 = 90h).
 * @property {number} [rel]     Bağıl atlamanın HEDEF adresi.
 * @property {number} [off]     Bağıl ofset (−128…+127).
 * @property {number} [addr16]  16 bit hedef adres.
 */

/**
 * Opcode tablosunun bir satırı.
 * @typedef  {Object} OpcodeEntry
 * @property {number} opcode    Opcode byte'ı (00h–FFh).
 * @property {string} fmt       Biçim, ör. `"MOV A,Rn"`.
 * @property {string} mn        Komut adı, ör. `"MOV"`.
 * @property {string[]} kinds   Operand türleri, ör. `["A", "Rn"]`.
 * @property {number} len       Komutun toplam byte sayısı.
 * @property {{i8051: number, aduc841: number}} cyc  Çekirdeğe göre makine çevrimi sayısı (bkz. clock.js → instrCycles).
 * @property {boolean} writesFirst İlk `dir` / `bit` operandına yazıyor mu (hedef operand).
 * @property {boolean} rmw       Oku-değiştir-yaz komutu mu (portta pin yerine latch okunur).
 * @property {number} [reg]     Rn / @Ri biçimlerinde opcode'a gömülü register numarası.
 * @property {function(Cpu, Operands): void} run  Komutun işlemciye etkisi.
 */

// === Stack yardımcıları (PUSH, POP, LCALL, RET kullanır) ===

/**
 * Stack'e bir byte atar: önce SP bir artar, sonra değer RAM[SP]'ye yazılır.
 * @param {Cpu} c
 * @param {number} v
 * @returns {void}
 */
function push(c, v) {
  const sp = (c.sfr[0x81] + 1) & 0xFF;
  writeDirect(c, 0x81, sp);
  writeDirect(c, sp, v);
}

/**
 * Stack'ten bir byte alır: önce RAM[SP] okunur, sonra SP bir azalır.
 * @param {Cpu} c
 * @returns {number}
 */
function pop(c) {
  const sp = c.sfr[0x81], v = readDirect(c, sp);
  c.log.push("RAM[" + hex2(sp) + T("h] is read (top of stack) = ", "h] okunur (stack tepesi) = ") + hex2(v) + "h");
  writeDirect(c, 0x81, (sp - 1) & 0xFF);
  return v;
}

/**
 * Program sayacını hedef adrese ayarlar (atlama) ve kaydeder.
 * @param {Cpu} c
 * @param {number} t - Hedef adres.
 * @returns {void}
 */
function jumpTo(c, t) {
  c.pc = t & 0xFFFF;
  c.changed.pc = true;
  c.log.push("PC ← " + hex4(c.pc) + T("h (jump)", "h (atlama)"));
}

/**
 * A ← A + v + cy; CY, AC ve OV bayraklarını ayarlar (ADD ve ADDC).
 * @param {Cpu} c
 * @param {number} v
 * @param {number} cy
 * @returns {void}
 */
function addA(c, v, cy) {
  const a = getA(c), r = a + v + cy;
  setFlag(c, 7, r > 0xFF);
  setFlag(c, 6, (a & 0x0F) + (v & 0x0F) + cy > 0x0F);
  setFlag(c, 2, ((a ^ r) & (v ^ r) & 0x80) !== 0);
  setA(c, r);
}

/**
 * A ← A − v − CY; CY (borç), AC ve OV bayraklarını ayarlar (SUBB).
 * @param {Cpu} c
 * @param {number} v
 * @returns {void}
 */
function subbA(c, v) {
  const a = getA(c), cy = getCY(c), r = a - v - cy;
  setFlag(c, 7, r < 0);
  setFlag(c, 6, (a & 0x0F) - (v & 0x0F) - cy < 0);
  setFlag(c, 2, ((a ^ v) & (a ^ r) & 0x80) !== 0);
  setA(c, r);
}

/**
 * Koşullu bağıl atlama: koşul doğruysa hedefe atlar; sonucu kaydeder.
 * @param {Cpu} c
 * @param {boolean} cond
 * @param {number} target
 * @returns {void}
 */
function jumpIf(c, cond, target) {
  c.log.push(cond ? T("Condition TRUE → jump", "Koşul DOĞRU → atlanır") : T("Condition FALSE → no jump, next instruction", "Koşul YANLIŞ → atlanmaz, sıradaki komuta geçilir"));
  if (cond) jumpTo(c, target);
}

// === Komut biçimleri ===
// Her satır: [biçim, temel opcode, cycle (klasik 8051), cycle (ADuC841), işlemciye etkisi].
// Rn biçimleri 8, @Ri biçimleri 2 opcode'a açılır.
// Makine çevrimi (machine cycle, ekranda "cycle"): komutun kaç makine çevriminde işlendiği.
//   - Klasik 8051: Intel MCS-51 kullanıcı kılavuzu; 1 cycle = 12 saat periyodu.
//   - ADuC841: ADuC841/842/843 veri sayfası Table 5; 1 cycle = 1 saat periyodu (tek çevrimli çekirdek).
// Süreyi hangi çekirdeğin seçili olduğu belirler (bkz. clock.js → instrCycles, cycleUs).

/**
 * Desteklenen komut biçimleri.
 * @type {Array<Array>}
 */
const FORMATS = [
  // Veri transferi
  ["MOV A,#data",    0x74, 1, 2, (c, o) => setA(c, o.data)],
  ["MOV A,Rn",       0xE8, 1, 1, (c, o) => setA(c, readDirect(c, rAddr(c, o.n)))],
  ["MOV A,dir",      0xE5, 1, 2, (c, o) => setA(c, readDirect(c, o.dir))],
  ["MOV A,@Ri",      0xE6, 1, 2, (c, o) => setA(c, readDirect(c, readDirect(c, rAddr(c, o.i)) & 0x7F))],
  ["MOV Rn,#data",   0x78, 1, 2, (c, o) => writeDirect(c, rAddr(c, o.n), o.data)],
  ["MOV Rn,A",       0xF8, 1, 1, (c, o) => writeDirect(c, rAddr(c, o.n), getA(c))],
  ["MOV Rn,dir",     0xA8, 2, 2, (c, o) => writeDirect(c, rAddr(c, o.n), readDirect(c, o.dir))],
  ["MOV dir,A",      0xF5, 1, 2, (c, o) => writeDirect(c, o.dir, getA(c))],
  ["MOV dir,#data",  0x75, 2, 3, (c, o) => writeDirect(c, o.dir, o.data)],
  ["MOV dir,Rn",     0x88, 2, 2, (c, o) => writeDirect(c, o.dir, readDirect(c, rAddr(c, o.n)))],
  ["MOV @Ri,A",      0xF6, 1, 2, (c, o) => writeDirect(c, readDirect(c, rAddr(c, o.i)) & 0x7F, getA(c))],
  ["MOV @Ri,#data",  0x76, 1, 2, (c, o) => writeDirect(c, readDirect(c, rAddr(c, o.i)) & 0x7F, o.data)],
  ["MOV DPTR,#data16", 0x90, 2, 3, (c, o) => { writeDirect(c, 0x83, o.data16 >> 8); writeDirect(c, 0x82, o.data16); }],
  ["PUSH dir",       0xC0, 2, 2, (c, o) => push(c, readDirect(c, o.dir))],
  ["POP dir",        0xD0, 2, 2, (c, o) => writeDirect(c, o.dir, pop(c))],
  // Aritmetik ve mantık
  ["ADD A,#data",    0x24, 1, 2, (c, o) => addA(c, o.data, 0)],
  ["ADD A,Rn",       0x28, 1, 1, (c, o) => addA(c, readDirect(c, rAddr(c, o.n)), 0)],
  ["ADD A,dir",      0x25, 1, 2, (c, o) => addA(c, readDirect(c, o.dir), 0)],
  ["ADDC A,#data",   0x34, 1, 2, (c, o) => addA(c, o.data, getCY(c))],
  ["SUBB A,#data",   0x94, 1, 2, (c, o) => subbA(c, o.data)],
  ["SUBB A,Rn",      0x98, 1, 1, (c, o) => subbA(c, readDirect(c, rAddr(c, o.n)))],
  ["INC A",          0x04, 1, 1, c => setA(c, getA(c) + 1)],
  ["INC Rn",         0x08, 1, 1, (c, o) => writeDirect(c, rAddr(c, o.n), readDirect(c, rAddr(c, o.n)) + 1)],
  ["INC dir",        0x05, 1, 2, (c, o) => writeDirect(c, o.dir, readDirect(c, o.dir) + 1)],
  ["DEC A",          0x14, 1, 1, c => setA(c, getA(c) - 1)],
  ["DEC Rn",         0x18, 1, 1, (c, o) => writeDirect(c, rAddr(c, o.n), readDirect(c, rAddr(c, o.n)) - 1)],
  ["ANL A,#data",    0x54, 1, 2, (c, o) => setA(c, getA(c) & o.data)],
  ["ORL A,#data",    0x44, 1, 2, (c, o) => setA(c, getA(c) | o.data)],
  ["XRL A,#data",    0x64, 1, 2, (c, o) => setA(c, getA(c) ^ o.data)],
  ["ANL dir,A",      0x52, 1, 2, (c, o) => writeDirect(c, o.dir, readDirect(c, o.dir) & getA(c))],
  ["ORL dir,A",      0x42, 1, 2, (c, o) => writeDirect(c, o.dir, readDirect(c, o.dir) | getA(c))],
  ["XRL dir,A",      0x62, 1, 2, (c, o) => writeDirect(c, o.dir, readDirect(c, o.dir) ^ getA(c))],
  ["ANL dir,#data",  0x53, 2, 3, (c, o) => writeDirect(c, o.dir, readDirect(c, o.dir) & o.data)],
  ["ORL dir,#data",  0x43, 2, 3, (c, o) => writeDirect(c, o.dir, readDirect(c, o.dir) | o.data)],
  ["XRL dir,#data",  0x63, 2, 3, (c, o) => writeDirect(c, o.dir, readDirect(c, o.dir) ^ o.data)],
  ["CLR A",          0xE4, 1, 1, c => setA(c, 0)],
  ["CPL A",          0xF4, 1, 1, c => setA(c, ~getA(c))],
  ["RL A",           0x23, 1, 1, c => setA(c, (getA(c) << 1) | (getA(c) >> 7))],
  ["RR A",           0x03, 1, 1, c => setA(c, (getA(c) >> 1) | (getA(c) << 7))],
  // Bit işlemleri (bit adresi 00h–7Fh: RAM 20h–2Fh; 80h–FFh: SFR'lerin bitleri; ör. P1.0 = 90h)
  ["CLR C",          0xC3, 1, 1, c => setFlag(c, 7, 0)],
  ["SETB C",         0xD3, 1, 1, c => setFlag(c, 7, 1)],
  ["CPL C",          0xB3, 1, 1, c => setFlag(c, 7, !getCY(c))],
  ["CLR bit",        0xC2, 1, 2, (c, o) => writeBit(c, o.bit, 0)],
  ["SETB bit",       0xD2, 1, 2, (c, o) => writeBit(c, o.bit, 1)],
  ["CPL bit",        0xB2, 1, 2, (c, o) => writeBit(c, o.bit, old => !old)],
  ["MOV C,bit",      0xA2, 1, 2, (c, o) => setFlag(c, 7, readBit(c, o.bit))],
  ["MOV bit,C",      0x92, 2, 2, (c, o) => writeBit(c, o.bit, getCY(c))],
  // Dallanma
  ["LJMP addr16",    0x02, 2, 4, (c, o) => jumpTo(c, o.addr16)],
  ["SJMP rel",       0x80, 2, 3, (c, o) => jumpTo(c, o.rel)],
  ["JZ rel",         0x60, 2, 3, (c, o) => jumpIf(c, getA(c) === 0, o.rel)],
  ["JNZ rel",        0x70, 2, 3, (c, o) => jumpIf(c, getA(c) !== 0, o.rel)],
  ["JC rel",         0x40, 2, 3, (c, o) => jumpIf(c, getCY(c) === 1, o.rel)],
  ["JNC rel",        0x50, 2, 3, (c, o) => jumpIf(c, getCY(c) === 0, o.rel)],
  ["JB bit,rel",     0x20, 2, 4, (c, o) => jumpIf(c, readBit(c, o.bit) === 1, o.rel)],
  ["JBC bit,rel",    0x10, 2, 4, (c, o) => { const v = readBit(c, o.bit); jumpIf(c, v === 1, o.rel); if (v) writeBit(c, o.bit, 0); }],
  ["JNB bit,rel",    0x30, 2, 4, (c, o) => jumpIf(c, readBit(c, o.bit) === 0, o.rel)],
  ["DJNZ Rn,rel",    0xD8, 2, 3, (c, o) => { const a = rAddr(c, o.n); writeDirect(c, a, readDirect(c, a) - 1); jumpIf(c, readDirect(c, a) !== 0, o.rel); }],
  ["CJNE A,#data,rel", 0xB4, 2, 4, (c, o) => { setFlag(c, 7, getA(c) < o.data); jumpIf(c, getA(c) !== o.data, o.rel); }],
  ["LCALL addr16",   0x12, 2, 4, (c, o) => { c.log.push(T("Return address = " + hex4(c.pc) + "h (PC already points to the next instruction after the fetch)", "Dönüş adresi = " + hex4(c.pc) + "h (PC, getirme sırasında zaten sıradaki komutu gösteriyor)")); push(c, c.pc & 0xFF); push(c, c.pc >> 8); jumpTo(c, o.addr16); }],
  ["RETI",           0x32, 2, 4, c => { const hi = pop(c), lo = pop(c); c.log.push(T("Return from interrupt: PC = PCH:PCL = ", "Kesmeden dönüş: PC = PCH:PCL = ") + hex2(hi) + hex2(lo) + "h"); jumpTo(c, (hi << 8) | lo); const l = c.isr.pop(); c.log.push(l === undefined ? T("No interrupt was in service; RETI acted like RET", "Çalışan kesme yoktu; RETI bir RET gibi davrandı") : T("Priority level released (" + (l ? "high" : "low") + ")", "Öncelik seviyesi serbest bırakıldı (" + (l ? "yüksek" : "düşük") + ")")); }],
  ["RET",            0x22, 2, 4, c => { const hi = pop(c), lo = pop(c); c.log.push(T("Return address = PCH:PCL = ", "Dönüş adresi = PCH:PCL = ") + hex2(hi) + hex2(lo) + "h"); jumpTo(c, (hi << 8) | lo); }],
  ["NOP",            0x00, 1, 1, () => {}]   // hiçbir şey yapmaz
];

/** Operand türü → makine kodunda kapladığı byte sayısı. @type {Object<string, number>} */
const OPERAND_BYTES = { "#data": 1, "#data16": 2, dir: 1, bit: 1, rel: 1, addr16: 2 };

/**
 * İlk operandı HEDEF olan (oraya yazan) komutlar. Bu komutlarda ilk `dir` / `bit` operandına yazılır;
 * diğer bütün `dir` / `bit` operandları yalnızca okunur. Port kullanım analizi (ports.js) buna dayanır.
 * @type {string[]}
 */
const DEST_MNEMONICS = ["MOV", "POP", "INC", "DEC", "ANL", "ORL", "XRL", "CLR", "SETB", "CPL", "DJNZ", "JBC"];

/**
 * Oku-değiştir-yaz (read-modify-write) komutu mu? Bu komutlar hedefi önce OKUR, değiştirip geri YAZAR.
 * 8051'de bir portu okurken pinleri değil port LATCH'ini okurlar (bkz. cpu.js → readDirect).
 * @param {string} fmt - Komut biçimi.
 * @param {string} mn - Komut adı.
 * @param {string[]} kinds - Operand türleri.
 * @returns {boolean}
 */
function isReadModifyWrite(fmt, mn, kinds) {
  if (!(kinds[0] === "dir" || kinds[0] === "bit")) return false;
  return fmt === "MOV bit,C" || ["INC", "DEC", "ANL", "ORL", "XRL", "CLR", "SETB", "CPL", "DJNZ", "JBC"].includes(mn);
}

/**
 * Opcode tablosu: indeks = opcode byte'ı. Tabloda olmayan opcode'lar `undefined`'dır.
 * @type {OpcodeEntry[]}
 */
const OPCODE_TABLE = new Array(256);

// Tabloyu biçimlerden kur: Rn biçimi 8 opcode'a (op+0 … op+7), @Ri biçimi 2 opcode'a açılır
FORMATS.forEach(([fmt, op, c51, cAdu, run]) => {
  const sp = fmt.indexOf(" ");
  const mn = sp < 0 ? fmt : fmt.slice(0, sp);
  const kinds = sp < 0 ? [] : fmt.slice(sp + 1).split(",");
  const len = 1 + kinds.reduce((s, k) => s + (OPERAND_BYTES[k] || 0), 0);
  const count = kinds.includes("Rn") ? 8 : kinds.includes("@Ri") ? 2 : 1;
  const writesFirst = DEST_MNEMONICS.includes(mn) && (kinds[0] === "dir" || kinds[0] === "bit");
  const rmw = isReadModifyWrite(fmt, mn, kinds);
  for (let r = 0; r < count; r++) {
    OPCODE_TABLE[op + r] = { opcode: op + r, fmt, mn, kinds, len, cyc: { i8051: c51, aduc841: cAdu }, writesFirst, rmw, reg: count > 1 ? r : undefined, run };
  }
});
