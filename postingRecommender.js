// ============================================================
// postingRecommender.js
// Decision-support engine for the "Posting Segments" section.
//
// _PO suppliers   : recommends the most supported Seg2–Seg5 block for each
//                   distinct PO Distribution combination (History + Manual + PO).
// Transport_NPO   : fixed RC template + client (Seg6) detected from the invoice.
// Travel_NPO      : per traveller line, Seg4 from the service type, Seg5/Seg6
//                   from PRESfile (split by hours) or from the location rule.
//
// The result is decision support only. It never changes any field or selection.
// "Match confidence" is an evidence score, NOT a calibrated probability.
// Rollback: Tools → Posting recommendation (off), set
// POSTING_RECOMMENDER_CONFIG.enabled = false, or remove the script tag.
// ============================================================
(function (global) {
  "use strict";

  // ==========================================================
  // CONFIGURATION — initial values, to be tuned with backtest()
  // ==========================================================
  const POSTING_RECOMMENDER_CONFIG = {
    enabled: true,
    scope: "_PO",                 // PO engine: SupplierTypes ending with this suffix
    maxGroups: 3,                 // max distinct PO combinations evaluated per invoice
    maxAlternatives: 3,

    weights: {
      history: 1.0,               // per matched History row (× similarity)
      manual: 1.5,                // per matched Manual rule (× label coverage)
      po: 1.0                     // prior vote for the current PO Seg2–Seg5 block
    },
    // History evidence is limited to P&L lines. Rows with Seg2 999 (VAT, suspense,
    // asset-clearing and other balance-sheet postings) are not posting candidates.
    historyAccountPrefixes: ["6", "7"],
    historyExcludedSeg2: ["999"],
    minHistorySimilarity: 0.35,
    minManualCoverage: 0.6,
    minSupportRows: 3,
    closeCallMargin: 0.10,

    levels: [
      { name: "High",   min: 0.75, minSupport: 3 },
      { name: "Medium", min: 0.50, minSupport: 1 },
      { name: "Low",    min: 0.15, minSupport: 1 }   // was 0.30; lowered after Oct/Nov 2026 gold test
    ],
    insufficientLabel: "Insufficient evidence",
    ruleBasedLabel: "Rule-based",

    defaults: {
      seg2: "141",
      seg7: "999",
      seg9: "AA99999999",
      seg10: "99999"
    },
    seg2ExceptionCustomers: ["BOERENTO", "HELIPORT", "OOKTN"],
    seg8KeepPoCustomers: ["BOERENTO", "HELIPORT", "OOKTN", "APALLOC"],
    maintenanceLabelPatterns: [/FULL SERVICE/i, /MAINTENANCE\s*&\s*REPAIR/i],
    damageLabelPatterns: [/DAMAGE/i],
    fleetSupplierTypes: ["CarRepair_PO"],

    // Maintenance / Full-service invoices: Seg6 and Seg8 are fixed (business rule).
    maintenanceRule: {
      enabled: true,
      seg6: "99999999",
      seg8: "BE94010"
    },

    // Consumables_PO + PO "Pass On Customer" filled → Seg4 restricted (business rule + SOP).
    // Material type is taken from the PO Seg4.
    passOnCustomerRule: {
      enabled: true,
      supplierTypes: ["Consumables_PO"],
      packingSeg4: ["609007", "601101"],             // PO Seg4 in this list → packing material
      packingDefaultSeg4: "609007",
      specialCustomers: ["DELONGHI", "KITCHENA"],     // packing for these customers → 601101
      packingSpecialSeg4: "601101",
      smallMaterialsSeg4: "607598"                    // any other materials account → small materials
    },

    // ---------- NPO engines ----------
    transportNPO: {
      enabled: true,
      supplierType: "Transport_NPO",
      template: { seg2: "141", seg3: "6141030", seg4: "605039", seg5: "15001" },  // RC (SOP + posted samples)
      nrcNote: "NRC (605031) and Group Overheads (BUOVH/19012) are applied only after an approver rejection."
    },
    travelNPO: {
      enabled: true,
      supplierType: "Travel_NPO",
      seg2: "141",
      seg3: "6151130",
      hotelSeg4: "607002",          // hotel services (codes HTL*)
      otherSeg4: "607001",          // air, car, reissue, refunds, other services
      // Overhead / non-operational clients from PRESfile "_Kostenplaats" (CODE/CLIENT) → Seg5
      overheadClients: {
        SALES: "19003", SOLUTION: "19009", BUOVH: "19012", COMPANY: "19002",
        SYSTEMS: "19010", OFFSHORE: "19014", NONCOMPA: "20408"
      },
      operationalSeg5: "12001",     // any other (operational) client
      costThroughPrefix: "CT",      // Seg6 starting with CT → intercompany cost-through
      costThroughDefaultSeg9: "COMPANY",
      unknownCostThroughSeg6: "CT?",  // traveller not in PRESfile → user chooses the CT entity
      knownCostThroughCodes: ["CTBAY", "CTPLC", "CTSMC", "CTGHD", "CTLVO", "CTALO"],
      // Location rule: destination overrides the traveller's cost centre.
      locationRules: [
        { destinations: ["DOUAI", "LILLE"], seg5: "20408", seg6: "NONCOMPA" }
      ]
    },

    manualPlaceholders: ["EQUIPMENTFLEETNUMBER", "FLEET NUMBER", "WH LOCATION", "FIXED ASSETS",
                         "TEREXCUSTOMER", "ACC", "RL", "CTR", "LOB"],
    manualExcludedOperationTypes: /^all(_exp)?$|exp$/i,

    stopWords: ["the", "and", "for", "of", "to", "on", "at", "with", "per", "een", "het",
                "van", "voor", "met", "aan", "op", "in", "is", "en", "de", "des",
                "la", "le", "du", "un", "une", "et", "pour", "avec"],
    minWordLength: 3,

    debug: true                   // console diagnostics (no personal data)
  };

  // ==========================================================
  // SOP_AP_PO_draft.docx — Segment validation table (Seg6/Seg5/Seg4)
  // ==========================================================
  const L = s => s.split(",").map(x => x.trim());
  const SOP_RULES = {
    seg6CostCenter: {
      BUOVH: ["19012"],
      NONCOMPA: L("55001,54001,56001,56004,20408"),   // 20408 added (Douai/Lille location rule, confirmed)
      OFFSHORE: ["19014"],
      POOL: L("20200,20204,20211,20206,20207,20205,20209,20210,20226,20220,20224"),
      SALES: ["19003"], SOLUTION: ["19009"], SYSTEMS: ["19010"],
      BOERENTO: ["11001"], HELIPORT: ["11001"]
    },
    seg5Accounts: [
      { seg5: "11001", exceptCustomers: ["VACANT", "COMPANY", "POOL", "HELIPORT", "BOERENTO", "OOKTN"],
        seg4: L("602101,602105,603104,602307,603105,603106,607504,607503,607202,611002,611003,611099,608002,608003,608004,602001,602308") },
      { seg5: "20100", exceptCustomers: ["VACANT", "COMPANY", "POOL", "HELIPORT", "BOERENTO", "OOKTN"],
        seg4: L("602101,602105,603104,602307,603105,603106,607504,607503,607202,611002,611003,611099,608002,608003,608004,602001,602308") },
      { seg5: "12001", exceptCustomers: ["VACANT", "COMPANY", "POOL"],
        seg4: L("602101,610002,610095,610005,610091,610011,610051,610023,610009,610008,610016,610098,610004,610006,610012,610052,610093,610099,610096,610007,604006,602207,603608,605091,602308,602201,602209,603202,603303,603603,603604,608005,602401,603401,603607,607450,607451,609007,601101,607599,607509,607101,610014,607508,607598,607301,607302,607002,607001,607003,607004,604001,604099,604007,604004,607201,607511,604009,604008,610013,607512,606005,606011,611099,615101,603602,603606,607452") },
      { seg5: "17020", exceptCustomers: ["VACANT", "COMPANY", "POOL"],
        seg4: L("602101,610052,610007,602207,605091,602401,607450,607451,607302,607002,607001,607004") },
      { seg5: "15001", exceptCustomers: ["VACANT", "COMPANY", "POOL"],
        seg4: L("602101,605059,605053,603107,605039,605031,605029,605021,605081,605089,605098,603250,603650,606009,606001,606098,606010,606004,615101") },
      { seg5: "11001", onlyCustomer: "VACANT", seg4: L("602101,607202,611002,611003,611099") },
      { seg5: "20100", onlyCustomer: "VACANT", seg4: ["602102"] },
      { seg5: "20300", onlyCustomer: "COMPANY", seg4: L("602101,610005,610006,602401,603401,607450,607451,607101,604099") },
      { seg5: "20200", onlyCustomer: "POOL", seg4: L("602101,602209,603203,603202,607201,608005,607508") },
      { seg5: "20204", onlyCustomer: "POOL", seg4: L("602101,603206,607201,611005,608005,607001") },
      { seg5: "31001", onlyCustomer: "COMPANY", seg4: L("602101,613004,613011,613001") },
      { seg5: "42001", onlyCustomer: "COMPANY", seg4: ["614001", "610017"] },
      { seg5: "43001", onlyCustomer: "COMPANY", seg4: ["615001"] },
      { seg5: "43002", onlyCustomer: "COMPANY", seg4: ["607201"] },
      { seg5: "43003", onlyCustomer: "COMPANY", seg4: ["604099"] },
      { seg5: "43004", onlyCustomer: "COMPANY", seg4: L("602101,602308,602209,603303,604099,607508") },
      { seg5: "57001", onlyCustomer: "COMPANY", seg4: ["612001"] }
    ],
    strictMultiSegment: {
      BOERENTO: { seg2: "111", seg8: "BE40000" },
      HELIPORT: { seg2: "111", seg8: "BE13050" }
    },
    seg5RequiresSeg2: { "20200": "111" }
  };

  // On/off switch (Tools → Posting recommendation), remembered in localStorage.
  const STORAGE_KEY = "postingRecommender.enabled";
  try {
    const saved = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
    if (saved === "true" || saved === "false") POSTING_RECOMMENDER_CONFIG.enabled = saved === "true";
  } catch (_) { /* storage blocked — keep config default */ }

  function setEnabled(on) {
    POSTING_RECOMMENDER_CONFIG.enabled = !!on;
    try { global.localStorage && global.localStorage.setItem(STORAGE_KEY, String(!!on)); } catch (_) { }
    return POSTING_RECOMMENDER_CONFIG.enabled;
  }

  const SEGMENT_NAMES = ["Seg1 Company", "Seg2 LOB", "Seg3 Account", "Seg4 RL", "Seg5 Center",
                         "Seg6 Client", "Seg7 IC", "Seg8 Location", "Seg9 Project", "Seg10 Spare"];

  // ==========================================================
  // Text repair and normalization
  // ==========================================================
  const CP1252_REVERSE = {
    "\u20AC": 0x80, "\u201A": 0x82, "\u0192": 0x83, "\u201E": 0x84, "\u2026": 0x85, "\u2020": 0x86,
    "\u2021": 0x87, "\u02C6": 0x88, "\u2030": 0x89, "\u0160": 0x8A, "\u2039": 0x8B, "\u0152": 0x8C,
    "\u017D": 0x8E, "\u2018": 0x91, "\u2019": 0x92, "\u201C": 0x93, "\u201D": 0x94, "\u2022": 0x95,
    "\u2013": 0x96, "\u2014": 0x97, "\u02DC": 0x98, "\u2122": 0x99, "\u0161": 0x9A, "\u203A": 0x9B,
    "\u0153": 0x9C, "\u017E": 0x9E, "\u0178": 0x9F
  };
  function repairOnce(s) {
    const bytes = [];
    for (const ch of s) {
      const code = ch.codePointAt(0);
      if (code < 0x100) bytes.push(code);
      else if (CP1252_REVERSE[ch] !== undefined) bytes.push(CP1252_REVERSE[ch]);
      else return null;
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
    } catch (_) {
      return null;
    }
  }
  function repairMojibake(text) {
    let s = String(text ?? "");
    for (let i = 0; i < 2 && /[\u00C2\u00C3][\u0080-\u00BF\u0152-\u2122]/.test(s); i++) {
      const fixed = repairOnce(s);
      if (!fixed || fixed === s) break;
      s = fixed;
    }
    return s;
  }

  const stopSet = () => new Set(POSTING_RECOMMENDER_CONFIG.stopWords);

  function normalizeDescription(text) {
    return repairMojibake(text)
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/\uFFFD/g, " ")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function extractComparableTokens(text, stops = stopSet()) {
    const minLen = POSTING_RECOMMENDER_CONFIG.minWordLength;
    const out = new Set();
    normalizeDescription(text).split(" ").forEach(w => {
      if (!w) return;
      if (/\d/.test(w) || (w.length >= minLen && !stops.has(w))) out.add(w);
    });
    return out;
  }

  const str = v => (v === null || v === undefined) ? "" : String(v).trim();
  const upper = v => str(v).toUpperCase();
  const toNumber = v => typeof v === "number" ? v : parseFloat(str(v).replace(/\s/g, "").replace(",", "."));

  // ==========================================================
  // History
  // ==========================================================
  const historyCache = new WeakMap();

  function historyRowInfo(row) {
    let info = historyCache.get(row);
    if (!info) {
      info = {
        norm: normalizeDescription(row["Description"]),
        tokens: extractComparableTokens(row["Description"]),
        block: [str(row["Segment2"]), str(row["GL Account Nr"]), str(row["Segment4"]), str(row["Segment5"])],
        seg6: upper(row["Customer"])
      };
      historyCache.set(row, info);
    }
    return info;
  }

  function isUsableHistoryRow(r) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const gl = str(r["GL Account Nr"]);
    return cfg.historyAccountPrefixes.some(p => gl.startsWith(p)) &&
      !cfg.historyExcludedSeg2.includes(str(r["Segment2"]));
  }

  function filterHistoryForContext(history, supplierName, companyId) {
    const name = str(supplierName).toLowerCase();
    const co = upper(companyId);
    return (history || []).filter(r =>
      str(r["Source Contact Name"]).toLowerCase() === name &&
      upper(r["Company"]) === co &&
      toNumber(r["SumOfAmount"]) > 0 &&
      isUsableHistoryRow(r)
    );
  }

  function buildIdf(pool) {
    const df = new Map();
    pool.forEach(r => historyRowInfo(r).tokens.forEach(t => df.set(t, (df.get(t) || 0) + 1)));
    const n = pool.length;
    return t => Math.log((n + 1) / ((df.get(t) || 0) + 1)) + 1;
  }

  function descriptionSimilarity(qNorm, qTokens, rInfo, idf) {
    if (qNorm && qNorm === rInfo.norm) return 1;
    let inter = 0, uni = 0;
    const all = new Set([...qTokens, ...rInfo.tokens]);
    all.forEach(t => {
      const w = idf(t);
      uni += w;
      if (qTokens.has(t) && rInfo.tokens.has(t)) inter += w;
    });
    return uni ? inter / uni : 0;
  }

  function scoreHistoryMatches(itemDescriptions, pool, idf) {
    const queries = itemDescriptions.map(d => ({ norm: normalizeDescription(d), tokens: extractComparableTokens(d) }));
    const minSim = POSTING_RECOMMENDER_CONFIG.minHistorySimilarity;
    const matches = [];
    pool.forEach(row => {
      const info = historyRowInfo(row);
      let best = 0;
      queries.forEach(q => { best = Math.max(best, descriptionSimilarity(q.norm, q.tokens, info, idf)); });
      if (best >= minSim) matches.push({ row, info, sim: best });
    });
    return matches.sort((a, b) => b.sim - a.sim);
  }

  // ==========================================================
  // Manual
  // ==========================================================
  function isPlaceholder(v) {
    const u = upper(v);
    return !u || POSTING_RECOMMENDER_CONFIG.manualPlaceholders.includes(u);
  }

  function matchManualRules(itemDescriptions, manualArray) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const itemTokens = new Set();
    const itemNorms = itemDescriptions.map(normalizeDescription);
    itemDescriptions.forEach(d => extractComparableTokens(d).forEach(t => itemTokens.add(t)));

    const out = [];
    (manualArray || []).forEach(m => {
      if (cfg.manualExcludedOperationTypes.test(str(m.OperationType))) return;
      const block = [m.ManualLOB, m.ManualAccount, m.ManualRL, m.ManualCenter].map(str);
      if (block.some(v => !/^\d+$/.test(v))) return;
      const label = m["ManualRC/NRC"];
      const labelNorm = normalizeDescription(label);
      const labelTokens = extractComparableTokens(label);
      if (!labelTokens.size) return;
      let coverage;
      if (itemNorms.includes(labelNorm)) coverage = 1;
      else {
        let hit = 0;
        labelTokens.forEach(t => { if (itemTokens.has(t)) hit++; });
        coverage = hit / labelTokens.size;
      }
      if (coverage >= cfg.minManualCoverage) {
        out.push({
          manual: m, label: str(label), coverage, block,
          seg6: isPlaceholder(m.ManualClient) ? null : upper(m.ManualClient)
        });
      }
    });
    return out.sort((a, b) => b.coverage - a.coverage);
  }

  // ==========================================================
  // PO
  // ==========================================================
  function parsePODistribution(raw) {
    const s = str(raw).replace(/^'+|'+$/g, "").trim();
    if (!s) return null;
    const parts = s.split(".").map(p => p.trim());
    return parts.length === 10 && parts.every(p => p !== "") ? parts : null;
  }

  function groupPOLines(poRows) {
    const groups = new Map();
    (poRows || []).forEach(r => {
      const parts = parsePODistribution(r["DistributionDetails"]);
      const key = parts ? parts.join(".") : "__INVALID__" + str(r["DistributionDetails"]);
      if (!groups.has(key)) groups.set(key, { key, poSegments: parts, rows: [] });
      groups.get(key).rows.push(r);
    });
    return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length);
  }

  // ==========================================================
  // SOP validation of a full 10-segment combination
  // ==========================================================
  function validateAgainstSOP(seg) {
    const reasons = [];
    const s2 = seg[1], s4 = seg[3], s5 = seg[4], s6 = upper(seg[5]), s8 = upper(seg[7]);

    const cc = SOP_RULES.seg6CostCenter[s6];
    if (cc && !cc.includes(s5)) reasons.push(`Seg6 ${s6} requires Seg5 ${cc.join("/")}`);

    SOP_RULES.seg5Accounts.forEach(rule => {
      if (rule.seg5 !== s5) return;
      if (rule.onlyCustomer && rule.onlyCustomer !== s6) return;
      if (rule.exceptCustomers && rule.exceptCustomers.includes(s6)) return;
      if (!rule.seg4.includes(s4)) reasons.push(`Seg4 ${s4} not allowed with Seg5 ${s5}${rule.onlyCustomer ? " / " + rule.onlyCustomer : ""}`);
    });

    const strict = SOP_RULES.strictMultiSegment[s6];
    if (strict) {
      if (s2 !== strict.seg2) reasons.push(`${s6} requires Seg2 ${strict.seg2}`);
      if (s8 !== strict.seg8) reasons.push(`${s6} requires Seg8 ${strict.seg8}`);
    }
    const req2 = SOP_RULES.seg5RequiresSeg2[s5];
    if (req2 && s2 !== req2) reasons.push(`Seg5 ${s5} requires Seg2 ${req2}`);
    return reasons;
  }

  // ==========================================================
  // Context detection
  // ==========================================================
  function supplierTypeList(supplier) {
    return str(supplier?.SupplierType).split(/[;,]/).map(t => t.trim()).filter(Boolean);
  }

  function isMaintenanceFullService(block, manualMatches) {
    const byLabel = manualMatches.some(m => POSTING_RECOMMENDER_CONFIG.maintenanceLabelPatterns.some(p => p.test(m.label)));
    const bySegments = block[0] === "111" && block[3] === "20200";
    return byLabel || bySegments;
  }

  function isDamageRepair(manualMatches) {
    return manualMatches.some(m => POSTING_RECOMMENDER_CONFIG.damageLabelPatterns.some(p => p.test(m.label)));
  }

  // Consumables_PO + "Pass On Customer" filled on the PO.
  // Material type from PO Seg4: packing (609007/601101) or small materials (any other).
  // Packing → 609007, or 601101 for DELONGHI / KITCHENA. Small materials → 607598.
  function getPassOnCustomerRule(supplier, rows, seg6, poSeg4) {
    const rule = POSTING_RECOMMENDER_CONFIG.passOnCustomerRule;
    if (!rule || !rule.enabled) return null;
    const types = supplierTypeList(supplier).map(t => t.toLowerCase());
    if (!rule.supplierTypes.some(t => types.includes(t.toLowerCase()))) return null;

    const passOn = [...new Set((rows || []).map(r => upper(r["Pass On Customer"]))
      .filter(v => v && v !== "NULL"))];
    if (!passOn.length) return null;

    const special = rule.specialCustomers.map(upper);
    const isSpecial = special.includes(upper(seg6)) ||
      passOn.some(p => special.some(s => p === s || p.includes(s)));
    const packing = rule.packingSeg4.includes(str(poSeg4));
    const allowed = packing
      ? [isSpecial ? rule.packingSpecialSeg4 : rule.packingDefaultSeg4]
      : [rule.smallMaterialsSeg4];
    return {
      passOn,
      special: isSpecial,
      materialType: packing ? "packing material" : "small materials",
      allowedSeg4: allowed
    };
  }

  // ==========================================================
  // Voting and ranking (Seg2–Seg5 evaluated as one dependent block)
  // ==========================================================
  function calculateCandidateEvidence(poBlock, historyMatches, manualMatches) {
    const w = POSTING_RECOMMENDER_CONFIG.weights;
    const cands = new Map();
    const get = block => {
      const k = block.join(".");
      if (!cands.has(k)) cands.set(k, { block, key: k, votes: 0, historyRows: [], manualRules: [], fromPO: false });
      return cands.get(k);
    };
    historyMatches.forEach(m => { const c = get(m.info.block); c.votes += m.sim * w.history; c.historyRows.push(m); });
    manualMatches.forEach(m => { const c = get(m.block); c.votes += m.coverage * w.manual; c.manualRules.push(m); });
    if (poBlock) { const c = get(poBlock); c.votes += w.po; c.fromPO = true; }
    return [...cands.values()];
  }

  function classifyConfidence(confidence, support) {
    for (const lvl of POSTING_RECOMMENDER_CONFIG.levels) {
      if (confidence >= lvl.min && support >= lvl.minSupport) return lvl.name;
    }
    return POSTING_RECOMMENDER_CONFIG.insufficientLabel;
  }

  function rankSegmentCombinations(candidates) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const total = candidates.reduce((s, c) => s + c.votes, 0) || 1;
    candidates.forEach(c => {
      c.support = c.historyRows.length + c.manualRules.length;
      c.share = c.votes / total;
      c.strength = Math.min(1, c.support / cfg.minSupportRows);
      c.confidence = Math.max(0, Math.min(1, c.share * c.strength));
    });
    return candidates.sort((a, b) => b.confidence - a.confidence || b.votes - a.votes);
  }

  // ==========================================================
  // Compose the full 10-segment combination for a candidate block (PO engine)
  // ==========================================================
  function composeCombination(block, ctx) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const po = ctx.poSegments || [];
    const notes = [];

    const seg1 = upper(ctx.company?.CompanyID);
    const maintenance = isMaintenanceFullService(block, ctx.manualMatches);
    const mRule = cfg.maintenanceRule;
    const applyMaintenance = maintenance && mRule && mRule.enabled;

    let seg6 = ctx.seg6;
    const companyLoc = str(ctx.company?.CompanyLocation);
    let seg8;
    if (applyMaintenance) {
      // Business rule: Maintenance / Full-service → Seg6 99999999, Seg8 BE94010.
      seg6 = mRule.seg6;
      seg8 = mRule.seg8;
    } else {
      const seg8Exception = cfg.seg8KeepPoCustomers.includes(seg6);
      seg8 = seg8Exception ? (po[7] || companyLoc) : (companyLoc || po[7] || "");
    }
    const seg7 = po[6] || cfg.defaults.seg7;
    const seg9 = po[8] || cfg.defaults.seg9;
    const seg10 = po[9] || cfg.defaults.seg10;

    if (block[0] !== cfg.defaults.seg2 && !maintenance && !cfg.seg2ExceptionCustomers.includes(seg6)) {
      notes.push(`Seg2 ${block[0]} is not the usual ${cfg.defaults.seg2} and no Maintenance/Full Service, BOERENTO, HELIPORT or OOKTN context was detected.`);
    }
    return { segments: [seg1, ...block, seg6, seg7, seg8, seg9, seg10], maintenance: applyMaintenance || maintenance, maintenanceApplied: !!applyMaintenance, notes };
  }

  // ==========================================================
  // Per-group evaluation (PO engine)
  // ==========================================================
  function evaluatePOCombination(group, ctx) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const warnings = [], notes = [];
    const po = group.poSegments;
    const itemDescriptions = [...new Set(group.rows.map(r => repairMojibake(str(r["Item Description"]))).filter(Boolean))];

    if (!po) warnings.push("PO Distribution Details are missing or incomplete (expected 10 segments).");
    if (!itemDescriptions.length) warnings.push("PO Item Description is empty — no text evidence available.");

    let seg6 = upper(po?.[5]);
    if (!seg6) {
      const poCustomer = group.rows.map(r => upper(r["Customer"])).find(v => v && v !== "NULL");
      if (poCustomer) { seg6 = poCustomer; notes.push(`Seg6 taken from the PO Customer column (${poCustomer}).`); }
      else warnings.push("Seg6 (Client) could not be determined from the PO — check PO Header Description and Ship To Location.");
    }

    const historyMatches = scoreHistoryMatches(itemDescriptions, ctx.historyPool, ctx.idf);
    const manualMatches = matchManualRules(itemDescriptions, ctx.manualArray);
    const poBlock = po ? po.slice(1, 5) : null;

    const passOnRule = getPassOnCustomerRule(ctx.supplier, group.rows, seg6, po ? po[3] : "");
    let candidates = calculateCandidateEvidence(poBlock, historyMatches, manualMatches);
    const ruleRejected = [];
    if (passOnRule) {
      notes.push(`Pass On Customer (${passOnRule.passOn.join(", ")}) on a Consumables_PO invoice, ${passOnRule.materialType} (from PO Seg4) → Seg4 must be ${passOnRule.allowedSeg4.join(" or ")}` +
        (passOnRule.special && passOnRule.materialType === "packing material" ? " (DELONGHI / KITCHENA)." : "."));
      candidates = candidates.filter(c => {
        if (passOnRule.allowedSeg4.includes(c.block[2])) return true;
        ruleRejected.push(c);
        return false;
      });
      if (!candidates.length && poBlock) {
        passOnRule.allowedSeg4.forEach(seg4 => {
          const block = [poBlock[0], poBlock[1], seg4, poBlock[3]];
          candidates.push({ block, key: block.join("."), votes: 0, historyRows: [], manualRules: [], fromPO: false, ruleDerived: true });
        });
      }
      if (po && !passOnRule.allowedSeg4.includes(po[3])) {
        warnings.push(`PO Seg4 ${po[3]} does not follow the Pass On Customer rule (expected ${passOnRule.allowedSeg4.join(" or ")}).`);
      }
    }

    const ranked = rankSegmentCombinations(candidates);
    rankSegmentCombinations(ruleRejected);
    const cctx = { company: ctx.company, poSegments: po, seg6, manualMatches };

    const valid = [], rejected = [];
    ranked.forEach(c => {
      const comp = composeCombination(c.block, cctx);
      const reasons = validateAgainstSOP(comp.segments);
      const entry = Object.assign(c, { combination: comp.segments, composeNotes: comp.notes, maintenance: comp.maintenance, maintenanceApplied: comp.maintenanceApplied, sopReasons: reasons });
      (reasons.length ? rejected : valid).push(entry);
    });
    ruleRejected.forEach(c => {
      const comp = composeCombination(c.block, cctx);
      const reasons = [`Pass On Customer rule: Seg4 must be ${passOnRule.allowedSeg4.join(" or ")}`]
        .concat(validateAgainstSOP(comp.segments));
      rejected.push(Object.assign(c, { combination: comp.segments, composeNotes: comp.notes, maintenance: comp.maintenance, sopReasons: reasons }));
    });

    const top = valid[0] || null;
    let level = top ? classifyConfidence(top.confidence, top.support) : cfg.insufficientLabel;
    if (top && top.ruleDerived) {
      level = cfg.ruleBasedLabel;
      if (valid.length > 1) warnings.push(`Seg4 ${passOnRule.allowedSeg4.join(" / ")} — no History support; choose the correct one.`);
    } else if (top && valid[1] && (top.confidence - valid[1].confidence) < cfg.closeCallMargin &&
        level !== cfg.insufficientLabel && level !== "Low") {
      level = "Low";
      warnings.push("Two or more combinations have similar support — review the alternatives.");
    }

    const poCand = ranked.concat(ruleRejected).find(c => c.fromPO);
    if (poCand) {
      const sopOnly = validateAgainstSOP(poCand.combination);
      if (sopOnly.length) warnings.push(`The current PO combination violates the SOP validation table: ${sopOnly.join("; ")}.`);
    }
    if (po && upper(po[0]) !== upper(ctx.company?.CompanyID)) {
      warnings.push(`PO Seg1 (${po[0]}) differs from the detected company (${ctx.company?.CompanyID}).`);
    }
    if (po && po[6] !== cfg.defaults.seg7) notes.push(`Seg7 ${po[6]} is not ${cfg.defaults.seg7} — this case is not covered by the engine; PO value kept.`);
    if (po && po[9] !== cfg.defaults.seg10) notes.push(`Seg10 ${po[9]} is not ${cfg.defaults.seg10} — this case is not covered by the engine; PO value kept.`);

    if (top) {
      if (top.maintenanceApplied) {
        notes.push(`Maintenance / Full-service rule: Seg6 = ${cfg.maintenanceRule.seg6}, Seg8 = ${cfg.maintenanceRule.seg8}.`);
      }
      const fleetContext = top.maintenance || isDamageRepair(manualMatches) ||
        supplierTypeList(ctx.supplier).some(t => cfg.fleetSupplierTypes.includes(t));
      const seg9 = top.combination[8];
      if (fleetContext && seg9 === cfg.defaults.seg9) {
        warnings.push("Seg9 must contain the equipment fleet number for Maintenance/Full Service, Damage repair and CarRepair_PO invoices — PO has the default value.");
      } else if (!fleetContext && seg9 !== cfg.defaults.seg9) {
        warnings.push(`Seg9 is ${seg9} (not the default ${cfg.defaults.seg9}). If this is a project, the workflow says the invoice must NOT be posted.`);
      }
      top.composeNotes.forEach(n => notes.push(n));

      if (seg6 && !top.maintenanceApplied && top.historyRows.length >= cfg.minSupportRows) {
        const counts = new Map();
        top.historyRows.forEach(m => counts.set(m.info.seg6, (counts.get(m.info.seg6) || 0) + m.sim));
        const total = [...counts.values()].reduce((a, b) => a + b, 0);
        const [bestSeg6, bestVal] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
        if (bestSeg6 !== seg6 && bestVal / total >= 0.5) {
          notes.push(`Seg6: History for similar items mostly uses ${bestSeg6}; PO value ${seg6} kept.`);
        }
      }
    }
    if (!historyMatches.length && !manualMatches.length) {
      warnings.push("No sufficiently similar History or Manual entry found for the Item Description.");
    }

    const changed = top && po ? top.combination.map((v, i) => upper(v) !== upper(po[i]) ? i : -1).filter(i => i >= 0) : [];

    return {
      poLines: group.rows.length,
      poNumbers: [...new Set(group.rows.map(r => str(r["PO Number"])))],
      itemDescriptions,
      poCombination: po,
      passOnRule: passOnRule ? { passOn: passOnRule.passOn, allowedSeg4: passOnRule.allowedSeg4, materialType: passOnRule.materialType } : null,
      recommended: top ? {
        combination: top.combination,
        confidence: top.confidence,
        level,
        changed,
        support: top.support,
        historySupport: top.historyRows.length,
        historyMatched: historyMatches.length,
        manualLabels: top.manualRules.map(m => m.label),
        bestMatch: top.historyRows[0] ? { description: repairMojibake(str(top.historyRows[0].row["Description"])), similarity: top.historyRows[0].sim } : null,
        fromPO: top.fromPO,
        ruleDerived: !!top.ruleDerived,
        maintenanceApplied: !!top.maintenanceApplied
      } : null,
      alternatives: valid.slice(1, 1 + cfg.maxAlternatives).map(c => ({
        combination: c.combination, confidence: c.confidence, support: c.support, fromPO: c.fromPO, ruleDerived: !!c.ruleDerived
      })),
      rejected: rejected.map(c => ({ combination: c.combination, reasons: c.sopReasons, support: c.support, fromPO: c.fromPO })),
      warnings, notes
    };
  }

  function recommendForPO({ company, supplier, poRows, history, manualArray }) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    if (!Array.isArray(poRows) || !poRows.length) return { status: "skipped", reason: "No PO lines found for this invoice." };

    const historyPool = filterHistoryForContext(history, supplier?.["Supplier Name"], company.CompanyID);
    const idf = buildIdf(historyPool);
    const groups = groupPOLines(poRows);
    const ctx = { company, supplier, historyPool, idf, manualArray };

    return {
      status: "ok",
      mode: "PO",
      historyRows: historyPool.length,
      totalGroups: groups.length,
      groups: groups.slice(0, cfg.maxGroups).map(g => evaluatePOCombination(g, ctx))
    };
  }

  // ==========================================================
  // NPO — shared helpers
  // ==========================================================
  const normUpper = v => repairMojibake(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim();

  // Seg6 from Approver.Client: text outside brackets, uppercase, max 8 characters.
  function approverSeg6(clientName) {
    return upper(str(clientName).replace(/\([^)]*\)/g, "")).replace(/[^A-Z0-9]/g, "").slice(0, 8);
  }

  // Approver.Segments: a full 10-segment string, or "Client: X; Project: Y" overrides.
  function parseApproverSegments(raw) {
    const s = str(raw);
    if (!s) return null;
    const parts = s.split(".").map(p => p.trim());
    if (parts.length === 10 && parts.every(Boolean)) return { full: parts };
    const client = s.match(/Client\s*:\s*([A-Za-z0-9]+)/i);
    const project = s.match(/Project\s*:\s*([A-Za-z0-9]+)/i);
    if (client || project) return { seg6: client ? upper(client[1]) : null, seg9: project ? upper(project[1]) : null };
    return null;
  }

  function isCreditNoteText(text) {
    return /credit\s*memo|credit\s*note|creditnota|credit\s*nota|krediet\s*nota/i.test(str(text));
  }

  // Best-effort VAT summary (Peppol layout: "VAT Summary Rate Taxable 0.0% 21.0% 604,00 3,00 Tax ...").
  function parseVatSummary(text) {
    const m = str(text).match(/VAT\s+Summary\s+Rate\s+Taxable\s+([\s\S]{0,200}?)\s+Tax\b/i);
    if (!m) return null;
    const block = m[1];
    const rates = (block.match(/\d+(?:[.,]\d+)?\s*%/g) || []).map(r => r.replace(/\s/g, ""));
    const rest = block.replace(/\d+(?:[.,]\d+)?\s*%/g, " ");
    const amounts = rest.match(/-?\d{1,3}(?:[.\s]\d{3})*,\d{2}/g) || [];
    if (!rates.length || rates.length !== amounts.length) return null;
    return rates.map((r, i) => ({ rate: r, taxable: amounts[i] }));
  }

  // Aliases per Approver client: base name + alphabetic Client Number entries.
  const GENERIC_CLIENT_NAMES = ["INITIAL", "EQUIPMENT", "ADMINISTRATIE", "POOL", "DECATHLON"];
  function buildClientAliases(approvers) {
    const out = [];
    (approvers || []).forEach(a => {
      const client = str(a.Client);
      if (!client) return;
      const base = normUpper(client.replace(/\([^)]*\)/g, ""));
      const names = new Set();
      if (base) names.add(base);
      const numbers = [];
      str(a["Client Number"]).split(/[;,:)(]/).map(x => x.trim()).filter(Boolean).forEach(code => {
        if (/[A-Za-z]/.test(code) && /^[A-Za-z' .\-]+$/.test(code) && code.replace(/[^A-Za-z]/g, "").length >= 3) {
          names.add(normUpper(code));
        } else {
          numbers.push(code);
        }
      });
      out.push({ approver: a, client, seg6: approverSeg6(client), names: [...names].filter(Boolean), numbers });
    });
    return out;
  }

  // alias matches the start of `text` (prefix allowed only for aliases of 6+ characters)
  function aliasAtStart(textUpper, alias) {
    if (!textUpper.startsWith(alias)) return false;
    if (alias.length >= 6) return true;
    const next = textUpper.charAt(alias.length);
    return !next || next === " ";
  }

  function aliasInText(textUpperNorm, alias) {
    if (GENERIC_CLIENT_NAMES.includes(alias) || alias.length < 4) return false;
    const re = alias.length >= 6
      ? new RegExp(`(?:^| )${alias.replace(/ /g, " ")}`)
      : new RegExp(`(?:^| )${alias}(?: |$)`);
    return re.test(textUpperNorm);
  }

  // ==========================================================
  // NPO — Transport_NPO
  // ==========================================================
  // Signals (strongest first):
  //   3 = "C/O <client>" in the address, or KTN C/O <client> on the lines
  //   2 = client name on the invoice / attachment, or client/debtor number (Approver.json)
  //   1 = number match that equals the supplier's own VAT number (supplier-level mapping)
  function detectTransportClients({ invoiceText, approvers, supplier, detectedClients }) {
    const text = str(invoiceText);
    const textNorm = normUpper(text);
    const aliases = buildClientAliases(approvers);
    const found = new Map();
    const add = (entry, score, signal) => {
      const key = entry.seg6;
      const cur = found.get(key) || { entry, score: 0, signals: [] };
      cur.score = Math.max(cur.score, score);
      if (!cur.signals.includes(signal)) cur.signals.push(signal);
      found.set(key, cur);
    };

    // 1) C/O captures
    const coRe = /\bC\s*\/\s*O\b\s*:?\s*([A-Za-z][A-Za-z0-9&'.\- ]{1,40})/gi;
    let m;
    while ((m = coRe.exec(text)) !== null) {
      const cap = normUpper(m[1]);
      aliases.forEach(a => a.names.forEach(n => { if (aliasAtStart(cap, n)) add(a, 3, `“C/O ${m[1].trim().split(/\s+/)[0]}”`); }));
    }

    // 2) Client names anywhere in the invoice text (incl. attachments)
    aliases.forEach(a => a.names.forEach(n => { if (aliasInText(textNorm, n)) add(a, 2, `name “${n}” in the invoice`); }));

    // 3) Client / debtor numbers
    const supplierVat = str(supplier?.VAT).replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    aliases.forEach(a => a.numbers.forEach(code => {
      if (code.length < 4 || !text.includes(code)) return;
      const codeNorm = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      const isSupplierVat = supplierVat && (supplierVat.includes(codeNorm) || codeNorm.includes(supplierVat));
      add(a, isSupplierVat ? 1 : 2, isSupplierVat ? `number ${code} (= supplier VAT — supplier-level mapping)` : `client/debtor number ${code}`);
    }));

    // 4) Clients already detected by script.js (kept only if still present in this invoice)
    (detectedClients || []).forEach(d => {
      const a = aliases.find(x => normUpper(x.client) === normUpper(d.client));
      if (!a) return;
      if (d.foundCode && !text.includes(d.foundCode)) return;
      if (!d.foundCode && !textNorm.includes(normUpper(d.client))) return;
      if (!found.has(a.seg6)) add(a, 2, `detected by the app (${d.from || "name"})`);
    });

    return [...found.values()].sort((x, y) => y.score - x.score);
  }

  function recommendTransportNPO({ company, supplier, invoiceText, approvers, detectedClients }) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const t = cfg.transportNPO;
    const d = cfg.defaults;
    const warnings = [], notes = [];
    const seg1 = upper(company.CompanyID);
    const loc = str(company.CompanyLocation);

    const clients = detectTransportClients({ invoiceText, approvers, supplier, detectedClients });
    const build = c => {
      const parsed = parseApproverSegments(c.entry.approver.Segments);
      let combo, basis;
      if (parsed && parsed.full) {
        combo = parsed.full.slice();
        combo[0] = seg1 || combo[0];
        basis = "predefined in Approver.json";
      } else {
        combo = [seg1, t.template.seg2, t.template.seg3, t.template.seg4, t.template.seg5,
                 (parsed && parsed.seg6) || c.entry.seg6, d.seg7, loc, (parsed && parsed.seg9) || d.seg9, d.seg10];
        basis = parsed ? "RC template + Approver.json overrides" : "RC template";
      }
      const levelByScore = { 3: "High", 2: "Medium", 1: "Low" };
      return {
        combination: combo,
        client: c.entry.client,
        level: levelByScore[c.score] || "Low",
        basis,
        signals: c.signals,
        sopReasons: validateAgainstSOP(combo)
      };
    };

    let candidates = clients.map(build);
    const valid = candidates.filter(c => !c.sopReasons.length);
    const rejected = candidates.filter(c => c.sopReasons.length);
    let top = valid[0] || null;

    if (top && valid[1] && clients[0].score === clients[1].score) {
      top.level = "Low";
      warnings.push(`Several clients found with the same strength (${valid.slice(0, 3).map(v => v.client).join(", ")}) — choose the correct client.`);
    }
    if (top && clients[0].score === 1) {
      warnings.push("The client was matched on the supplier's own VAT number — this maps the whole supplier to one client. Check the invoice.");
    }
    if (!top) {
      warnings.push("No client (Seg6) found on the invoice or its attachments — check the address (C/O), the lines, the CMR or attachments.");
      top = {
        combination: [seg1, t.template.seg2, t.template.seg3, t.template.seg4, t.template.seg5, "CLIENT?", d.seg7, loc, d.seg9, d.seg10],
        client: null, level: cfg.insufficientLabel, basis: "RC template", signals: [], sopReasons: []
      };
    }
    notes.push(t.nrcNote);
    const vat = parseVatSummary(invoiceText);
    notes.push(vat && vat.length > 1
      ? `Post one line per VAT rate with the same segments: ${vat.map(v => `${v.rate} on ${v.taxable}`).join(", ")}.`
      : "Post the whole invoice; use separate lines per VAT rate with the same segments.");
    if (isCreditNoteText(invoiceText)) notes.push("Credit note — post with the same segments as the original invoice.");

    return {
      status: "ok",
      mode: "Transport_NPO",
      recommended: top,
      alternatives: valid.slice(1, 1 + cfg.maxAlternatives),
      rejected,
      warnings, notes
    };
  }

  // ==========================================================
  // NPO — Travel_NPO
  // ==========================================================
  const PERSON_TITLES = ["MR", "MRS", "MS", "MISS", "DHR", "MEVR", "MME", "M"];

  function personTokens(name) {
    return normUpper(name).split(" ").filter(t => t && !PERSON_TITLES.includes(t));
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      let prev = dp[0]; dp[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const tmp = dp[j];
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return dp[b.length];
  }

  // Score = matched tokens; a token matches exactly or with 1 typo (tokens of 5+ letters).
  function nameMatchScore(invTokens, presTokens) {
    let matched = 0;
    const used = new Set();
    invTokens.forEach(t => {
      const idx = presTokens.findIndex((p, i) => !used.has(i) && (p === t || (t.length >= 5 && p.length >= 5 && levenshtein(p, t) <= 1)));
      if (idx >= 0) { used.add(idx); matched++; }
    });
    const needed = Math.min(invTokens.length, presTokens.length);
    return matched >= 2 && matched >= needed ? matched : 0;
  }

  function findPresEmployee(invoiceName, pres, presMatcher) {
    const inv = personTokens(invoiceName);
    const byEmp = new Map();
    (pres || []).forEach(r => {
      const score = nameMatchScore(inv, personTokens(r["Werknemer Naam + Voornaam"]));
      if (!score) return;
      const key = str(r["Werknemer Nr"]) || str(r["Werknemer Naam + Voornaam"]);
      const cur = byEmp.get(key) || { key, name: str(r["Werknemer Naam + Voornaam"]), score, rows: [] };
      cur.rows.push(r);
      byEmp.set(key, cur);
    });
    let list = [...byEmp.values()].sort((a, b) => b.score - a.score);
    if (!list.length && typeof presMatcher === "function") {
      try {
        const rows = presMatcher(invoiceName, pres) || [];
        rows.forEach(r => {
          const key = str(r["Werknemer Nr"]) || str(r["Werknemer Naam + Voornaam"]);
          const cur = byEmp.get(key) || { key, name: str(r["Werknemer Naam + Voornaam"]), score: 1, rows: [] };
          cur.rows.push(r);
          byEmp.set(key, cur);
        });
        list = [...byEmp.values()];
      } catch (_) { /* keep own result */ }
    }
    if (!list.length) return { employee: null, ambiguous: false };
    const top = list.filter(e => e.score === list[0].score);
    return { employee: top[0], ambiguous: top.length > 1, candidates: top.map(e => e.name) };
  }

  // Cost-centre shares of one employee (latest month in PRESfile), split by hours.
  function presClientShares(employee) {
    const months = [...new Set(employee.rows.map(r => str(r.Month)))].sort();
    const last = months[months.length - 1];
    const rows = employee.rows.filter(r => str(r.Month) === last);
    const byClient = new Map();
    rows.forEach(r => {
      const kp = str(r["_Kostenplaats"]);
      const client = upper(kp.includes("/") ? kp.split("/").pop() : kp);
      if (!client) return;
      byClient.set(client, (byClient.get(client) || 0) + (toNumber(r["Uren"]) || 0));
    });
    const total = [...byClient.values()].reduce((a, b) => a + b, 0);
    return { month: last, shares: [...byClient.entries()].map(([client, h]) => ({ client, hours: h, share: total ? h / total : 1 / byClient.size })) };
  }

  // Parses BTS-style invoice lines: Description … Reiziger: … Bestemming: … Name: [CODE]
  function parseTravelLines(invoiceText) {
    const text = str(invoiceText).replace(/\r\n/g, "\n");
    const re = /Description:\s*((?:(?!Name:|Description:)[\s\S]){0,400}?)Reiziger:\s*((?:(?!Name:)[\s\S]){1,200}?)\s*Bestemming:\s*((?:(?!Name:)[\s\S]){0,300}?)\s*Name:\s*(?:\[([A-Z]+)\])?/g;
    const lines = [];
    let m;
    while ((m = re.exec(text)) !== null) {
      const descr = m[1].replace(/\s+/g, " ").trim();
      const travellers = m[2].replace(/\s+/g, " ").trim().split(/\s*,\s*/).filter(Boolean);
      const destination = m[3].replace(/\s+/g, " ").split(/Hotel\s*:/i)[0].trim();
      const codeInDescr = (descr.match(/\[([A-Z]+)\]/) || [])[1];
      const code = m[4] || codeInDescr || "";
      const hotel = /^HTL/.test(code) || /^Hotel/i.test(descr);
      lines.push({ description: descr, travellers, destination, code, hotel });
    }
    const project = (text.match(/Project:\s*([A-Za-z0-9][A-Za-z0-9\-_/ ]{1,40}?)(?=\s*(?:Trip Purpose:|Name:|\n|$))/) || [])[1] || null;
    const purposes = [...text.matchAll(/Trip Purpose:\s*([\s\S]{1,80}?)(?=\s*(?:Name:|Project:|\n\n|$))/g)]
      .map(x => x[1].replace(/\s+/g, " ").trim()).filter(p => p && !/^n\/?a$/i.test(p));
    return { lines, project: project && !/^Contract/i.test(project) ? project.trim() : null, tripPurposes: [...new Set(purposes)] };
  }

  // Operation (client) named in Trip Purpose / Project text, e.g. "Start up VANTIVE" → VANTIVE.
  function detectOperation(texts, approvers) {
    const joined = normUpper(texts.filter(Boolean).join(" "));
    if (!joined) return null;
    const aliases = buildClientAliases(approvers);
    for (const a of aliases) {
      for (const n of a.names) {
        if (aliasInText(joined, n)) return a.seg6;
      }
    }
    return null;
  }

  function recommendTravelNPO({ company, invoiceText, pres, approvers, presMatcher }) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const tv = cfg.travelNPO;
    const d = cfg.defaults;
    const warnings = [], notes = [];
    const seg1 = upper(company.CompanyID);
    const loc = str(company.CompanyLocation);
    const companyPres = (pres || []).filter(r => !r.Entity || upper(r.Entity) === seg1);

    const parsed = parseTravelLines(invoiceText);
    if (!parsed.lines.length) {
      return { status: "skipped", reason: "No traveller lines (Reiziger / Bestemming) found on the invoice." };
    }
    const operation = detectOperation([parsed.project, ...parsed.tripPurposes], approvers);

    const rows = [];          // one row per invoice line × traveller × cost-centre share
    const personCache = new Map();

    parsed.lines.forEach((line, li) => {
      const seg4 = line.hotel ? tv.hotelSeg4 : tv.otherSeg4;
      const service = line.hotel ? "Hotel" : (/^CAR/.test(line.code) ? "Car" : (/^AT/.test(line.code) ? "Air" : (line.code || "Service")));
      const destUpper = normUpper(line.destination);
      const locRule = tv.locationRules.find(r => r.destinations.some(x => destUpper.includes(x)));
      const travellerShare = 1 / line.travellers.length;

      line.travellers.forEach(tName => {
        const displayName = personTokens(tName).join(" ");
        const push = (seg5, seg6, seg9, share, basis, level) => {
          const combo = [seg1, tv.seg2, tv.seg3, seg4, seg5, seg6, d.seg7, loc, seg9, d.seg10];
          rows.push({ line: li + 1, traveller: displayName, destination: line.destination, service, share: travellerShare * share,
                      combination: combo, basis, level, sopReasons: validateAgainstSOP(combo) });
        };

        if (locRule) {
          push(locRule.seg5, locRule.seg6, d.seg9, 1, `Location rule (${line.destination})`, "High");
          return;
        }
        let match = personCache.get(displayName);
        if (!match) { match = findPresEmployee(tName, companyPres, presMatcher); personCache.set(displayName, match); }

        if (!match.employee) {
          const seg9 = operation || tv.costThroughDefaultSeg9;
          push(tv.operationalSeg5, tv.unknownCostThroughSeg6, seg9, 1,
               `Not in PRESfile → cost-through? Seg9 ${operation ? "= operation from trip text" : "= COMPANY (operation not certain)"}`, "Low");
          return;
        }
        const { month, shares } = presClientShares(match.employee);
        const split = shares.length > 1;
        shares.forEach(s => {
          const client = s.client.slice(0, 8);
          let seg5, seg9 = d.seg9;
          if (tv.overheadClients[client]) seg5 = tv.overheadClients[client];
          else {
            seg5 = tv.operationalSeg5;
            if (client.startsWith(tv.costThroughPrefix)) seg9 = operation || tv.costThroughDefaultSeg9;
          }
          const basis = `PRES ${month}: ${match.employee.name}${split ? ` — ${client} ${Math.round(s.share * 100)}% of hours` : ""}`;
          push(seg5, client, seg9, s.share, basis, match.ambiguous ? "Low" : (split ? "Medium" : "High"));
        });
        if (match.ambiguous) warnings.push(`Traveller “${displayName}” matches several PRES employees (${match.candidates.join(", ")}) — check the cost centre.`);
      });
    });

    // Aggregate identical combinations
    const agg = new Map();
    rows.forEach(r => {
      const k = r.combination.join(".");
      const cur = agg.get(k) || { combination: r.combination, items: [], level: r.level, sopReasons: r.sopReasons };
      cur.items.push(r);
      const rank = { High: 3, Medium: 2, Low: 1 };
      if (rank[r.level] < rank[cur.level]) cur.level = r.level;
      agg.set(k, cur);
    });
    const combos = [...agg.values()];
    const valid = combos.filter(c => !c.sopReasons.length);
    const rejected = combos.filter(c => c.sopReasons.length);

    if (rows.some(r => r.combination[5] === tv.unknownCostThroughSeg6)) {
      warnings.push(`At least one traveller is not in PRESfile. If the cost is intercompany (cost-through), replace “${tv.unknownCostThroughSeg6}” with the CT entity (e.g. ${tv.knownCostThroughCodes.join(", ")}). Seg9 = the operation if certain, otherwise COMPANY.`);
    }
    if (parsed.project) notes.push(`Invoice mentions Project “${parsed.project}” — Seg9 stays ${d.seg9} unless the cost is cost-through.`);
    if (parsed.lines.some(l => l.travellers.length > 1)) notes.push("Shared lines (several travellers) are split equally between travellers, then by each traveller's PRES hours.");
    const vat = parseVatSummary(invoiceText);
    if (vat && vat.length > 1) notes.push(`Separate lines per VAT rate: ${vat.map(v => `${v.rate} on ${v.taxable}`).join(", ")} (fees at 21% keep the segments of their booking).`);
    if (isCreditNoteText(invoiceText)) notes.push("Credit note — post with the same segments as the original invoice.");

    return {
      status: "ok",
      mode: "Travel_NPO",
      lines: rows,
      combinations: valid,
      rejected,
      warnings: [...new Set(warnings)],
      notes
    };
  }

  // ==========================================================
  // Public entry point
  // ==========================================================
  function recommendPostingSegments(input) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const { company, supplier } = input || {};
    if (!cfg.enabled) return { status: "disabled" };
    if (!company?.CompanyID) return { status: "skipped", reason: "Company not detected." };
    const types = supplierTypeList(supplier);

    let result;
    if (types.some(t => t.endsWith(cfg.scope))) {
      result = recommendForPO(input);
    } else if (cfg.transportNPO.enabled && types.includes(cfg.transportNPO.supplierType)) {
      if (!str(input.invoiceText)) return { status: "skipped", reason: "Invoice text not available." };
      result = recommendTransportNPO(input);
    } else if (cfg.travelNPO.enabled && types.includes(cfg.travelNPO.supplierType)) {
      if (!str(input.invoiceText)) return { status: "skipped", reason: "Invoice text not available." };
      result = recommendTravelNPO(input);
    } else {
      return { status: "skipped", reason: `Supplier type ${supplier?.SupplierType || "?"} is not covered yet (covered: *_PO, Transport_NPO, Travel_NPO).` };
    }

    if (cfg.debug && typeof console !== "undefined" && result.status === "ok") {
      console.groupCollapsed(`🧮 Posting recommendation (${result.mode})`);
      if (result.mode === "PO") {
        console.log("History rows in context:", result.historyRows, "| PO combinations:", result.totalGroups);
        result.groups.forEach((g, i) => console.log(`Group ${i + 1}`, {
          po: g.poCombination?.join("."), recommended: g.recommended?.combination.join("."),
          confidence: g.recommended?.confidence, level: g.recommended?.level, rejected: g.rejected.length
        }));
      } else if (result.mode === "Transport_NPO") {
        console.log({ recommended: result.recommended?.combination.join("."), level: result.recommended?.level,
                      alternatives: result.alternatives.map(a => a.combination.join(".")) });
      } else {
        console.log({ combinations: result.combinations.map(c => `${c.combination.join(".")} (${c.level})`) });
      }
      console.groupEnd();
    }
    return result;
  }

  // ==========================================================
  // Rendering (inserted above the Manual table in #manualSugest)
  // ==========================================================
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const pct = v => `${Math.round((v || 0) * 100)}%`;
  const RULE_BADGE_STYLE = "background:#5b3cc4;";

  function renderCombination(seg, po, changed) {
    return `<span class="posting-rec-combo">${seg.map((v, i) => {
      const isChanged = changed && changed.includes(i);
      const title = `${SEGMENT_NAMES[i]}${isChanged && po ? " — PO: " + po[i] : ""}`;
      return `<span class="posting-rec-seg${isChanged ? " changed" : ""}" title="${esc(title)}">${esc(v)}</span>`;
    }).join('<span class="posting-rec-dot">.</span>')}</span>`;
  }

  function levelBadge(level) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    if (level === cfg.ruleBasedLabel) return `<span class="posting-rec-badge" style="${RULE_BADGE_STYLE}">${esc(level)}</span>`;
    const cls = level === cfg.insufficientLabel ? "level-insufficient" : "level-" + String(level).toLowerCase();
    return `<span class="posting-rec-badge ${cls}">${esc(level)}</span>`;
  }

  function renderMessages(warnings, notes) {
    let html = "";
    (warnings || []).forEach(w => { html += `<div class="posting-rec-warning">⚠️ ${esc(w)}</div>`; });
    (notes || []).forEach(n => { html += `<div class="posting-rec-note">ℹ️ ${esc(n)}</div>`; });
    return html;
  }

  const FOOTER = `<div class="posting-rec-footer">Decision support only. Levels are evidence scores, not calibrated probabilities. Confirm the final combination yourself.</div>`;

  function renderTransport(result) {
    const r = result.recommended;
    let html = `<div class="posting-rec-card"><div class="posting-rec-title">🧮 Recommended posting combination <span class="posting-rec-sub">Transport_NPO — decision support</span></div>`;
    html += `<div class="posting-rec-row"><span class="posting-rec-label">Recommended:</span> ${renderCombination(r.combination)}</div>`;
    html += `<div class="posting-rec-row"><span class="posting-rec-label">Client signal:</span> ${levelBadge(r.level)} ${r.client ? esc(r.client) : "<em>not found</em>"}</div>`;
    const ev = [`Basis: ${esc(r.basis)}`].concat((r.signals || []).map(esc));
    html += `<div class="posting-rec-row"><span class="posting-rec-label">Evidence:</span><ul class="posting-rec-list">${ev.map(e => `<li>${e}</li>`).join("")}</ul></div>`;
    if (result.alternatives.length) {
      html += `<div class="posting-rec-row"><span class="posting-rec-label">Alternatives:</span><ol class="posting-rec-list">${result.alternatives.map(a =>
        `<li>${renderCombination(a.combination)} — ${esc(a.client)} (${esc(a.level)})</li>`).join("")}</ol></div>`;
    }
    if (result.rejected.length) {
      html += `<details class="posting-rec-row"><summary>${result.rejected.length} candidate(s) rejected by accounting rules</summary><ul class="posting-rec-list">${result.rejected.map(x =>
        `<li>${renderCombination(x.combination)} — ${esc(x.sopReasons.join("; "))}</li>`).join("")}</ul></details>`;
    }
    html += renderMessages(result.warnings, result.notes);
    return html + FOOTER + `</div>`;
  }

  function renderTravel(result) {
    let html = `<div class="posting-rec-card"><div class="posting-rec-title">🧮 Recommended posting combinations <span class="posting-rec-sub">Travel_NPO — decision support, per traveller line</span></div>`;
    html += `<table class="posting-rec-table" style="border-collapse:collapse;width:100%;font-size:12px;margin:4px 0;">
      <thead><tr style="background:var(--surface-blue);">
        <th style="text-align:left;padding:3px 6px;">#</th><th style="text-align:left;padding:3px 6px;">Traveller</th>
        <th style="text-align:left;padding:3px 6px;">Service / destination</th><th style="text-align:left;padding:3px 6px;">Combination</th>
        <th style="text-align:right;padding:3px 6px;">Share of line</th><th style="text-align:left;padding:3px 6px;">Basis</th>
        <th style="text-align:left;padding:3px 6px;">Level</th></tr></thead><tbody>`;
    result.lines.forEach(r => {
      html += `<tr style="border-top:1px solid var(--line-soft);">
        <td style="padding:3px 6px;">${r.line}</td><td style="padding:3px 6px;">${esc(r.traveller)}</td>
        <td style="padding:3px 6px;">${esc(r.service)} — ${esc(r.destination)}</td>
        <td style="padding:3px 6px;">${renderCombination(r.combination)}${r.sopReasons.length ? ` <span class="posting-rec-warning" style="display:inline;">${esc(r.sopReasons.join("; "))}</span>` : ""}</td>
        <td style="padding:3px 6px;text-align:right;">${pct(r.share)}</td><td style="padding:3px 6px;">${esc(r.basis)}</td>
        <td style="padding:3px 6px;">${levelBadge(r.level)}</td></tr>`;
    });
    html += `</tbody></table>`;
    if (result.combinations.length) {
      html += `<div class="posting-rec-row"><span class="posting-rec-label">Distinct combinations:</span><ol class="posting-rec-list">${result.combinations.map(c =>
        `<li>${renderCombination(c.combination)} — ${c.items.length} line part(s) ${levelBadge(c.level)}</li>`).join("")}</ol></div>`;
    }
    html += renderMessages(result.warnings, result.notes);
    return html + FOOTER + `</div>`;
  }

  function renderPO(result) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const insufficient = cfg.insufficientLabel;
    let html = `<div class="posting-rec-card"><div class="posting-rec-title">🧮 Recommended posting combination <span class="posting-rec-sub">decision support — based on ${result.historyRows} History row(s) for this supplier/company</span></div>`;

    if (result.totalGroups > result.groups.length) {
      html += `<div class="posting-rec-note">ℹ️ ${result.totalGroups} distinct PO distributions found; only the ${result.groups.length} with most PO lines are evaluated.</div>`;
    }

    result.groups.forEach((g, gi) => {
      const r = g.recommended;
      html += `<div class="posting-rec-group">`;
      if (result.groups.length > 1) html += `<div class="posting-rec-group-title">PO distribution ${gi + 1} — ${g.poLines} line(s), ${esc(g.poNumbers.join(", "))}</div>`;
      html += `<div class="posting-rec-row"><span class="posting-rec-label">Item Description:</span> ${esc(g.itemDescriptions.slice(0, 3).join(" | "))}${g.itemDescriptions.length > 3 ? ` (+${g.itemDescriptions.length - 3} more)` : ""}</div>`;
      html += `<div class="posting-rec-row"><span class="posting-rec-label">Current PO:</span> ${g.poCombination ? renderCombination(g.poCombination) : "<em>not available</em>"}</div>`;

      if (!r || r.level === insufficient) {
        html += `<div class="posting-rec-row"><span class="posting-rec-badge level-insufficient">${esc(insufficient)}</span> No recommendation — evidence is too weak. Use the Manual table and History below.</div>`;
        if (r) html += `<div class="posting-rec-row posting-rec-muted">Best candidate for reference: ${renderCombination(r.combination, g.poCombination, r.changed)} (${pct(r.confidence)})</div>`;
      } else {
        html += `<div class="posting-rec-row"><span class="posting-rec-label">Recommended:</span> ${renderCombination(r.combination, g.poCombination, r.changed)}</div>`;
        if (r.level === cfg.ruleBasedLabel) {
          html += `<div class="posting-rec-row"><span class="posting-rec-label">Match confidence:</span> ${levelBadge(cfg.ruleBasedLabel)} derived from the Pass On Customer rule, no History support</div>`;
        } else {
          const lvlClass = "level-" + r.level.toLowerCase();
          html += `<div class="posting-rec-row"><span class="posting-rec-label">Match confidence:</span> <span class="posting-rec-badge ${lvlClass}">${pct(r.confidence)} — ${esc(r.level)}</span></div>`;
        }
        const diff = r.changed.length
          ? `Differs from the PO in ${r.changed.map(i => `${SEGMENT_NAMES[i]} (${esc(g.poCombination?.[i])} → ${esc(r.combination[i])})`).join(", ")}`
          : "Same as the current PO";
        html += `<div class="posting-rec-row"><span class="posting-rec-label">PO comparison:</span> ${diff}</div>`;
      }

      if (r) {
        const ev = [];
        if (g.passOnRule) ev.push(`Pass On Customer rule applied (${esc(g.passOnRule.materialType)}): Seg4 ${esc(g.passOnRule.allowedSeg4.join(" or "))}`);
        if (r.maintenanceApplied) ev.push(`Maintenance / Full-service rule: Seg6 ${esc(cfg.maintenanceRule.seg6)}, Seg8 ${esc(cfg.maintenanceRule.seg8)}`);
        ev.push(`${r.historySupport} of ${r.historyMatched} similar History row(s) support this Seg2–Seg5 block`);
        if (r.bestMatch) ev.push(`closest History description: “${esc(r.bestMatch.description)}” (similarity ${pct(r.bestMatch.similarity)})`);
        if (r.manualLabels.length) ev.push(`Manual match: ${r.manualLabels.map(esc).join("; ")}`);
        if (r.fromPO) ev.push("matches the current PO Seg2–Seg5");
        html += `<div class="posting-rec-row"><span class="posting-rec-label">Evidence:</span><ul class="posting-rec-list">${ev.map(e => `<li>${e}</li>`).join("")}</ul></div>`;
      }

      if (g.alternatives.length) {
        html += `<div class="posting-rec-row"><span class="posting-rec-label">Alternatives:</span><ol class="posting-rec-list">${g.alternatives.map(a =>
          `<li>${renderCombination(a.combination)} — ${a.ruleDerived ? esc(cfg.ruleBasedLabel) : pct(a.confidence)}${a.fromPO ? " (PO)" : ""}</li>`).join("")}</ol></div>`;
      }
      if (g.rejected.length) {
        html += `<details class="posting-rec-row"><summary>${g.rejected.length} candidate(s) rejected by accounting rules</summary><ul class="posting-rec-list">${g.rejected.slice(0, 5).map(x =>
          `<li>${renderCombination(x.combination)}${x.fromPO ? " (PO)" : ""} — ${esc(x.reasons.join("; "))}</li>`).join("")}</ul></details>`;
      }
      html += renderMessages(g.warnings, g.notes);
      html += `</div>`;
    });

    return html + FOOTER + `</div>`;
  }

  function renderPostingRecommendation(result) {
    if (!result || result.status === "disabled") return "";
    if (result.status !== "ok") {
      return `<div class="posting-rec-card posting-rec-muted">🧮 Posting recommendation not available: ${esc(result.reason || result.error || "")}</div>`;
    }
    if (result.mode === "Transport_NPO") return renderTransport(result);
    if (result.mode === "Travel_NPO") return renderTravel(result);
    return renderPO(result);
  }

  // ==========================================================
  // Back-test (console only, PO engine): leave-one-out on History.
  // Usage: PostingRecommender.backtest(SupplierHistory, "CLA")
  // ==========================================================
  function backtest(history, companyId, { maxPerSupplier = 150 } = {}) {
    const co = upper(companyId);
    const bySupplier = new Map();
    (history || []).forEach(r => {
      if (upper(r["Company"]) !== co || !(toNumber(r["SumOfAmount"]) > 0) || !isUsableHistoryRow(r)) return;
      const k = str(r["Source Contact Name"]).toLowerCase();
      if (!bySupplier.has(k)) bySupplier.set(k, []);
      bySupplier.get(k).push(r);
    });
    const stats = new Map();
    const add = (lvl, ok) => { const s = stats.get(lvl) || { level: lvl, n: 0, correct: 0 }; s.n++; if (ok) s.correct++; stats.set(lvl, s); };
    bySupplier.forEach(pool => {
      const step = Math.max(1, Math.floor(pool.length / maxPerSupplier));
      for (let i = 0; i < pool.length; i += step) {
        const test = pool[i];
        const rest = pool.filter((_, j) => j !== i);
        const idf = buildIdf(rest);
        const matches = scoreHistoryMatches([str(test["Description"])], rest, idf);
        const ranked = rankSegmentCombinations(calculateCandidateEvidence(null, matches, []));
        const top = ranked[0];
        const lvl = top ? classifyConfidence(top.confidence, top.support) : POSTING_RECOMMENDER_CONFIG.insufficientLabel;
        add(lvl, !!top && top.key === historyRowInfo(test).block.join("."));
      }
    });
    const rows = [...stats.values()].map(s => ({ ...s, accuracy: s.n ? +(s.correct / s.n).toFixed(3) : 0 }));
    const n = rows.reduce((a, s) => a + s.n, 0);
    rows.forEach(s => { s.share = +(s.n / n).toFixed(3); });
    if (typeof console !== "undefined" && console.table) console.table(rows);
    return rows;
  }

  global.POSTING_RECOMMENDER_CONFIG = POSTING_RECOMMENDER_CONFIG;
  global.PostingRecommender = {
    config: POSTING_RECOMMENDER_CONFIG,
    sopRules: SOP_RULES,
    normalizeDescription, extractComparableTokens, filterHistoryForContext,
    scoreHistoryMatches, matchManualRules, parsePODistribution, groupPOLines,
    validateAgainstSOP, calculateCandidateEvidence, rankSegmentCombinations,
    classifyConfidence, evaluatePOCombination, recommendPostingSegments,
    renderPostingRecommendation, backtest, setEnabled,
    repairMojibake, getPassOnCustomerRule,
    // NPO helpers
    detectTransportClients, recommendTransportNPO, recommendTravelNPO,
    parseTravelLines, findPresEmployee, presClientShares, parseVatSummary, approverSeg6
  };
})(typeof window !== "undefined" ? window : globalThis);
