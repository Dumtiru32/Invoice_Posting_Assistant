// ------------------------------------------------------------
// ibanValidation.js
// IBAN validation against rep18SuppIBANGroup_qry (supplier master data).
//
// Flow:
//   1. Select rep18 rows whose "Tax Registration Number" equals the Supplier VAT
//      already identified by script.js (full normalized equality only).
//   2. Collect the expected IBAN(s) from rep18 "IBAN".
//   3. Search the extracted PDF text (line-bounded, token-boundary search).
//   4. If not found and OCR (Tesseract.js, already loaded by index.html) is
//      available: render pages with the existing renderPageToImage() and OCR them
//      locally in the browser. No invoice data is sent to any service.
//
// Privacy: full IBANs are never written to the console, never returned in the
// result object and never rendered. Only masked values (BE68********7034) are used.
// ------------------------------------------------------------
(function (global) {
  "use strict";

  const IBAN_CHECK_CONFIG = {
    ocrEnabled: true,          // set false to disable the OCR fallback
    ocrLanguage: "eng",
    maxOcrPages: 3,            // OCR at most the first N pages
    ocrPageTimeoutMs: 90000,   // per page
    // Optional local Tesseract.js assets (recommended: host locally so the
    // worker/core/language files are not downloaded from a CDN). Example:
    // { workerPath: "lib/tesseract/worker.min.js", corePath: "lib/tesseract/core",
    //   langPath: "lib/tesseract/lang" }
    tesseractWorkerOptions: {},
    nearMatchMaxDistance: 2    // OCR/text values within this edit distance → near match
  };

  const STATUS = Object.freeze({
    MATCHED: "MATCHED",
    NOT_MATCHED: "NOT_MATCHED",
    SUPPLIER_NOT_FOUND: "SUPPLIER_NOT_FOUND",
    IBAN_NOT_AVAILABLE: "IBAN_NOT_AVAILABLE",
    OCR_REQUIRED: "OCR_REQUIRED",
    MANUAL_REVIEW: "MANUAL_REVIEW",
    ERROR: "ERROR",
    OCR_IN_PROGRESS: "OCR_IN_PROGRESS" // transient UI state only, replaced when OCR finishes
  });

  const SOURCE = Object.freeze({ PDF_TEXT: "PDF_TEXT", OCR: "OCR", NONE: "NONE" });

  const COL_TAX = "Tax Registration Number";
  const COL_IBAN = "IBAN";
  const COL_SUPPLIER = "Supplier";

  // ISO 13616 IBAN lengths. Used ONLY to recognise "other IBAN-like values" for
  // diagnostics. A MATCHED result always requires equality with rep18 master data.
  const IBAN_LENGTHS = {
    AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20,
    ES: 24, FI: 18, FR: 27, GB: 22, GI: 23, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26,
    IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, MT: 31, NL: 18, NO: 15,
    PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27, TR: 26, UA: 29, VA: 22
  };

  // ------------------------------------------------------------
  // Normalization
  // ------------------------------------------------------------

  // One reusable IBAN normalizer (used for master data, PDF text and OCR text).
  // Uppercase, keep A-Z/0-9 only, no reordering, no character substitution.
  function normalizeIban(value) {
    if (value == null) return "";
    return String(value).toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  function maskIban(normalized) {
    const v = normalizeIban(normalized);
    if (!v) return "";
    if (v.length <= 8) return "*".repeat(v.length);
    return v.slice(0, 4) + "*".repeat(v.length - 8) + v.slice(-4);
  }

  // Tax Registration Number normalization for the rep18 lookup.
  // Removes whitespace, ".", "-", "/" and case differences. A 2-letter country
  // prefix is split off because the existing application already treats
  // "BE0806560542" and "0806560542" as the same VAT (normalizeVAT(), STEP 1 and
  // "Party Identification" handling). The prefix is split only when the rest
  // contains a digit (covers ESA28152767, ATU44975103, CHE354852968).
  // CONFIRMED BUSINESS RULE (02/12/2026): leading zeros are not significant,
  // so BE0882245682 and BE882245682 are the same number.
  function normalizeTaxRegistration(value) {
    if (value == null) return { country: "", body: "" };
    const s = String(value).toUpperCase().replace(/[\s\u00A0.\-\/\u2010-\u2015\u2212]/g, "");
    const m = s.match(/^([A-Z]{2})(?=[A-Z0-9]*[0-9])([A-Z0-9]+)$/);
    const country = m ? m[1] : "";
    const body = (m ? m[2] : s).replace(/^0+(?=.)/, "");
    return { country, body };
  }

  // Full equality after normalization. Country prefixes must agree when both
  // sides have one; a missing prefix on one side is accepted (existing app rule).
  function taxRegistrationEquals(a, b) {
    const x = normalizeTaxRegistration(a);
    const y = normalizeTaxRegistration(b);
    if (!x.body || !y.body) return false;
    if (x.body !== y.body) return false;
    if (x.country && y.country && x.country !== y.country) return false;
    return true;
  }

  function isIbanShaped(normalized) {
    return /^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(normalized);
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  // ------------------------------------------------------------
  // Tolerant loader for rep18SuppIBANGroup_qry.json
  // The attached sample contains a raw TAB inside the IBAN string
  // ("BE73001567797660<TAB>"), which is invalid JSON and makes JSON.parse fail.
  // Raw control characters INSIDE string literals are escaped before parsing;
  // nothing else is changed. Decoding mirrors fetchJsonAnyEncoding() in script.js.
  // ------------------------------------------------------------
  function parseJsonTolerant(text) {
    const src = String(text).replace(/^\uFEFF/, "");
    try { return JSON.parse(src); } catch (_) { /* fall through */ }
    let out = "", inString = false, escaped = false;
    for (const ch of src) {
      if (inString) {
        if (escaped) { escaped = false; out += ch; continue; }
        if (ch === "\\") { escaped = true; out += ch; continue; }
        if (ch === '"') { inString = false; out += ch; continue; }
        const code = ch.charCodeAt(0);
        out += code < 0x20 ? "\\u" + code.toString(16).padStart(4, "0") : ch;
      } else {
        if (ch === '"') inString = true;
        out += ch;
      }
    }
    return JSON.parse(out); // still invalid → throws; caller logs the error name only
  }

  async function loadIbanTable(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
    catch (_) { text = new TextDecoder("windows-1252").decode(buffer); }
    return parseJsonTolerant(text);
  }

  // ------------------------------------------------------------
  // rep18SuppIBANGroup_qry lookup
  // ------------------------------------------------------------
  function lookupExpectedIbans(table, supplierVAT) {
    const out = { status: null, reason: "", rows: [], ibans: [], accounts: [], supplierNames: [], notes: [], conflict: false };

    if (table == null) {
      out.status = STATUS.ERROR;
      out.reason = "rep18SuppIBANGroup_qry.json is not loaded (missing file or load error).";
      return out;
    }
    let rows = table;
    if (!Array.isArray(rows)) {
      if (typeof rows === "object" && (COL_TAX in rows || COL_IBAN in rows)) {
        rows = [rows];
        out.notes.push("rep18 table was a single JSON object, not an array; treated as one record.");
      } else {
        out.status = STATUS.ERROR;
        out.reason = "rep18SuppIBANGroup_qry.json has an unexpected structure (expected an array of records).";
        return out;
      }
    }
    if (!rows.length) {
      out.status = STATUS.ERROR;
      out.reason = "rep18SuppIBANGroup_qry.json is empty.";
      return out;
    }
    const objects = rows.filter(r => r && typeof r === "object" && !Array.isArray(r));
    if (objects.length !== rows.length) {
      out.notes.push(`${rows.length - objects.length} rep18 record(s) ignored (not JSON objects).`);
    }
    if (!objects.some(r => COL_TAX in r) || !objects.some(r => COL_IBAN in r)) {
      out.status = STATUS.ERROR;
      out.reason = `rep18SuppIBANGroup_qry.json is missing the "${COL_TAX}" and/or "${COL_IBAN}" column.`;
      return out;
    }
    if (supplierVAT == null || !String(supplierVAT).trim()) {
      out.status = STATUS.SUPPLIER_NOT_FOUND;
      out.reason = "Supplier VAT was not identified on the invoice, so no rep18 record can be selected.";
      return out;
    }

    const matches = objects.filter(r => {
      const tax = r[COL_TAX];
      if (tax == null || (typeof tax !== "string" && typeof tax !== "number")) return false;
      return taxRegistrationEquals(tax, supplierVAT);
    });
    if (!matches.length) {
      out.status = STATUS.SUPPLIER_NOT_FOUND;
      out.reason = `No rep18 record with a Tax Registration Number fully matching ${String(supplierVAT).trim()}.`;
      return out;
    }
    out.rows = matches;

    const names = new Map();
    matches.forEach(r => {
      const n = String(r[COL_SUPPLIER] ?? "").trim();
      if (n) names.set(n.toUpperCase().replace(/\s+/g, " "), n);
    });
    out.supplierNames = [...names.values()];
    if (names.size > 1) out.conflict = true;

    const seen = new Map();
    out.accounts = [];          // every rep18 value for display: { value, supplier, valid }
    const shown = new Set();
    let blank = 0, malformed = 0, duplicates = 0;
    matches.forEach(r => {
      const raw = r[COL_IBAN];
      const supplierName = String(r[COL_SUPPLIER] ?? "").trim();
      if (raw == null || (typeof raw === "string" && !raw.trim())) { blank++; return; }
      if (typeof raw !== "string") { malformed++; return; }
      // A field may hold more than one account (";", ",", "|", "/" or line breaks).
      raw.split(/[;,|\/\r\n]+/).forEach(part => {
        const v = normalizeIban(part);
        if (!v) return;
        const valid = isIbanShaped(v);
        if (!shown.has(v)) { shown.add(v); out.accounts.push({ value: v, supplier: supplierName, valid }); }
        if (!valid) { malformed++; return; }
        if (seen.has(v)) { duplicates++; return; }
        seen.set(v, true);
      });
    });
    out.ibans = [...seen.keys()];
    if (duplicates) out.notes.push(`${duplicates} duplicate rep18 IBAN value(s) ignored.`);
    if (blank) out.notes.push(`${blank} matching rep18 record(s) have an empty IBAN.`);
    if (malformed) out.notes.push(`${malformed} rep18 IBAN value(s) not in a recognisable IBAN format.`);

    if (!out.ibans.length) {
      if (malformed) {
        out.status = STATUS.MANUAL_REVIEW;
        out.reason = "Supplier matched, but the rep18 IBAN value is not in a recognisable IBAN format.";
      } else {
        out.status = STATUS.IBAN_NOT_AVAILABLE;
        out.reason = "Supplier matched, but rep18SuppIBANGroup_qry has no IBAN for this supplier.";
      }
    }
    return out;
  }

  // ------------------------------------------------------------
  // Bounded text search
  // Each unit is ONE reconstructed line, or TWO consecutive lines of the same
  // page (to catch an IBAN wrapped onto the next line). The whole document is
  // never flattened. Tokens are alphanumeric runs; they may be joined only when
  // separated by at most 3 characters of whitespace, hyphens/dashes or dots.
  // A match must start and end on token boundaries, so a longer number that
  // merely contains the IBAN is not accepted.
  // ------------------------------------------------------------
  function buildSearchUnits(text) {
    const units = [];
    String(text || "").split("\f").forEach(page => {
      const lines = page.split(/\r\n|\r|\n/).map(l => l.trim()).filter(Boolean);
      lines.forEach((line, i) => {
        units.push(line);
        if (i + 1 < lines.length) units.push(line + "\n" + lines[i + 1]);
      });
    });
    return units;
  }

  function tokenize(unit) {
    const s = String(unit).toUpperCase()
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      .replace(/\u00A0/g, " ");
    const tokens = [];
    const re = /[A-Z0-9]+/g;
    let m, prevEnd = null;
    while ((m = re.exec(s)) !== null) {
      tokens.push({ value: m[0], sepBefore: prevEnd === null ? null : s.slice(prevEnd, m.index) });
      prevEnd = m.index + m[0].length;
    }
    return tokens;
  }

  // Label/unit words never form part of an IBAN; a sequence stops before them.
  // Prevents e.g. "BTW: BE0806.560.542" + next line "IBAN: ..." → "BE0806560542IBAN".
  const STOP_TOKENS = new Set(["IBAN", "BIC", "SWIFT", "BTW", "VAT", "TVA", "KBO", "RPR",
    "EUR", "USD", "GBP", "TEL", "FAX", "BANK", "ACCOUNT", "REKENING"]);

  function isJoinable(sep) {
    return sep != null && sep.length >= 1 && sep.length <= 3 && /^[\s.\-]+$/.test(sep);
  }

  // Yields every token-boundary concatenation (max 36 chars) in a unit.
  function sequencesInUnit(unit, maxLen = 36) {
    const tokens = tokenize(unit);
    const seqs = [];
    for (let i = 0; i < tokens.length; i++) {
      const starts = [tokens[i].value];
      // "IBANBE68..." glued to its label
      if (/^IBAN[A-Z]{2}[0-9]{2}/.test(tokens[i].value)) starts.push(tokens[i].value.slice(4));
      for (const start of starts) {
        let acc = start;
        if (acc.length <= maxLen) seqs.push(acc);
        for (let j = i + 1; j < tokens.length && acc.length < maxLen; j++) {
          if (!isJoinable(tokens[j].sepBefore) || STOP_TOKENS.has(tokens[j].value)) break;
          acc += tokens[j].value;
          if (acc.length <= maxLen) seqs.push(acc);
        }
      }
    }
    return seqs;
  }

  function collectSequences(text) {
    const all = new Set();
    buildSearchUnits(text).forEach(u => sequencesInUnit(u).forEach(s => all.add(s)));
    return all;
  }

  // Analyse a text source (extracted PDF text or OCR text) against expected IBANs.
  function analyseText(text, expectedIbans) {
    const seqs = collectSequences(text);
    const found = expectedIbans.filter(e => seqs.has(e));

    const expectedLengths = {};
    expectedIbans.forEach(e => { expectedLengths[e.slice(0, 2)] = e.length; });

    const others = new Set();
    seqs.forEach(s => {
      if (!/^[A-Z]{2}[0-9]{2}/.test(s)) return;
      const cc = s.slice(0, 2);
      const len = IBAN_LENGTHS[cc] || expectedLengths[cc];
      if (!len || s.length !== len) return;
      if (!expectedIbans.includes(s)) others.add(s);
    });

    let near = null;
    if (!found.length) {
      seqs.forEach(s => {
        expectedIbans.forEach(e => {
          if (Math.abs(s.length - e.length) > IBAN_CHECK_CONFIG.nearMatchMaxDistance) return;
          const d = levenshtein(s, e);
          if (d > 0 && d <= IBAN_CHECK_CONFIG.nearMatchMaxDistance && (!near || d < near.distance)) {
            near = { value: s, expected: e, distance: d };
          }
        });
      });
    }
    return { found, others: [...others], near };
  }

  // ------------------------------------------------------------
  // Result helpers
  // ------------------------------------------------------------
  function baseResult(supplierVAT, lookup) {
    return {
      status: null,
      source: SOURCE.NONE,
      reason: "",
      supplierVAT: supplierVAT ? String(supplierVAT).trim() : null,
      rep18SupplierNames: lookup?.supplierNames || [],
      expectedMasked: (lookup?.ibans || []).map(maskIban),
      detectedMasked: [],
      otherIbanCandidatesMasked: [],
      nearMatch: null,
      ocr: { available: false, attempted: false, completed: false, pagesProcessed: 0, error: null },
      notes: (lookup?.notes || []).slice(),
      // Full rep18 values for the on-screen list (user-authorised display, 02/12/2026).
      // Never written to the console. matched/near are set by markAccounts().
      rep18Accounts: (lookup?.accounts || []).map(a => ({ ...a, matched: false, near: false })),
      manualReviewRequired: true
    };
  }

  // Flags the rep18 account(s) found on the invoice (complete match) and, separately,
  // the closest unconfirmed value (near match). Exact equality only.
  function markAccounts(result, foundIbans, nearExpected) {
    (result.rep18Accounts || []).forEach(a => {
      if ((foundIbans || []).includes(a.value)) a.matched = true;
      if (nearExpected && a.value === nearExpected && !a.matched) a.near = true;
    });
  }

  function finalize(result, lookup) {
    // Several different supplier names under one Tax Registration Number → cannot conclude reliably.
    if (lookup?.conflict && (result.status === STATUS.MATCHED || result.status === STATUS.NOT_MATCHED)) {
      result.notes.push(`Outcome before conflict check: ${result.status}.`);
      result.status = STATUS.MANUAL_REVIEW;
      result.reason = "Several rep18 records with different supplier names share this Tax Registration Number: " +
        lookup.supplierNames.join(" | ") + ". " + result.reason;
    }
    result.manualReviewRequired = result.status !== STATUS.MATCHED;
    return result;
  }

  function isOcrAvailable() {
    return IBAN_CHECK_CONFIG.ocrEnabled &&
      typeof global.Tesseract === "object" && global.Tesseract !== null &&
      typeof global.Tesseract.createWorker === "function";
  }

  // ------------------------------------------------------------
  // Phase 1 — extracted PDF text (synchronous, fast)
  // Returns { result, pendingOcr }. pendingOcr is an opaque object (kept by the
  // caller only) when the OCR fallback must still run; otherwise null.
  // ------------------------------------------------------------
  function checkTextPhase({ table, supplierVAT, text, ocrAvailable }) {
    let lookup = null;
    try {
      lookup = lookupExpectedIbans(table, supplierVAT);
      const result = baseResult(supplierVAT, lookup);
      result.ocr.available = typeof ocrAvailable === "boolean" ? ocrAvailable : isOcrAvailable();

      if (lookup.status) {
        result.status = lookup.status;
        result.reason = lookup.reason;
        return { result: finalize(result, lookup), pendingOcr: null };
      }

      if (typeof text !== "string" || !text.trim()) {
        result.status = STATUS.MANUAL_REVIEW;
        result.reason = "No extracted PDF text is available for the IBAN check.";
        return { result: finalize(result, lookup), pendingOcr: null };
      }

      const a = analyseText(text, lookup.ibans);
      result.otherIbanCandidatesMasked = a.others.map(maskIban);

      if (a.found.length) {
        result.status = STATUS.MATCHED;
        result.source = SOURCE.PDF_TEXT;
        result.detectedMasked = a.found.map(maskIban);
        markAccounts(result, a.found, null);
        result.reason = "Supplier IBAN found in the extracted PDF text.";
        if (a.others.length) result.notes.push("Other IBAN-like value(s) are also present on the invoice.");
        return { result: finalize(result, lookup), pendingOcr: null };
      }

      if (a.near) {
        result.nearMatch = { detectedMasked: maskIban(a.near.value), expectedMasked: maskIban(a.near.expected), distance: a.near.distance, source: SOURCE.PDF_TEXT };
        markAccounts(result, [], a.near.expected);
      }

      if (result.ocr.available) {
        result.status = STATUS.OCR_IN_PROGRESS;
        result.reason = "Supplier IBAN not found in the extracted PDF text; checking the page images with local OCR…";
        return { result, pendingOcr: { lookup, textAnalysis: a, supplierVAT } };
      }

      return { result: finalize(resolveWithoutOcr(result, a, "OCR is not available (Tesseract.js not loaded or OCR disabled)."), lookup), pendingOcr: null };
    } catch (err) {
      console.warn("IBAN check (text phase) failed:", err?.name || "Error");
      const result = baseResult(supplierVAT, lookup);
      result.status = STATUS.ERROR;
      result.reason = "The IBAN check could not run because of a technical error.";
      return { result: finalize(result, lookup), pendingOcr: null };
    }
  }

  // Text did not contain the expected IBAN and OCR did not complete.
  function resolveWithoutOcr(result, textAnalysis, ocrReason) {
    result.ocr.error = ocrReason;
    if (textAnalysis.others.length || textAnalysis.near) {
      result.status = STATUS.NOT_MATCHED;
      result.detectedMasked = textAnalysis.others.map(maskIban);
      if (textAnalysis.near && !result.detectedMasked.includes(maskIban(textAnalysis.near.value))) {
        result.detectedMasked.push(maskIban(textAnalysis.near.value));
      }
      result.reason = "The invoice text shows a different IBAN than rep18SuppIBANGroup_qry. " +
        ocrReason + " An image-based IBAN could not be checked.";
    } else {
      result.status = STATUS.OCR_REQUIRED;
      result.reason = "Supplier IBAN not found in the extracted PDF text and no other IBAN is present in the text; " +
        "the IBAN may be an image. " + ocrReason;
    }
    return result;
  }

  // ------------------------------------------------------------
  // Phase 2 — local OCR fallback (asynchronous)
  // deps: { file, pdfjsLib, renderPageToImage, ocrEngine? }
  //   renderPageToImage: existing script.js helper (page → PNG Blob)
  //   ocrEngine: optional async (imageBlob) => text; default = Tesseract.js worker
  // ------------------------------------------------------------
  function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + " timed out")), ms); })
    ]).finally(() => clearTimeout(timer));
  }

  async function runOcrPhase(pending, deps = {}) {
    const { lookup, textAnalysis, supplierVAT } = pending;
    const result = baseResult(supplierVAT, lookup);
    result.ocr.available = true;
    result.otherIbanCandidatesMasked = textAnalysis.others.map(maskIban);
    if (textAnalysis.near) {
      result.nearMatch = { detectedMasked: maskIban(textAnalysis.near.value), expectedMasked: maskIban(textAnalysis.near.expected), distance: textAnalysis.near.distance, source: SOURCE.PDF_TEXT };
      markAccounts(result, [], textAnalysis.near.expected);
    }

    let worker = null;
    try {
      const { file, pdfjsLib, renderPageToImage } = deps;
      if (!file || !pdfjsLib || typeof renderPageToImage !== "function") {
        return finalize(resolveWithoutOcr(result, textAnalysis, "OCR could not start (PDF or rendering helper unavailable)."), lookup);
      }

      let ocrEngine = deps.ocrEngine;
      if (typeof ocrEngine !== "function") {
        if (!isOcrAvailable()) {
          return finalize(resolveWithoutOcr(result, textAnalysis, "OCR is not available (Tesseract.js not loaded or OCR disabled)."), lookup);
        }
        worker = await withTimeout(
          global.Tesseract.createWorker(IBAN_CHECK_CONFIG.ocrLanguage, 1, IBAN_CHECK_CONFIG.tesseractWorkerOptions),
          IBAN_CHECK_CONFIG.ocrPageTimeoutMs, "OCR initialisation");
        ocrEngine = async (image) => (await worker.recognize(image))?.data?.text || "";
      }

      let pdf;
      try {
        pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      } catch (pdfErr) {
        return finalize(resolveWithoutOcr(result, textAnalysis,
          `The PDF could not be opened for OCR (${pdfErr?.name || "error"}; possibly password-protected or damaged).`), lookup);
      }

      result.ocr.attempted = true;
      const pages = Math.min(pdf.numPages, IBAN_CHECK_CONFIG.maxOcrPages);
      const ocrOthers = new Set();
      let ocrNear = null;

      for (let p = 1; p <= pages; p++) {
        const page = await pdf.getPage(p);
        const image = await renderPageToImage(page);
        const ocrText = await withTimeout(Promise.resolve(ocrEngine(image)), IBAN_CHECK_CONFIG.ocrPageTimeoutMs, `OCR page ${p}`);
        result.ocr.pagesProcessed = p;
        const a = analyseText(ocrText, lookup.ibans);
        if (a.found.length) {
          result.ocr.completed = true;
          result.status = STATUS.MATCHED;
          result.source = SOURCE.OCR;
          result.detectedMasked = a.found.map(maskIban);
          markAccounts(result, a.found, null);
          result.reason = `Supplier IBAN found by local OCR on page ${p} (not present in the extracted PDF text).`;
          if (textAnalysis.others.length || a.others.length) result.notes.push("Other IBAN-like value(s) are also present on the invoice.");
          return finalize(result, lookup);
        }
        a.others.forEach(o => ocrOthers.add(o));
        if (a.near && (!ocrNear || a.near.distance < ocrNear.distance)) ocrNear = { ...a.near, page: p };
      }
      result.ocr.completed = true;
      if (pdf.numPages > pages) result.notes.push(`OCR limited to the first ${pages} of ${pdf.numPages} page(s).`);

      if (ocrNear) {
        result.status = STATUS.MANUAL_REVIEW;
        result.nearMatch = { detectedMasked: maskIban(ocrNear.value), expectedMasked: maskIban(ocrNear.expected), distance: ocrNear.distance, source: SOURCE.OCR };
        markAccounts(result, [], ocrNear.expected);
        result.detectedMasked = [maskIban(ocrNear.value)];
        result.reason = `OCR found a value that differs from the rep18 IBAN by ${ocrNear.distance} character(s) on page ${ocrNear.page}. ` +
          "This may be an OCR misread or a different account — verify on the PDF.";
        return finalize(result, lookup);
      }

      result.status = STATUS.NOT_MATCHED;
      result.detectedMasked = [...new Set([...textAnalysis.others, ...ocrOthers])].map(maskIban);
      if (textAnalysis.near) result.detectedMasked.push(maskIban(textAnalysis.near.value));
      result.reason = "Supplier IBAN not found in the extracted PDF text or in the OCR text" +
        (result.detectedMasked.length ? "; the invoice shows a different IBAN." : ".");
      return finalize(result, lookup);
    } catch (err) {
      console.warn("IBAN check (OCR phase) failed:", err?.name || "Error");
      return finalize(resolveWithoutOcr(result, textAnalysis, `OCR did not complete (${err?.message?.includes("timed out") ? "timeout" : (err?.name || "error")}).`), lookup);
    } finally {
      if (worker) { try { await worker.terminate(); } catch (_) { /* ignore */ } }
    }
  }

  // ------------------------------------------------------------
  // Rendering (reuses existing CSS classes; no style.css change)
  // ------------------------------------------------------------
  const STATUS_TEXT = {
    MATCHED: "✅ Supplier IBAN found on invoice",
    NOT_MATCHED: "❌ Supplier IBAN NOT found on invoice",
    SUPPLIER_NOT_FOUND: "⚠️ IBAN check: supplier not found in rep18SuppIBANGroup_qry",
    IBAN_NOT_AVAILABLE: "⚠️ IBAN check: no IBAN in rep18SuppIBANGroup_qry for this supplier",
    OCR_REQUIRED: "⚠️ IBAN check: IBAN not found in the PDF text (may be an image)",
    MANUAL_REVIEW: "⚠️ IBAN check: manual review required",
    ERROR: "⚠️ IBAN check could not run",
    OCR_IN_PROGRESS: "⏳ IBAN check: running local OCR"
  };
  const SOURCE_TEXT = { PDF_TEXT: "extracted PDF text", OCR: "OCR", NONE: "neither source" };

  // Manual-verification advice per status (confirmed requirement 02/12/2026).
  const MANUAL_ADVICE = {
    NOT_MATCHED: "Verify the IBAN on the invoice manually against the rep18 IBAN(s) below before posting.",
    SUPPLIER_NOT_FOUND: "Verify the supplier's IBAN manually; no rep18 record could be selected.",
    IBAN_NOT_AVAILABLE: "Verify the supplier's IBAN manually; rep18 holds no IBAN for this supplier.",
    OCR_REQUIRED: "Verify the IBAN manually on the PDF (it may be printed as an image, e.g. PEPPOL visual invoices).",
    MANUAL_REVIEW: "Verify the IBAN manually on the PDF against the rep18 IBAN(s) below.",
    ERROR: "Verify the IBAN manually; the automatic check could not run."
  };

  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  // Display format only: IBAN in groups of 4 (comparison always uses normalizeIban()).
  function formatIban(v) {
    return String(v || "").replace(/(.{4})(?=.)/g, "$1 ");
  }

  function renderAccountList(accounts) {
    if (!accounts || !accounts.length) return "";
    const items = accounts.map(a => {
      const base = "display:inline-block;margin:2px 0;padding:1px 6px;border-radius:3px;font-family:Consolas,monospace;";
      let style = base + "border:1px solid #ccc;background:#fff;color:#111;";
      let tag = "";
      if (a.matched) {
        style = base + "border:1px solid #1e7e34;background:#1e7e34;color:#fff;font-weight:700;";
        tag = " ✅ found on invoice";
      } else if (a.near) {
        style = base + "border:1px solid #b8860b;background:#fff3b0;color:#7a4b00;font-weight:700;";
        tag = " ⚠️ similar value found – NOT confirmed";
      } else if (!a.valid) {
        tag = " ⚠️ not in IBAN format";
      }
      const who = a.supplier ? ` <span style="font-weight:400;">(${esc(a.supplier)})</span>` : "";
      return `<li style="list-style:none;margin:0;"><span style="${style}">${esc(a.valid ? formatIban(a.value) : a.value)}</span>${esc(tag)}${who}</li>`;
    }).join("");
    return `rep18 IBAN(s) for this supplier (${accounts.length}):<ul style="margin:2px 0 2px 0;padding:0;">${items}</ul>`;
  }

  function renderIbanCheck(result) {
    const r = result || { status: STATUS.ERROR, reason: "No IBAN result." };
    const cls = r.status === STATUS.MATCHED
      ? "multi-period-status multi-period-status--success"
      : "app-warning";
    const parts = [`<strong>${esc(STATUS_TEXT[r.status] || r.status)}</strong> <span style="font-weight:400;">[${esc(r.status)}]</span>`];
    if (r.status === STATUS.MATCHED) {
      parts.push(`Detection source: ${esc(SOURCE_TEXT[r.source] || r.source)}`);
    } else {
      if (r.reason) parts.push(esc(r.reason));
      if (r.detectedMasked?.length) parts.push(`Other IBAN-like value(s) detected on invoice: ${esc(r.detectedMasked.join(", "))}`);
      if (r.status !== STATUS.OCR_IN_PROGRESS) parts.push(`Detection source: ${esc(SOURCE_TEXT[r.source] || r.source)}`);
    }
    const list = renderAccountList(r.rep18Accounts);
    if (list) parts.push(list);
    if (r.supplierVAT) parts.push(`Tax Registration Number used: ${esc(r.supplierVAT)}`);
    (r.notes || []).forEach(n => parts.push(`ℹ️ ${esc(n)}`));
    if (r.otherIbanCandidatesMasked?.length && r.status === STATUS.MATCHED) {
      parts.push(`Other IBAN-like value(s) on invoice: ${esc(r.otherIbanCandidatesMasked.join(", "))}`);
    }
    if (r.status !== STATUS.MATCHED && r.status !== STATUS.OCR_IN_PROGRESS) {
      parts.push(`🔎 <strong>${esc(MANUAL_ADVICE[r.status] || MANUAL_ADVICE.MANUAL_REVIEW)}</strong>`);
    }
    return `<div id="ibanCheckStatus" class="${cls}" role="status" aria-live="polite">${parts.join("<br>")}</div>`;
  }

  global.IBAN_CHECK_CONFIG = IBAN_CHECK_CONFIG;
  global.IbanValidation = {
    STATUS, SOURCE,
    normalizeIban, maskIban, normalizeTaxRegistration, taxRegistrationEquals,
    parseJsonTolerant, loadIbanTable,
    lookupExpectedIbans, analyseText, checkTextPhase, runOcrPhase, renderIbanCheck,
    isOcrAvailable
  };
})(typeof window !== "undefined" ? window : globalThis);
