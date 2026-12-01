/**
 * @file        core/js/i18n.js
 * @summary     Dil seçimi (İngilizce / Türkçe): bütün dosyalardan ÖNCE yüklenir.
 * @description Arayüz metinleri kodda iki dilde yazılır: `T("English", "Türkçe")`. Seçili dil tarayıcıda saklanır
 *              ("eem305basic.lang"); varsayılan İngilizcedir. Dil değişince sayfa yeniden yüklenir: işlemci açıklamaları
 *              (log) ve derleme notları çalışma anında üretildiği için yarı yarıya iki dilde kalmasın diye. Kullanıcının
 *              yazdığı kaynak kod (örneklerden biri değilse) yeniden yüklemeden önce saklanır ve geri yazılır.
 *              index.html'deki sabit metinler `data-t="English|Türkçe"` (içerik) ve `data-title="English|Türkçe"`
 *              (ipucu) nitelikleriyle yazılır; bu dosya onları seçili dile çevirir.
 *
 * @author      Sercan Sebetçi <sercan.sebetci@ogr.sakarya.edu.tr>
 * @copyright   2026 Sercan Sebetçi
 * @license     MIT
 * @version     1.4.0 (2026-12-01)
 */

/** Seçili dil: "en" | "tr". @type {string} */
const LANG = (() => { try { return localStorage.getItem("eem305basic.lang") === "tr" ? "tr" : "en"; } catch (e) { return "en"; } })();

/** Sayı biçimi için yerel ayar (ondalık ayırıcı: en "." · tr ","). @type {string} */
const LOCALE = LANG === "tr" ? "tr-TR" : "en-US";

/**
 * Seçili dildeki metni döndürür.
 * @param {string} en - İngilizce.
 * @param {string} tr - Türkçe.
 * @returns {string}
 */
const T = (en, tr) => LANG === "tr" ? tr : en;

/**
 * Dili değiştirir ve sayfayı yeniden yükler. Kaynak kod bir örnek değilse korunur.
 * @param {string} lang - "en" | "tr"
 * @returns {void}
 */
function setLang(lang) {
  if (lang === LANG) return;
  try {
    localStorage.setItem("eem305basic.lang", lang);
    const src = document.getElementById("src").value;
    if (!EXAMPLES.some(e => e.code === src)) localStorage.setItem("eem305basic.src", src);
  } catch (e) {}
  location.reload();
}

// Sabit metinler: data-t (içerik) ve data-title (ipucu) → seçili dil
document.documentElement.lang = LANG;
document.querySelectorAll("[data-t]").forEach(el => { const [en, tr] = el.dataset.t.split("|"); el.textContent = T(en, tr); });
document.querySelectorAll("[data-title]").forEach(el => { const [en, tr] = el.dataset.title.split("|"); el.title = T(en, tr); });
document.querySelectorAll("[data-note]").forEach(el => { const [en, tr] = el.dataset.note.split("|"); el.dataset.note = T(en, tr); });
document.title = T("8051 Core Simulator", "8051 Çekirdek Simülatörü");
