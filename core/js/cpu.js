/**
 * @file        core/js/cpu.js
 * @summary     İşlemcinin (CPU) parçaları: program belleği (flash), dahili RAM, SFR'ler, PC ve IR.
 * @description Bu dosya yalnızca işlemcinin "durumunu" tutar ve ona erişen küçük fonksiyonlar sağlar.
 *              Hiçbir komutu kendisi işletmez; komutları emulator.js işletir.
 *
 *              8051 bellek düzeni (bu uygulamada modellenen kısmı):
 *                - Flash (program belleği): 0000h–FFFFh, 64 KB. Programın makine kodu burada durur.
 *                - Dahili RAM: 00h–7Fh, 128 byte. R0–R7 register'ları RAM'in 00h–07h adresleridir (bank 0).
 *                - SFR (özel fonksiyon register'ları): 80h–FFh. A, B, PSW, SP, DPTR ve portlar buradadır.
 *                - PC (program sayacı): 16 bit; SFR değildir, adresi yoktur.
 *
 *              Portlar (P0–P3) iki parçadan oluşur:
 *                - LATCH: portun SFR'si. Program portu yazınca latch değişir (MOV P1,A).
 *                - PIN: dış dünyadaki gerçek seviye. Pin = latch AND dış giriş.
 *                  Latch biti 1 ise pin "giriş" olarak kullanılabilir: dışarıdan 0'a çekilebilir.
 *                  Latch biti 0 ise pin 0'a sürülür; dışarıdan ne verilirse verilsin 0 okunur.
 *              Dış giriş (c.ext) kullanıcının ekrandan pinlere verdiği seviyedir (varsayılan 1: pull-up).
 *              Okuma komutları (MOV A,P1 · JB P1.0 · MOV C,P1.0) PİNİ okur; oku-değiştir-yaz komutları
 *              (ANL P1,#.. · SETB P1.0 · INC P1 …) LATCH'i okur. Gerçek 8051 de böyle çalışır.
 *              ADuC841'de P1 yalnızca giriştir (bkz. {@link pinLevel}).
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.4.0 (2026-12-01)
 */

/**
 * Bu uygulamada kullanılan SFR'ler: ad → doğrudan (direct) adres.
 * Assembler, kaynak kodda geçen `P1`, `ACC` gibi adları bu tabloyla adrese çevirir.
 * @type {Object<string, number>}
 */
const SFR_ADDR = { P0: 0x80, SP: 0x81, DPL: 0x82, DPH: 0x83, TCON: 0x88, TMOD: 0x89, TL0: 0x8A, TL1: 0x8B, TH0: 0x8C, TH1: 0x8D,
  P1: 0x90, P2: 0xA0, IE: 0xA8, P3: 0xB0, IP: 0xB8, PSW: 0xD0, ACC: 0xE0, B: 0xF0 };

/**
 * Adı olan bitler: ad → bit adresi. Assembler `SETB TR0`, `JNB TF0,$`, `SETB EA` gibi yazımları bununla çözer.
 * @type {Object<string, number>}
 */
const BIT_ADDR = { IT0: 0x88, IE0: 0x89, IT1: 0x8A, IE1: 0x8B, TR0: 0x8C, TF0: 0x8D, TR1: 0x8E, TF1: 0x8F,
  EX0: 0xA8, ET0: 0xA9, EX1: 0xAA, ET1: 0xAB, EA: 0xAF, PX0: 0xB8, PT0: 0xB9, PX1: 0xBA, PT1: 0xBB,
  P: 0xD0, OV: 0xD2, RS0: 0xD3, RS1: 0xD4, F0: 0xD5, AC: 0xD6, CY: 0xD7 };

/**
 * Port adresleri ve adları.
 * @type {Array<[string, number]>}
 */
const PORTS = [["P0", 0x80], ["P1", 0x90], ["P2", 0xA0], ["P3", 0xB0]];

/** Adres bir port mu? @param {number} a @returns {boolean} */
const isPort = a => a === 0x80 || a === 0x90 || a === 0xA0 || a === 0xB0;


/**
 * İşlemcinin durumu.
 * @typedef  {Object} Cpu
 * @property {Uint8Array} flash     64 KB program belleği.
 * @property {Uint8Array} ram       128 byte dahili RAM (00h–7Fh).
 * @property {Object<number, number>} sfr  SFR alanı: adres → değer.
 * @property {number} pc            Program sayacı: sıradaki okunacak byte'ın flash adresi.
 * @property {number[]} ir          Komut register'ı (IR): getirilen komutun byte'ları.
 * @property {number} irAddr        Getirilen komutun flash adresi.
 * @property {?Object} decoded      Çözülmüş komut (decode() sonucu).
 * @property {string[]} log         Son aşamada yapılan işlemlerin açıklamaları.
 * @property {Object<string, boolean>} changed  Son aşamada değişen yerler (ekranda vurgulamak için).
 * @property {Object<number, number>} ext  Pinlere dışarıdan verilen seviye (kullanıcı girişi): port adresi → 8 bit.
 * @property {Object<number, {latch: number, pin: number}>} portBefore  Son aşamadan önceki port durumu (bit vurgusu için).
 * @property {number} cycles        Reset'ten beri geçen makine çevrimi sayısı.
 * @property {number} timeUs        Reset'ten beri geçen simülasyon zamanı (µs). Her komutta o anki çekirdek ve kristale
 *                                  göre eklenir; böylece frekans çalışma sırasında değişse de geçmiş süre doğru kalır.
 * @property {boolean} rmw          Yürütülen komut oku-değiştir-yaz mı (portta latch okunur).
 * @property {number[]} isr         Çalışan kesme alt programlarının öncelik seviyeleri (iç içe kesmeler; bkz. interrupts.js).
 * @property {boolean} irqBlock     Önceki komut RETI ya da IE/IP'ye yazma ise true: bir komut daha çalışmadan kesme kabul edilmez.
 * @property {?number} p3Prev       P3 pinlerinin son örneklenen değeri (INTx / Tx kenar algılama; bkz. timers.js).
 */

/**
 * Boş bir işlemci oluşturur. Flash'ın programlanmamış hücreleri FFh'dir (gerçek flash'ta da öyledir).
 * @returns {Cpu}
 */
function createCpu() {
  const c = { flash: new Uint8Array(65536).fill(0xFF), ram: new Uint8Array(128), sfr: {}, pc: 0, ir: [], irAddr: 0, decoded: null, log: [], changed: {},
    ext: {}, portBefore: {}, cycles: 0, timeUs: 0, rmw: false, isr: [], irqBlock: false, p3Prev: null };
  Object.values(SFR_ADDR).forEach(a => { c.sfr[a] = 0; });
  PORTS.forEach(([, a]) => { c.ext[a] = 0xFF; });
  return c;
}

// === Register ve bellek erişimi ===
// Komutlar işlemciye yalnızca bu fonksiyonlarla dokunur. Her yazma, "ne değişti" listesine (c.log)
// ve vurgulanacak yerlere (c.changed) kaydedilir.

/** Akümülatörün (A, SFR E0h) değeri. @param {Cpu} c @returns {number} */
const getA = c => c.sfr[0xE0];

/**
 * Akümülatöre yazar.
 * @param {Cpu} c
 * @param {number} v - Yeni değer (8 bite kırpılır).
 * @returns {void}
 */
const setA = (c, v) => writeDirect(c, 0xE0, v);

/**
 * Bir portun pinlerindeki seviye: latch AND dış giriş.
 * ADuC841'de P1 yalnızca giriştir (analog ya da dijital giriş; çıkış sürücüsü yoktur): pin = dış giriş.
 * P1 latch'ine 1 yazmak pini analog giriş, 0 yazmak dijital giriş yapar (veri sayfası, Port 1).
 * @param {Cpu} c
 * @param {number} a - Port adresi.
 * @returns {number}
 */
const pinLevel = (c, a) => (a === 0x90 && clock.core === "aduc841") ? c.ext[a] : c.sfr[a] & c.ext[a];

/**
 * Doğrudan (direct) adresten okur: 00h–7Fh RAM, 80h–FFh SFR.
 * Port okunurken oku-değiştir-yaz komutlarında latch, diğer komutlarda pinler okunur ve açıklaması kaydedilir.
 * @param {Cpu} c
 * @param {number} a - Adres.
 * @returns {number}
 */
function readDirect(c, a) {
  if (a < 0x80) return c.ram[a];
  if (!isPort(a)) return c.sfr[a] ?? 0;
  const n = sfrName(a), latch = c.sfr[a];
  if (c.rmw) {
    c.log.push(T(n + " LATCH is read = " + bin8(latch) + " (a read-modify-write instruction reads the latch, not the pins)",
                 n + " LATCH'i okunur = " + bin8(latch) + " (oku-değiştir-yaz komutu pinleri değil latch'i okur)"));
    return latch;
  }
  const pin = pinLevel(c, a);
  c.log.push(T(n + " PINS are read: latch " + bin8(latch) + " AND external input " + bin8(c.ext[a]) + " = " + bin8(pin) + " (" + hex2(pin) + "h)",
               n + " PİNLERİ okunur: latch " + bin8(latch) + " AND dış giriş " + bin8(c.ext[a]) + " = " + bin8(pin) + " (" + hex2(pin) + "h)"));
  return pin;
}

/**
 * Doğrudan (direct) adrese yazar ve değişikliği kaydeder.
 * @param {Cpu} c
 * @param {number} a - Adres (00h–FFh).
 * @param {number} v - Değer (8 bite kırpılır).
 * @returns {void}
 */
function writeDirect(c, a, v) {
  v &= 0xFF;
  if (a < 0x80) {
    c.ram[a] = v;
    c.changed["ram" + a] = true;
    c.log.push("RAM[" + hex2(a) + "h] ← " + hex2(v) + "h");
  } else {
    const old = c.sfr[a] ?? 0;
    c.sfr[a] = v;
    c.changed["sfr" + a] = true;
    c.log.push(sfrName(a) + " (" + hex2(a) + "h) ← " + hex2(v) + "h");
    if (isPort(a)) logBitChanges(c, sfrName(a) + " latch", sfrName(a), old, v);
  }
}

/**
 * Bir byte'ın değişen bitlerini tek tek kaydeder (ör. "P1 latch: 0000 0001 → 0000 0010 · P1.0: 1→0, P1.1: 0→1").
 * @param {Cpu} c
 * @param {string} title - Başlık.
 * @param {string} name - Bit adlarının öneki (ör. "P1").
 * @param {number} old - Eski değer.
 * @param {number} neu - Yeni değer.
 * @returns {void}
 */
function logBitChanges(c, title, name, old, neu) {
  const diff = (old ^ neu) & 0xFF;
  if (!diff) { c.log.push(title + ": " + bin8(neu) + T(" (no bit changed)", " (hiçbir bit değişmedi)")); return; }
  const bits = [];
  for (let b = 7; b >= 0; b--) if (diff >> b & 1) bits.push(name + "." + b + ": " + (old >> b & 1) + "→" + (neu >> b & 1));
  c.log.push(title + ": " + bin8(old) + " → " + bin8(neu) + " · " + bits.join(", "));
}

// === Bit adresleme ===
// 8051'de bazı byte'ların her biti ayrı ayrı adreslenebilir (bit adresi 00h–FFh):
//   00h–7Fh → RAM 20h–2Fh'nin bitleri (bit adresi / 8 = byte, bit adresi % 8 = bit)
//   80h–FFh → adresi 8'e bölünebilen SFR'lerin bitleri (ör. P1 = 90h → P1.0 = 90h … P1.7 = 97h)

/**
 * Bit adresinin bulunduğu byte adresi ve bit numarası.
 * @param {number} b - Bit adresi.
 * @returns {{addr: number, bit: number}}
 */
const bitLocation = b => ({ addr: b < 0x80 ? 0x20 + (b >> 3) : b & 0xF8, bit: b & 7 });

/**
 * Bit adresinin okunabilir adı (ör. 90h → "P1.0", E7h → "A.7", 03h → "20h.3").
 * @param {number} b
 * @returns {string}
 */
function bitName(b) {
  const { addr, bit } = bitLocation(b);
  const pos = (addr < 0x80 ? hex2(addr) + "h" : sfrName(addr)) + "." + bit;
  const named = Object.keys(BIT_ADDR).find(k => BIT_ADDR[k] === b);
  return named && !isPort(addr) ? named + " (" + pos + ")" : pos;
}

/**
 * Bir biti okur. Port bitlerinde komut oku-değiştir-yaz değilse PİN, öyleyse LATCH okunur (readDirect).
 * @param {Cpu} c
 * @param {number} b - Bit adresi.
 * @returns {number} 0 ya da 1.
 */
function readBit(c, b) {
  const { addr, bit } = bitLocation(b);
  const v = (readDirect(c, addr) >> bit) & 1;
  c.log.push(bitName(b) + T(" is read = ", " okunur = ") + v);
  return v;
}

/**
 * Bir bite yazar. 8051 bunu oku-değiştir-yaz olarak yapar: byte okunur, bit değiştirilir, byte geri yazılır.
 * @param {Cpu} c
 * @param {number} b - Bit adresi.
 * @param {number|boolean|function(number): (number|boolean)} v - Yeni değer; fonksiyon verilirse eski bitten
 *        yeni bit hesaplanır (CPL bit: `old => !old`).
 * @returns {void}
 */
function writeBit(c, b, v) {
  const { addr, bit } = bitLocation(b);
  const old = readDirect(c, addr);
  if (typeof v === "function") v = v(old >> bit & 1);
  writeDirect(c, addr, v ? old | (1 << bit) : old & ~(1 << bit));
}

/**
 * Aktif register bankının RAM'deki başlangıç adresi (PSW.4:PSW.3 → 00h, 08h, 10h, 18h).
 * @param {Cpu} c
 * @returns {number}
 */
const bankBase = c => ((c.sfr[0xD0] >> 3) & 3) * 8;

/**
 * Rn register'ının RAM adresi.
 * @param {Cpu} c
 * @param {number} n - 0–7.
 * @returns {number}
 */
const rAddr = (c, n) => bankBase(c) + n;

/**
 * Elde bayrağı CY (PSW.7).
 * @param {Cpu} c
 * @returns {number} 0 ya da 1.
 */
const getCY = c => (c.sfr[0xD0] >> 7) & 1;

/**
 * PSW'nin bir bitini ayarlar ve kaydeder.
 * @param {Cpu} c
 * @param {number} bit - 7 = CY, 6 = AC, 2 = OV, 0 = P.
 * @param {number|boolean} v - Yeni değer.
 * @returns {void}
 */
function setFlag(c, bit, v) {
  const old = c.sfr[0xD0], neu = v ? old | (1 << bit) : old & ~(1 << bit);
  if (old !== neu) {
    c.sfr[0xD0] = neu;
    c.changed["sfr" + 0xD0] = true;
    c.log.push({ 7: "CY", 6: "AC", 2: "OV", 0: "P" }[bit] + T(" flag ← ", " bayrağı ← ") + (v ? 1 : 0));
  }
}

/**
 * Parite bayrağını (P = PSW.0) A'ya göre günceller: A'daki 1 bitlerinin sayısı tekse P = 1.
 * 8051'de bu donanım tarafından sürekli yapılır; burada her komuttan sonra çağrılır.
 * @param {Cpu} c
 * @returns {void}
 */
function updateParity(c) {
  let a = getA(c), p = 0;
  while (a) { p ^= a & 1; a >>= 1; }
  setFlag(c, 0, p);
}

// === Yardımcılar ===

/** Sayı → 2 haneli hex metin. @param {number} n @returns {string} */
const hex2 = n => (n & 0xFF).toString(16).toUpperCase().padStart(2, "0");

/** Sayı → 4 haneli hex metin. @param {number} n @returns {string} */
const hex4 = n => (n & 0xFFFF).toString(16).toUpperCase().padStart(4, "0");

/** Byte → 8 haneli ikilik metin ("0111 0100"). @param {number} n @returns {string} */
const bin8 = n => (n & 0xFF).toString(2).padStart(8, "0").replace(/(\d{4})(\d{4})/, "$1 $2");

/**
 * SFR adresinin adı (ör. E0h → "A"); bilinmiyorsa hex adres.
 * @param {number} a
 * @returns {string}
 */
function sfrName(a) {
  const k = Object.keys(SFR_ADDR).find(n => SFR_ADDR[n] === a);
  return k === "ACC" ? "A" : (k || hex2(a) + "h");
}
