/**
 * @file        core/js/ui.js
 * @summary     Ekran: düğmeleri assembler ve emülatör fonksiyonlarına bağlar ve tabloları çizer.
 * @description Bu dosya hiçbir hesap yapmaz. Düğmeye basılınca ilgili fonksiyonu çağırır
 *              (assemble, loadProgram, resetCpu, fetch, decode, execute) ve ardından ekranı yeniden çizer.
 *
 *              Aşamalar sırayla açılır:
 *                Derle → (başarılıysa) Flash'a Yükle → Reset → Getir → Çöz → Yürüt → Getir → …
 *              Kaynak kod değiştirilirse her şey kapanır ve yeniden derlemek gerekir.
 *
 *              Portlar paneli: derlemeden sonra programın kullandığı portlar bit bit gösterilir (latch, dış giriş,
 *              pin). Programın yalnızca YAZDIĞI pinler çıkıştır ve kilitlidir; diğer pinlerin "Dış giriş" hücresine
 *              tıklanarak 0/1 verilir (bkz. ports.js). Dış girişler Reset, Geri ve yeniden derlemede korunur.
 *
 *              Bir sonraki komut getirilmeden önce bekleyen kesme varsa "Getir" düğmesi kesme yanıtını yapar
 *              (interrupts.js). Otomatik çalıştırma autorun.js'te; osilatör, timer ve kesme panelleri panels.js'te.
 *              Derleme listesinde adres hücresine tıklamak o satıra kesme noktası (breakpoint) koyar/kaldırır.
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.4.0 (2026-12-01)
 */

/** `document.getElementById` kısaltması. @param {string} id @returns {HTMLElement} */
const $ = id => document.getElementById(id);

/**
 * Örnek programlar.
 * @type {Array<{name: string, code: string}>}
 */
const EXAMPLES = [
  { name: "1 · Toplama ve port çıkışı", code:
`; A'ya 05h yükle, 03h ekle; sonucu R0'a ve P2 portuna yaz
; (ADuC841'de P1 yalnızca giriştir; çıkış için P0, P2 ya da P3 kullanılır)
        ORG   0000h
        MOV   A,#05h
        ADD   A,#03h
        MOV   R0,A
        MOV   P2,A
        SJMP  $          ; programın sonu: kendine atlar
        END
` },
  { name: "2 · DJNZ ile döngü", code:
`; A'ya 3 kez 02h ekle (R7 sayaç), sonucu RAM 30h'ye yaz
        ORG   0000h
        MOV   R7,#03h
        CLR   A
Loop:   ADD   A,#02h
        DJNZ  R7,Loop    ; R7 ← R7 − 1; sıfır değilse Loop'a dön
        MOV   30h,A
        SJMP  $
        END
` },
  { name: "3 · Alt program (LCALL / RET)", code:
`; Alt programa git, stack'e dönüş adresinin yazılmasını izle
        ORG   0000h
        MOV   A,#10h
        LCALL Topla      ; dönüş adresi stack'e (RAM 08h, 09h)
        MOV   P2,A
        SJMP  $
Topla:  ADD   A,#05h
        RET              ; dönüş adresi stack'ten PC'ye
        END
` },
  { name: "4 · Dolaylı adresleme ve stack", code:
`; R0'ın gösterdiği RAM hücresine yaz, oku; A'yı stack üzerinden B'ye taşı
        ORG   0000h
        MOV   R0,#40h
        MOV   @R0,#0AAh  ; RAM[R0] = RAM[40h] ← AAh
        MOV   A,@R0
        PUSH  ACC        ; ACC = E0h (doğrudan adres)
        POP   B          ; B   = F0h
        SJMP  $
        END
` },
  { name: "5 · Port giriş/çıkış (anahtar ve LED)", code:
`; P1: giriş (anahtarlar) · P2: çıkış (LED'ler)
; Portlar panelinde P1 pinlerinin "Dış giriş" hücresine tıklayarak
; anahtarları 0/1 yapın; her turda P1 okunur ve P2'ye yazılır.
; P1.7 = 0 yapılınca program biter.
        ORG   0000h
        MOV   P2,#00h    ; P2 çıkış: bütün LED'ler söner
Dongu:  MOV   A,P1       ; P1 PİNLERİNİ oku (latch AND dış giriş)
        CPL   A          ; anahtar 0 (basılı) → LED 1 (yanar)
        MOV   P2,A       ; P2 LATCH'ine yaz
        CPL   P2.7       ; oku-değiştir-yaz: P2 latch'i okunur
        JB    P1.7,Dongu ; P1.7 = 1 ise döngüye devam
        SJMP  $          ; P1.7 = 0: programın sonu
        END
` },
  { name: "6 · Timer 0 kesmesi ve INT0", code:
`; Timer 0 (mod 2, 8 bit otomatik yükleme) her 32 sayımda taşar;
; kesme alt programı P2.0'daki LED'i değiştirir (kare dalga).
; INT0 (P3.2) kenar tetiklemeli: Kesmeler sekmesindeki "darbe"
; düğmesi ya da P3.2 anahtarı ile tetikleyin; R7 sayacı artar.
; Otomatik modda çalıştırıp zaman ölçeğini değiştirerek izleyin.
        ORG   0000h
        LJMP  Ana
        ORG   0003h      ; INT0 vektörü
        INC   R7
        RETI
        ORG   000Bh      ; Timer 0 vektörü
        CPL   P2.0
        RETI
        ORG   0030h
Ana:    MOV   TMOD,#02h  ; Timer 0: mod 2
        MOV   TH0,#0E0h  ; yeniden yükleme değeri: 100h − E0h = 32 sayım
        MOV   TL0,#0E0h
        SETB  IT0        ; INT0 kenar tetiklemeli
        SETB  EX0        ; INT0 kesmesine izin
        SETB  ET0        ; Timer 0 kesmesine izin
        SETB  EA         ; bütün kesmelere izin
        SETB  TR0        ; Timer 0'ı başlat
Bekle:  SJMP  Bekle      ; ana program boşta bekler
        END
` },
  { name: "7 · Yazılımla PWM (P2.1)", code:
`; Yazılımla PWM: P2.1 pini kısa süre 1, uzun süre 0 kalır.
; Otomatik modda Osilatör kartındaki canlı grafikte dalga
; şekli, frekansı ve görev oranı (duty) görünür.
; R1 ve R2 sayılarını değiştirip görev oranını ayarlayın.
        ORG   0000h
        LJMP  Ana
        ORG   0030h
Ana:    SETB  P2.1       ; çıkış 1
        MOV   R1,#2      ; 1 kalma süresi
Yuksek: DJNZ  R1,Yuksek
        CLR   P2.1       ; çıkış 0
        MOV   R2,#8      ; 0 kalma süresi
Dusuk:  DJNZ  R2,Dusuk
        SJMP  Ana        ; periyot tekrar eder
        END
` }
];

/**
 * Uygulamanın durumu.
 * @type {{cpu: Cpu, asm: ?AsmResult, stage: number, phase: string, halted: boolean, error: string, history: Object[], action: ?{title: string, fn: string}}}
 *  - stage: 0 derlenmedi · 1 derlendi · 2 flash'a yüklendi · 3 reset yapıldı (simülasyon açık)
 *  - phase: sıradaki aşama: "fetch" | "decode" | "execute"
 */
const app = { cpu: createCpu(), asm: null, portUse: null, stage: 0, phase: "fetch", halted: false, error: "", history: [], action: null,
  mode: (() => { try { return localStorage.getItem("eem305basic.mode") || "manual"; } catch (e) { return "manual"; } })(),
  tab: (() => { try { return localStorage.getItem("eem305basic.tab") || "ports"; } catch (e) { return "ports"; } })(),
  bp: new Set() };

/** "Geri" için saklanan en fazla durum sayısı (otomatik çalıştırmada bellek dolmasın diye). @type {number} */
const HISTORY_MAX = 3000;

/**
 * Yeni bir işlemci oluşturur; kullanıcının pinlere verdiği dış girişler eski işlemciden aktarılır.
 * @returns {Cpu}
 */
function freshCpu() {
  const c = createCpu();
  if (app.cpu) c.ext = { ...app.cpu.ext };
  return c;
}

// === Düğme işlemleri ===

/**
 * Bir simülasyon aşamasını çalıştırır; öncesinde "Geri" için durumu saklar.
 * @param {string} title - Aşamanın adı.
 * @param {string} fn - Çağrılan fonksiyon (ekranda gösterilir).
 * @param {function(): void} work - Asıl iş.
 * @param {boolean} [quiet] - true ise ekran çizilmez (otomatik çalıştırma).
 * @returns {void}
 */
function runStage(title, fn, work, quiet) {
  app.history.push({ cpu: snapshot(app.cpu), stage: app.stage, phase: app.phase, halted: app.halted, error: app.error, action: app.action });
  if (app.history.length > HISTORY_MAX) app.history.shift();
  app.error = "";
  app.action = { title, fn };
  const t0 = app.cpu.timeUs;
  try { work(); } catch (msg) { app.error = String(msg); app.halted = true; }
  if (app.stage === 3 && app.cpu.timeUs > t0) traceSegment(app.cpu, t0);   // canlı grafik için kayıt (scope.js)
  if (!quiet) render();
}

/** 1 · Derle: assembler.js → assemble(). */
function onCompile() {
  if (auto.active) autoStop();
  app.asm = assemble($("src").value);
  app.portUse = app.asm.ok ? analyzePorts(app.asm.listing) : null;
  app.history = [];
  app.halted = false;
  app.cpu = freshCpu();
  resetRunClock(); traceClear(app.cpu);
  app.stage = app.asm.ok ? 1 : 0;
  app.phase = "fetch";
  app.error = "";
  app.action = { title: "Derleme", fn: "assembler.js · assemble()" };
  app.cpu.log = app.asm.ok
    ? ["1. geçiş: satırların adresleri ve etiketler bulundu (sembol tablosu).",
       "2. geçiş: her satırın opcode'u opcode tablosundan (opcodes.js) alındı, operandlar byte'a çevrildi.",
       "Sonuç: derleme listesi. Byte'lar henüz flash'ta DEĞİL; sıradaki aşama: Flash'a Yükle."]
    : ["Derleme hatalı; hataları düzeltip yeniden derleyin."];
  render();
}

/** 2 · Flash'a yükle: emulator.js → loadProgram(). */
function onLoad() {
  runStage("Flash'a yükleme", "emulator.js · loadProgram()", () => { loadProgram(app.cpu, app.asm.listing); app.stage = 2; app.phase = "fetch"; app.halted = false; });
}

/** 3 · Reset: emulator.js → resetCpu(). */
function onReset() {
  runStage("Reset", "emulator.js · resetCpu()", () => { resetCpu(app.cpu); app.stage = 3; app.phase = "fetch"; app.halted = false; });
  resetRunClock(); traceClear(app.cpu); renderRun();
}

/**
 * 4 · Getir: emulator.js → fetch(). Bekleyen bir kesme varsa komut getirilmez; kesme yanıtı yapılır
 * (interrupts.js → enterIrq) ve bir sonraki "Getir" vektör adresindeki komutu okur.
 * @param {boolean} [quiet]
 */
function onFetch(quiet) {
  const s = pendingIrq(app.cpu);
  if (s) { runStage("Kesme yanıtı (" + s.id + ")", "interrupts.js · enterIrq()", () => { app.cpu.log = []; app.cpu.changed = {}; enterIrq(app.cpu, s); }, quiet); return; }
  runStage("Getir (fetch)", "emulator.js · fetch()", () => { fetch(app.cpu); app.phase = "decode"; }, quiet);
}

/** 5 · Çöz: emulator.js → decode(). @param {boolean} [quiet] */
function onDecode(quiet) {
  runStage("Çöz (decode)", "emulator.js · decode()", () => { decode(app.cpu); app.phase = "execute"; }, quiet);
}

/** 6 · Yürüt: emulator.js → execute(). @param {boolean} [quiet] */
function onExec(quiet) {
  runStage("Yürüt (execute)", "emulator.js · execute()", () => { app.halted = execute(app.cpu); app.phase = "fetch"; }, quiet);
}

/**
 * Tam adım: kalan aşamaları (getir, çöz, yürüt) arka arkaya çalıştırır.
 * Üç aşamanın açıklamaları tek listede, başlıklarıyla birlikte gösterilir.
 */
function onStep() {
  const all = [];
  let ph;
  [["fetch", onFetch, "— GETİR · fetch() —"], ["decode", onDecode, "— ÇÖZ · decode() —"], ["execute", onExec, "— YÜRÜT · execute() —"]].forEach(([p, fn, title]) => {
    if (ph === "irq") return;
    ph = p;
    if (app.phase !== ph || app.halted) return;
    const irq = ph === "fetch" && pendingIrq(app.cpu);
    fn(true);
    all.push(irq ? "— KESME YANITI · enterIrq() —" : title, ...app.cpu.log);
    if (irq) { all.push("Kesme yanıtı bu adımı tamamladı; sıradaki Getir vektördeki komutu okur."); ph = "irq"; }
  });
  app.cpu.log = all;
  app.action = { title: "Tam adım", fn: "fetch() → decode() → execute()" };
  render();
}

/** Geri: bir önceki aşamanın durumuna döner. */
function onBack() {
  const h = app.history.pop();
  if (!h) return;
  restore(app.cpu, h.cpu);
  Object.assign(app, { stage: h.stage, phase: h.phase, halted: h.halted, error: h.error, action: h.action });
  if (app.stage < 2) app.cpu.flash.fill(0xFF);   // yüklemeden önceye dönüldüyse flash boşaltılır
  traceTrim(app.cpu.timeUs);
  render();
}

/**
 * Başa Dön: her şeyi başlangıç durumuna getirir. Otomatik çalışma durur; derleme, flash ve "Geri" geçmişi silinir;
 * işlemci, kullanıcının verdiği pin girişleri, kesme noktaları, geçen süre ve canlı grafik sıfırlanır.
 * Kaynak kod, çekirdek/kristal ve çalıştırma modu korunur. Sıradaki aşama: 1 · Derle.
 */
function onResetAll() {
  if (auto.active) autoStop();
  app.asm = null; app.portUse = null; app.stage = 0; app.phase = "fetch"; app.history = []; app.halted = false; app.error = "";
  app.bp.clear();
  app.cpu = createCpu();
  resetRunClock(); traceClear(app.cpu);
  app.action = { title: "Başa dönüldü", fn: "ui.js · onResetAll()" };
  app.cpu.log = ["Her şey başlangıç durumuna döndü: derleme ve flash silindi; işlemci, pin girişleri, kesme noktaları ve geçen süre sıfırlandı.",
    "Kaynak kod korunur. Sıradaki aşama: 1 · Derle (otomatik modda Çalıştır bu aşamaları kendisi yapar)."];
  render();
}

/** Kaynak kod değişince her aşama kapanır. */
function onEdit() {
  if (auto.active) autoStop();
  if (app.stage === 0 && !app.asm) return;
  app.asm = null; app.portUse = null; app.stage = 0; app.history = []; app.halted = false; app.error = "";
  app.cpu = freshCpu(); app.action = null;
  resetRunClock(); traceClear(app.cpu);
  render();
}

// === Ekranı çizme ===

/** Bütün ekranı yeniden çizer. @returns {void} */
function render() {
  renderButtons(); renderErrors(); renderListing(); renderDecode(); renderLog(); renderRegs(); renderPorts(); renderFlash(); renderRam();
  renderOsc(); renderTimers(); renderIrqs(); renderRun(); showTab();
}

/** Düğmeleri açar/kapatır ve sıradaki aşamayı vurgular. @returns {void} */
function renderButtons() {
  const sim = app.stage === 3 && !app.halted;
  const can = { bCompile: true, bLoad: app.stage >= 1, bReset: app.stage >= 2,
    bFetch: sim && app.phase === "fetch", bDecode: sim && app.phase === "decode", bExec: sim && app.phase === "execute",
    bStep: sim, bBack: app.history.length > 0 };
  if (auto.active) Object.keys(can).forEach(id => { can[id] = false; });
  Object.keys(can).forEach(id => { $(id).disabled = !can[id]; });
  const next = app.stage === 0 ? "stCompile" : app.stage === 1 ? "stLoad" : app.stage === 2 ? "stReset" : app.halted ? "" : { fetch: "stFetch", decode: "stDecode", execute: "stExec" }[app.phase];
  ["stCompile", "stLoad", "stReset", "stFetch", "stDecode", "stExec"].forEach((id, k) => {
    $(id).classList.toggle("next", id === next);
    $(id).classList.toggle("done", k < 3 && app.stage > k);
  });
}

/** Derleme hatalarını ya da başarı mesajını gösterir. @returns {void} */
function renderErrors() {
  if (!app.asm) { $("errors").innerHTML = ""; return; }
  $("errors").innerHTML = app.asm.ok
    ? '<div class="ok">Derleme başarılı: ' + app.asm.listing.reduce((s, r) => s + r.bytes.length, 0) + " byte makine kodu üretildi.</div>"
    : app.asm.errors.map(e => "<div>Satır " + e.line + ": " + esc(e.msg) + "</div>").join("");
}

/** Derleme listesini (adres, makine kodu, kaynak, kodlama) çizer. @returns {void} */
function renderListing() {
  if (!app.asm || !app.asm.ok) { $("listing").innerHTML = '<tr><td class="muted">Önce "Derle" düğmesine basın.</td></tr>'; $("symbols").textContent = ""; return; }
  const c = app.cpu, running = app.stage === 3;
  $("listing").innerHTML = '<tr><th title="Tıklayarak kesme noktası (breakpoint) koyun/kaldırın">Adres</th><th>Makine kodu</th><th title="Machine cycle: komutun süresi (' + core().name + ', ' + clock.mhz + ' MHz: 1 cycle = ' + cycleTime(1) + ')">Cycle</th><th>Kaynak</th><th>Kodlama</th></tr>' +
    app.asm.listing.map(r => {
      const isCur = running && c.ir.length && r.bytes.length && r.addr === c.irAddr;
      const isPc = running && r.bytes.length && r.addr === c.pc;
      const bp = r.bytes.length && app.bp.has(r.addr);
      return '<tr class="' + (isCur ? "cur " : "") + (isPc ? "pcRow " : "") + (bp ? "bp" : "") + '"><td' + (r.bytes.length ? ' class="bpCell" data-addr="' + r.addr + '" title="Kesme noktası koy/kaldır"' : "") + ">" + (r.addr !== null ? hex4(r.addr) + "h" : "") + "</td><td><b>" +
        r.bytes.map(hex2).join(" ") + "</b></td><td>" + (r.entry ? cycleBadge(instrCycles(r.entry)) : "") +
        "</td><td>" + esc((r.label ? r.label + ": " : "") + r.src) + '</td><td class="notes">' + r.notes.map(esc).join("<br>") + "</td></tr>";
    }).join("");
  followRow();
  const syms = Object.keys(app.asm.symbols);
  $("symbols").innerHTML = syms.length ? "<b>Sembol tablosu (1. geçiş):</b> " + syms.map(k => k + " = " + hex4(app.asm.symbols[k]) + "h").join(" · ") : "";
}

/**
 * Derleme listesini çalışan komuta kaydırır: sarı satır (IR'deki komut), yoksa PC satırı görünür alanın dışındaysa
 * liste, satır üstten üçte bir yükseklikte kalacak şekilde kaydırılır. Satır zaten görünüyorsa kaydırma yapılmaz;
 * böylece kullanıcı listeyi elle gezerken her çizimde liste zıplamaz. Yalnızca listenin kendi kutusu kaydırılır (sayfa değil).
 * @returns {void}
 */
function followRow() {
  const row = $("listing").querySelector("tr.cur") || $("listing").querySelector("tr.pcRow");
  if (!row) return;
  const box = $("listing").parentElement, b = box.getBoundingClientRect(), r = row.getBoundingClientRect();
  const head = $("listing").rows[0].getBoundingClientRect().height;   // yapışkan başlık satırı
  if (r.top >= b.top + head && r.bottom <= b.bottom) return;
  box.scrollTop += r.top - b.top - head - (box.clientHeight - head) / 3;
}

/** IR'yi ve çözülen komutu gösterir. @returns {void} */
function renderDecode() {
  const c = app.cpu;
  if (app.stage < 3 || !c.ir.length) { $("decode").innerHTML = '<span class="muted">"Getir" ile flash\'tan bir komut okunduğunda burada görünür.</span>'; return; }
  const entry = OPCODE_TABLE[c.ir[0]];
  let h = '<div class="irBytes">' + c.ir.map((b, k) => '<div class="byte"><small>flash[' + hex4(c.irAddr + k) + "h]</small><b>" + hex2(b) + "h</b><small>" + bin8(b) + "</small><small>" +
    (k === 0 ? "opcode" : "operand " + k) + "</small></div>").join("") + "</div>";
  if (!c.decoded) h += '<div class="muted">IR dolu; henüz çözülmedi. Sıradaki aşama: Çöz.</div>';
  else {
    h += '<div>Opcode tablosu: <span class="fmt">' + entry.fmt + "</span> · " + entry.len + " byte</div>";
    h += '<div>Çözülen komut: <span class="fmt">' + esc(c.decoded.text) + "</span></div>";
    const n = instrCycles(entry);
    h += "<div>Süre: " + cycleBadge(n) + " = " + n * core().clocksPerCycle + " saat periyodu = " + cycleTime(n) + " (" + clock.mhz + " MHz)" +
      (entry.rmw ? ' · <span class="rmwTag" title="Hedef bir portsa pinler değil latch okunur">oku-değiştir-yaz</span>' : "") + "</div>";
  }
  $("decode").innerHTML = h;
}

/** Son aşamada ne olduğunu listeler. @returns {void} */
function renderLog() {
  $("logTitle").innerHTML = app.action ? "Bu Aşamada Ne Oldu? <code>" + app.action.fn + "</code>" : "Bu Aşamada Ne Oldu?";
  const items = app.cpu.log.map(x => "<li>" + esc(x) + "</li>");
  if (app.error) items.push('<li class="err">' + esc(app.error) + "</li>");
  if (app.halted && !app.error) items.push('<li class="halt">Program sona erdi. "Geri" ile önceki adımlara, "Reset" ile başa dönebilirsiniz.</li>');
  $("log").innerHTML = items.join("") || '<li class="muted">Henüz bir işlem yapılmadı.</li>';
}

/** Register tablosunu çizer: ad, adres, onaltılık ve ikilik değer. @returns {void} */
function renderRegs() {
  const c = app.cpu, ch = c.changed;
  const row = (name, addr, val, bits, changed, note) => '<tr class="' + (changed ? "chg" : "") + '"><td>' + name + "</td><td>" + addr + '</td><td class="v">' + val + '</td><td class="bits">' + bits + (note ? " · " + note : "") + "</td></tr>";
  const s = a => c.sfr[a];
  const psw = s(0xD0);
  let h = "<tr><th>Register</th><th>Adres</th><th>Değer</th><th>İkilik / not</th></tr>";
  h += row("PC", "—", hex4(c.pc) + "h", "16 bit, SFR değil", ch.pc, "sıradaki okunacak byte");
  h += row("IR", "—", c.ir.length ? c.ir.map(hex2).join(" ") : "—", "getirilen komut", ch.ir);
  h += row("Cycles", "—", c.cycles + " cycle", "reset'ten beri geçen süre: " + fmtTime(c.timeUs), ch.cycles);
  h += row("A (ACC)", "E0h", hex2(s(0xE0)) + "h", bin8(s(0xE0)), ch.sfr224);
  h += row("B", "F0h", hex2(s(0xF0)) + "h", bin8(s(0xF0)), ch.sfr240);
  h += row("PSW", "D0h", hex2(psw) + "h", "CY=" + (psw >> 7 & 1) + " AC=" + (psw >> 6 & 1) + " RS=" + (psw >> 3 & 3) + " OV=" + (psw >> 2 & 1) + " P=" + (psw & 1), ch.sfr208);
  h += row("SP", "81h", hex2(s(0x81)) + "h", bin8(s(0x81)), ch.sfr129, "stack tepesi");
  h += row("DPTR", "83h:82h", hex2(s(0x83)) + hex2(s(0x82)) + "h", "DPH:DPL", ch.sfr131 || ch.sfr130);
  PORTS.forEach(([n, a]) => { h += row(n, hex2(a) + "h", hex2(s(a)) + "h", bin8(s(a)), ch["sfr" + a], "latch · pin " + hex2(pinLevel(c, a)) + "h"); });
  for (let n = 0; n < 8; n++) { const a = rAddr(c, n); h += row("R" + n, hex2(a) + "h (RAM)", hex2(c.ram[a]) + "h", bin8(c.ram[a]), ch["ram" + a]); }
  $("regs").innerHTML = h;
}

/**
 * Makine çevrimi (machine cycle) rozeti (ör. "2 cycle"). Rengi süreye göre değişir: 1 gri, 2 turuncu, 4 kırmızı.
 * @param {number} n - Makine çevrimi.
 * @returns {string} HTML.
 */
const cycleBadge = n => '<span class="mc mc' + Math.min(n, 4) + '" title="' + n + " machine cycle = " + cycleTime(n) + " (" + core().name + ", " + clock.mhz + ' MHz)">' + n + " cycle</span>";

/** Pin yönlerinin kısaltması ve açıklaması. @type {Object<string, string[]>} */
const ROLE_TEXT = { out: ["Ç", "çıkış: program bu pine yazıyor"], in: ["G", "giriş: program bu pini okuyor"],
  io: ["G/Ç", "program bu pine hem yazıyor hem okuyor"], free: ["—", "program bu pini kullanmıyor"] };

/**
 * Portları bit düzeyinde çizer. Her port için: latch (SFR), dış giriş (kullanıcı), pin (latch AND giriş) ve yön.
 * Son aşamada değişen bitler vurgulanır. Dört port her zaman gösterilir; programın yalnızca YAZDIĞI pinler
 * çıkıştır ve kilitlidir, diğer pinlerin "Dış giriş" satırında tıklanabilir bir anahtar vardır.
 * Program henüz derlenmediyse bütün pinler kullanılmıyor (—) sayılır ve girişe açıktır.
 * @returns {void}
 */
function renderPorts() {
  const c = app.cpu, NONE = { write: 0, read: 0 };
  const bits = [7, 6, 5, 4, 3, 2, 1, 0];
  let h = "";
  PORTS.forEach(([n, a]) => {
    const u = (app.portUse && app.portUse[a]) || NONE, latch = c.sfr[a], ext = c.ext[a], pin = pinLevel(c, a), before = c.portBefore[a] || { latch, pin };
    const changed = (now, old, b) => (now ^ old) >> b & 1 ? " chg" : "";
    h += '<table class="port"><tr><th>' + n + " <small>" + hex2(a) + "h</small></th>" + bits.map(b => "<th>." + b + "</th>").join("") + "<th>hex</th></tr>";
    h += '<tr><th title="Portun SFR\'si: programın yazdığı değer">Latch</th>' +
      bits.map(b => '<td class="' + changed(latch, before.latch, b) + '">' + (latch >> b & 1) + "</td>").join("") + "<td>" + hex2(latch) + "h</td></tr>";
    h += '<tr><th title="Dış dünyanın pine uyguladığı seviye (anahtar, buton …). Tıklayarak değiştirin.">Dış giriş</th>' + bits.map(b => {
      if (pinRole(u, b) === "out") return '<td class="locked" title="Çıkış pini: kullanıcı girişi kapalı">·</td>';
      const on = ext >> b & 1;
      return '<td class="in"><button class="sw ' + (on ? "on" : "off") + '" data-port="' + a + '" data-bit="' + b + '" title="' + n + "." + b + ' dış girişi: ' + on + ' · tıklayınca ' + (on ? 0 : 1) + ' olur">' + on + "</button></td>";
    }).join("") + "<td>" + hex2(ext) + "h</td></tr>";
    h += '<tr><th title="Pin = latch AND dış giriş. MOV A,P1 ve JB P1.0 gibi komutlar bunu okur.">Pin</th>' + bits.map(b => {
      const masked = pinRole(u, b) !== "out" && !(latch >> b & 1) && (ext >> b & 1);
      return '<td class="' + (pin >> b & 1 ? "hi" : "lo") + changed(pin, before.pin, b) + (masked ? " masked" : "") + '"' +
        (masked ? ' title="Latch 0: pin 0\'a sürülüyor, dış giriş okunamaz"' : "") + ">" + (pin >> b & 1) + "</td>";
    }).join("") + "<td>" + hex2(pin) + "h</td></tr>";
    h += "<tr><th>Yön</th>" + bits.map(b => { const r = pinRole(u, b); return '<td class="role ' + r + '" title="' + ROLE_TEXT[r][1] + '">' + ROLE_TEXT[r][0] + "</td>"; }).join("") + "<td></td></tr></table>";
  });
  h += '<div class="portNote"><b>Giriş vermek:</b> "Dış giriş" satırındaki mavi anahtara tıklayın (dolu = 1, boş = 0). Çıkış pinlerinde (Ç) anahtar yoktur. Pin = latch AND dış giriş. <b>MOV A,P1</b>, <b>JB P1.0</b> gibi komutlar pini; <b>ANL P1,#…</b>, <b>SETB P1.0</b> gibi oku-değiştir-yaz komutları latch\'i okur. ' +
    "Girişin okunabilmesi için latch biti 1 olmalı (reset sonrası FFh). Yön: Ç çıkış · G giriş · G/Ç ikisi · — kullanılmıyor. Sarı: son aşamada değişen bit.</div>";
  $("ports").innerHTML = h;
}

/**
 * Dış giriş hücresine tıklanınca o pinin dış seviyesini değiştirir. İşlemcinin durumu değişmez; yalnızca pinler.
 * @param {MouseEvent} ev
 * @returns {void}
 */
function onPortClick(ev) {
  const sw = ev.target.closest("[data-port]");
  if (!sw) return;
  app.cpu.ext[+sw.dataset.port] ^= 1 << +sw.dataset.bit;
  samplePins(app.cpu);   // INT0/INT1 ve T0/T1 pinleri değiştiyse kesme bayrağı / sayaç güncellenir
  render();
}

/**
 * Derleme listesinde adres hücresine tıklama: kesme noktası koyar/kaldırır.
 * @param {MouseEvent} ev
 * @returns {void}
 */
function onListingClick(ev) {
  const td = ev.target.closest("td[data-addr]");
  if (!td) return;
  const a = +td.dataset.addr;
  if (app.bp.has(a)) app.bp.delete(a); else app.bp.add(a);
  renderListing();
}

/** Flash'ın programın bulunduğu bölümünü çizer. @returns {void} */
function renderFlash() {
  const c = app.cpu;
  if (app.stage < 2) { $("flash").innerHTML = '<tr><td class="muted">Flash boş. "Flash\'a Yükle" ile makine kodu buraya yazılır.</td></tr>'; return; }
  const used = app.asm.listing.filter(r => r.bytes.length);
  const lo = Math.min(...used.map(r => r.addr)) & 0xFFF0, hi = Math.max(...used.map(r => r.addr + r.bytes.length - 1));
  const end = Math.min(Math.max(hi | 0x0F, lo + 0x1F), lo + 0xFF);   // en az 2, en fazla 16 satır
  const inIr = a => app.stage === 3 && c.ir.length && a >= c.irAddr && a < c.irAddr + c.ir.length;
  let h = "<tr><th></th>" + [...Array(16)].map((_, k) => "<th>" + k.toString(16).toUpperCase() + "</th>").join("") + "</tr>";
  for (let r = lo; r <= end; r += 16) {
    h += "<tr><th>" + hex4(r) + "</th>";
    for (let k = 0; k < 16; k++) {
      const a = r + k, v = c.flash[a];
      const cls = [v === 0xFF ? "empty" : "", inIr(a) ? "ir" : "", app.stage === 3 && a === c.pc ? "pc" : "", c.changed["flash" + a] ? "chg" : ""].join(" ");
      h += '<td class="' + cls + '" title="' + hex4(a) + 'h">' + hex2(v) + "</td>";
    }
    h += "</tr>";
  }
  $("flash").innerHTML = h;
}

/** Dahili RAM'i (00h–7Fh) çizer. @returns {void} */
function renderRam() {
  const c = app.cpu, base = bankBase(c), sp = c.sfr[0x81];
  let h = "<tr><th></th>" + [...Array(16)].map((_, k) => "<th>" + k.toString(16).toUpperCase() + "</th>").join("") + "</tr>";
  for (let r = 0; r < 0x80; r += 16) {
    h += "<tr><th>" + hex2(r) + "</th>";
    for (let k = 0; k < 16; k++) {
      const a = r + k;
      const cls = [a >= base && a < base + 8 ? "rn" : "", app.stage === 3 && a === sp ? "sp" : "", c.changed["ram" + a] ? "chg" : ""].join(" ");
      h += '<td class="' + cls + '" title="' + hex2(a) + 'h">' + hex2(c.ram[a]) + "</td>";
    }
    h += "</tr>";
  }
  $("ram").innerHTML = h;
}

/** HTML'e güvenli yazmak için `&` ve `<` kaçışlanır. @param {*} x @returns {string} */
const esc = x => String(x).replace(/&/g, "&amp;").replace(/</g, "&lt;");

// === Başlangıç ===
EXAMPLES.forEach((e, k) => { const o = document.createElement("option"); o.value = k; o.textContent = e.name; $("selExample").appendChild(o); });
$("selExample").onchange = () => { const k = $("selExample").value; if (k === "") return; $("src").value = EXAMPLES[k].code; $("selExample").value = ""; onEdit(); };
$("src").value = EXAMPLES[0].code;
$("src").oninput = onEdit;
$("bCompile").onclick = onCompile; $("bLoad").onclick = onLoad; $("bReset").onclick = onReset;
// Not: düğmeler ok fonksiyonla bağlanır; doğrudan bağlansa tarayıcının tıklama olayı "quiet" parametresine düşer
$("bFetch").onclick = () => onFetch(); $("bDecode").onclick = () => onDecode(); $("bExec").onclick = () => onExec();
$("bStep").onclick = () => onStep(); $("bBack").onclick = () => onBack(); $("bResetAll").onclick = onResetAll;
$("ports").onclick = onPortClick;
$("listing").onclick = onListingClick;
$("osc").onchange = onOscInput;
$("osc").onclick = ev => { if (ev.target.dataset.mhz) onOscInput(ev); };
$("tabIrqs").onclick = onIrqClick;
document.querySelectorAll(".tabs button").forEach(b => { b.onclick = () => showTab(b.dataset.tab); });
$("modeMan").onclick = () => setMode("manual"); $("modeAuto").onclick = () => setMode("auto");
$("bRun").onclick = () => auto.active ? autoStop("Otomatik çalıştırma duraklatıldı.") : autoStart();
$("selScale").innerHTML = TIME_SCALES.map(k => '<option value="' + k + '"' + (k === auto.scale ? " selected" : "") + ">" +
  (k < 0 ? "Sabit: " + fmtTime(-k * 1000) + " / komut" : k === 1 ? "Gerçek zaman (×1)" : "×" + k.toLocaleString("tr-TR") + " · 1 µs → " + fmtTime(k)) + "</option>").join("");
$("selScale").onchange = () => { auto.scale = +$("selScale").value; try { localStorage.setItem("eem305basic.scale", auto.scale); } catch (e) {} renderRun(); };
traceClear(app.cpu);
render();
