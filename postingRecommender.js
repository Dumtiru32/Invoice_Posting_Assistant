// ============================================================
// postingRecommender.js
// Decision-support engine for the "Posting Segments" section.
//
// _PO suppliers   : recommends the most supported Seg2–Seg5 block for each
//                   distinct PO Distribution combination (History + Manual + PO),
//                   constrained by the SOP and business rules.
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
    damageLabelPatterns: [/DAMAGE/i],
    fleetSupplierTypes: ["CarRepair_PO"],

    // CarRepair_PO and car Capital Purchases (new car acquisition).
    //  - Fleet number (Seg9) is mandatory. Order: PO Seg9 → PO Header Description → PDF invoice.
    //    Format 77xxx-n… (e.g. 77103-1730); in Oracle WITHOUT hyphen (771031730).
    //    Several fleets in the PO Header Description → the one written on the invoice is used.
    //  - Manual rows whose client is a customer placeholder (e.g. "TerexCustomer"): Seg6 must be
    //    identified manually from the driver assigned to the car in the damage period.
    carRule: {
      enabled: true,
      supplierTypes: ["CarRepair_PO"],
      fleetPattern: /(?<![A-Z0-9])(77\d{3})\s*-\s*(\d{1,6})(?![0-9])/g,   // hyphenated form in free text
      compactPattern: /^77\d{4,11}$/,                                    // Oracle form (no hyphen)
      // Capital purchase = new car: text patterns, or PO GL starting with "2" together with a car context.
      capitalPatterns: [/AANKOOP\s+(?:NIEUWE?\s+)?(?:WAGEN|AUTO|VOERTUIG|BEDRIJFSWAGEN)/i, /NIEUWE\s+(?:WAGEN|AUTO)/i,
                        /\bNEW\s+(?:CAR|VEHICLE)\b/i, /ACHAT\s+(?:NOUVEAU\s+)?(?:VEHICULE|VOITURE)/i],
      capitalSeg3Prefixes: ["2"],
      customerPlaceholders: ["TEREXCUSTOMER", "CUSTOMER", "[CUSTOMER]"],
      // Car repair / periodic maintenance (not capital purchases): default segments are not allowed.
      // Seg8 = Company.CompanyLocation; Seg6 default (99999999 / empty) → Manual client (e.g. POOL) or CUSTOMER?.
      defaultSeg6: ["", "99999999", "NULL"],
      defaultSeg8: ["AA99999"],
      missingLocation: "LOC?",
      // Capital purchase (new car): Seg8 (Location) as in the Manual table (ManualLocatiion), default AA99999.
      capitalSeg8: "AA99999",
      missingFleet: "FLEET?",
      missingCustomer: "CUSTOMER?"
    },

    // Maintenance_PO — equipment rules (SOP 3.0 §5, confirmed by business).
    // The category is detected from the PO Item Description and is a HARD rule:
    // History/Manual candidates with another Seg2–Seg5 block are rejected
    // (History may still contain the old Seg5 before the rule change).
    equipmentRules: {
      enabled: true,
      supplierTypes: ["Maintenance_PO"],
      allowedSeg3: ["6121030", "6121040"],    // SOP matrix: 6121030 / 6121040
      defaultSeg3: "6121030",
      maintenance: {                          // Maintenance & Repair
        label: "Maintenance & Repair",
        patterns: [/MAINTENANCE\s*(?:&|AND|\+)\s*REPAIR/i],
        seg2: "111", seg4: "603201", seg5: "20200",
        seg6: "99999999", seg8: "BE94010"
      },
      fullService: {                          // Full Service (confirmed: Seg4 603203, SOP matrix + Manual 28/29)
        label: "Full Service",
        patterns: [/FULL\s*SERVICE/i],
        seg2: "111", seg4: "603203", seg5: "20200",
        seg6: "99999999", seg8: "BE94010"
      },
      damage: {                               // Damage Repair
        label: "Damage Repair",
        patterns: [/DAMAGE\s*REPAIR/i, /\bDAMAGE\s+(?:TRUCK|TERMINAL|EQUIPMENT|FORKLIFT|ORDERPICKER|REACHTRUCK)/i],
        seg2: "141", seg4: "603603", seg5: "12001"
        // Seg6 = customer of the fleet equipment, Seg8 = Company.CompanyLocation
      },
      // Descriptions that follow other Manual rows (not the equipment templates).
      exclusions: [/TRACTION\s+BATTERY\s*-\s*LOGGERS/i, /TRACTION\s+BATTERY\s+ELECTRICAL/i,
                   /DAMAGE\s+REPAIR\s+TRACTION\s+BATTERY/i],
      nonCustomerSeg6: ["", "99999999", "99999998", "POOL", "COMPANY", "NULL"],
      missingFleet: "FLEET?",
      missingCustomer: "CUSTOMER?"
    },

    // Consumables_PO + PO "Pass On Customer" filled → Seg3/Seg4 restricted (business rule + SOP).
    // Material type is taken from the PO Seg4.
    passOnCustomerRule: {
      enabled: true,
      supplierTypes: ["Consumables_PO"],
      packingSeg4: ["609007", "601101"],             // PO Seg4 in this list → packing material
      packingSeg3: "6100000",                        // SOP: 609007/601101 only with GL 6100000
      packingDefaultSeg4: "609007",
      specialCustomers: ["DELONGHI", "KITCHENA"],     // packing for these customers → 601101
      packingSpecialSeg4: "601101",
      smallMaterialsSeg3: "6121130",                 // SOP: SmallMaterials_RC (default GL)
      smallMaterialsAllowedSeg3: ["6121130", "6151010"], // GLs posted with 607598 (Nov 2026 data); PO GL kept if listed
      smallMaterialsSeg4: "607598",
      // Material type: packing if PO GL is 6100000, PO Seg4 is 609007/601101, or most similar
      // History rows are on GL 6100000. Rule is NOT applied to catering GLs (coffee, cups…).
      excludedSeg3: ["6151160"],
      historyPackingShare: 0.5,
      // RC vs NRC is decided ONLY by the PO "Pass On Customer" field:
      //   filled (customer name, YES …)  → RC  : packing 609007 (601101 DELONGHI/KITCHENA), small materials 607598
      //   empty / NULL / NO              → NRC : packing 601101, small materials 607508
      notPassOnValues: ["NULL", "NO", "N/A", "NA", "NONE", "-"],
      nrcPackingSeg4: "601101",
      nrcSmallMaterialsSeg4: "607508",
      nrcSmallMaterialsSeg3: "6151020",           // used only when the PO GL is the packing GL 6100000
      // PO Seg4 values that already say "small materials" — History may not turn them into packing.
      smallMaterialsPoSeg4: ["607508", "607598"]
    },

    // GL 6100000 (packing): Seg4 follows the customer — 601101 for DELONGHI / KITCHENA, 609007 otherwise.
    // Confirmed by Nov 2026 postings (30/30 DELONGHI/KITCHENA lines on 601101). Applies to all _PO types.
    packingCustomerRule: {
      enabled: true,
      seg3: "6100000",
      seg4: ["609007", "601101"],
      specialCustomers: ["DELONGHI", "KITCHENA"],
      specialSeg4: "601101",
      defaultSeg4: "609007"
    },

    // Building maintenance (confirmed): the PO Seg4 decides the cost type and Seg5.
    // One-time cost 603106 → 11001; damage 603602 → 12001. Not applied to projects (Seg9 ≠ default),
    // overhead/COMPANY/POOL/BOERENTO/HELIPORT clients or Seg2 ≠ 141.
    buildingCostRule: {
      enabled: true,
      seg4ToSeg5: { "603106": "11001", "603602": "12001" },
      excludedSeg6: ["COMPANY", "POOL", "BOERENTO", "HELIPORT", "OOKTN", "SALES", "SOLUTION", "BUOVH", "SYSTEMS", "OFFSHORE", "NONCOMPA", "VACANT"],
      seg2: "141"
    },

    // Description-driven GL (confirmed): inspections and rental of high workers / scissor lifts.
    descriptionAccountRules: [
      { name: "Inspection (keuring) rule", patterns: [/KEURING/i, /\bINSPECTIE\b/i], seg3: "6160090",
        onlyIfPoSeg4: ["603106", "603602"] },
      { name: "High-worker rental rule", patterns: [/HUUR[^A-Z]*(HOOG(TE)?WERKER|SCHAARLIFT)/i, /(HOOG(TE)?WERKER|SCHAARLIFT)[^A-Z]*HUUR/i],
        seg3: "6110100", seg4: "602209", seg5: "12001" }
    ],

    // Rental of equipment (SOP procedure, Dec 2026). Trigger: PO Item Description starts with "RENT".
    //   [CompanyID].141.6110040.602209.12001.[Customer].999.[CompanyLocation].[FleetNumber].99999
    // Fleet numbers: the INVOICE is decisive. Candidates from PO Seg9 (if not AA99999999/AA99999998)
    // and the PO Header Description are used only when they appear on the invoice; in addition the
    // invoice is scanned for every PoolEquipment "Label No" and for equipment numbers after labels
    // such as "Equip.Nr.". One set of entries is generated per fleet number found on the invoice.
    // Each fleet is looked up in PoolEquipment_qry.json ("Label No"); one entry per applicable row:
    //   Customer_Entity = CompanyID → Seg6 [Cost Center User], Seg9 [FleetNumber]
    //   Customer_Entity ≠ CompanyID → Seg6 "CT" + Customer_Entity, Seg9 [Cost Center User]
    // Description: Item Description [+ (FleetNumber) when CT] + rental period.
    rentalRule: {
      enabled: true,
      itemDescriptionPattern: /^\s*RENT/i,
      groupDescriptionPattern: /^\s*(?:RENT|HUUR)/i,        // additional indicator (PoolEquipment "Group Description")
      seg2: "141", seg3: "6110040", seg4: "602209", seg5: "12001",
      costThroughPrefix: "CT",
      fleetBrackets: ["(", ")"],
      // Labels on the invoice that precede an equipment / fleet number (leading zeros are ignored).
      equipmentNumberLabels: /(?:EQUIP(?:MENT)?\.?\s*N(?:R|O|UMMER|UMBER)|FLEET\s*N(?:R|O|UMBER)|VLOOT\s*N(?:R|UMMER)|TRUCK\s*N(?:R|O)|MACHINE\s*N(?:R|O)|TOESTEL\s*N(?:R|UMMER))\.?\s*[:#]?\s*/gi,
      // PoolEquipment labels that are purely numeric need at least this many digits to be matched
      // anywhere in the invoice text (short numbers collide with amounts, postcodes …).
      minNumericLabelLength: 6,
      // Invoice labels followed by two dates (rental-only fallback when the Multiperiod validation
      // finds no range, e.g. "Huurperiode : 05.11.2026 30.11.2026" without a dash).
      invoicePeriodLabels: /(?:HUURPERIODE|HUUR\s*PERIODE|RENTAL\s*PERIOD|RENT\s*PERIOD|PERIODE\s*DE\s*LOCATION|MIETZEITRAUM)/gi,
      // Header word that precedes the rental period when the Multiperiod validation finds nothing.
      periodKeyword: /\bRENTAL\b/i,
      // The existing High-worker rental rule (GL 6110100) keeps precedence when it matches.
      yieldToRules: ["High-worker rental rule"],
      missingFleet: "FLEET?",
      missingCustomer: "CUSTOMER?",
      missingPeriod: "[PERIOD?]"
    },

    // Overhead clients (confirmed): Seg6 → Seg5. COMPANY keeps the PO Seg5 (e.g. 19002 for team events).
    // Default-like values that are NOT allowed (SOP Step 2.4). They are replaced by the real
    // default and flagged. Patterns catch other look-alikes (e.g. 998, AA99997, AA99999996).
    forbiddenDefaultLike: {
      enabled: true,
      // Seg6: 99999998 (and other 9999999x look-alikes) is never recommended, even when on the PO.
      // 99999999 stays valid (equipment maintenance, capital purchases ...).
      seg6: { values: ["99999998"], pattern: /^9999999[0-8]$/ },
      seg7: { values: ["997"], pattern: /^99[0-8]$/ },
      seg8: { values: ["AA99998"], pattern: /^AA9999[0-8]$/ },
      seg9: { values: ["AA99999997", "AA99999998"], pattern: /^AA9999999[0-8]$/ }
    },

    // APALLOC rule (SOP Step 2.4 + RealEstatePool.json, latest month).
    // Triggered when PO Seg6 is APALLOC or the PO text mentions APALLOC.
    //  - WH with one customer      → Seg6 = that customer, Seg8 = Company.CompanyLocation (never APALLOC)
    //  - WH with several customers → Seg6 = APALLOC, Seg8 = RealEstateOracleSegment8_code of the WH
    apallocRule: {
      enabled: true,
      seg6: "APALLOC",
      seg8Pattern: /^BE12\d{3}$/,
      // Customer names in RealEstatePool that are not Oracle Seg6 codes.
      customerAliases: { "VAN AERDTSTRAAT (COMPANY)": "COMPANY", "REAL (FLOOR RENEWAL)": "REAL", "EQUIPMEN": "EQUIPMEN" },
      missingSeg8: "BE12???",
      missingWh: "WH?",
      // Seg6 values that mean "customer not known" on a PO → the engine looks for the warehouse.
      defaultSeg6: ["", "99999999", "99999998", "NULL"],
      // RealEstatePool covers the Antwerp (CLA) warehouses only.
      companies: ["CLA"],
      // PO fields searched for the warehouse (in this order).
      textFields: ["PO Header Description", "Ship To Location", "Item Description", "Comments", "PO Comments"],
      missingCustomer: "CUSTOMER?"
    },

    // Customers that must never be used for a supplier type (Seg6).
    forbiddenCustomers: [
      { seg6: "INTERIM", supplierTypes: ["TrainingPersonnel_PO"],
        message: "INTERIM is not allowed as customer (Seg6) for TrainingPersonnel_PO invoices. Do not post on INTERIM — use the breakdown attached to the PO to identify the proper customer." }
    ],
    forbiddenCustomerPlaceholder: "CUSTOMER?",

    overheadClientRule: {
      enabled: true,
      map: { SALES: "19003", SOLUTION: "19009", BUOVH: "19012", SYSTEMS: "19010", COMPANY: null },
      defaultSeg5Placeholders: ["99998", "99999"]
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
      seg9: "AA99999999",
      hotelSeg4: "607002",
      otherSeg4: "607001",
      overheadClients: {
        SALES: "19003", SOLUTION: "19009", BUOVH: "19012", COMPANY: "19002",
        SYSTEMS: "19010", OFFSHORE: "19014", NONCOMPA: "20408"
      },
      operationalSeg5: "12001",
      costThroughPrefix: "CT",
      costThroughDefaultSeg9: "COMPANY",
      unknownCostThroughSeg6: "CT?",
      knownCostThroughCodes: ["CTBAY", "CTPLC", "CTSMC", "CTGHD", "CTLVO", "CTALO", "CTSIM"],
      locationRules: [
        { destinations: ["DOUAI", "LILLE"], seg5: "12001", seg6: "CTSIM", seg9: "COMPANY"}
      ]
    },

    manualPlaceholders: ["EQUIPMENTFLEETNUMBER", "FLEET NUMBER", "WH LOCATION", "FIXED ASSETS",
                         "TEREXCUSTOMER", "ACC", "RL", "CTR", "LOB"],
    manualExcludedOperationTypes: /^all(_exp)?$|exp$/i,

    stopWords: ["the", "and", "for", "of", "to", "on", "at", "with", "per", "een", "het",
                "van", "voor", "met", "aan", "op", "in", "is", "en", "de", "des",
                "la", "le", "du", "un", "une", "et", "pour", "avec"],
    minWordLength: 3,

    debug: true
  };

  // ==========================================================
  // SOP_AP_PO_draft.docx — Segment validation rules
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
    // Seg5 20200 only with Seg2 111 — except Seg6 POOL: invoices for all company equipment
    // (e.g. Manual 123 "MAINTENANCE & REPAIR TRACTION BATTERY - LOGGERS" = 141.6121030.603202.20200.POOL).
    seg5RequiresSeg2: { "20200": { seg2: "111", exceptCustomers: ["POOL"] } },
    // GL account (Seg3) ↔ reporting line (Seg4) pairs, checked in both directions.
    // SOP 3.0 §3 Consumables_PO: "If Segment4 is 609007 or 601101, it must be paired only with GL 6100000".
    accountPairs: [
      { seg3: "6100000", seg4: ["609007", "601101"] }
    ]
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
  function validateAgainstSOP(seg, companyLocation) {
    const reasons = [];
    const s2 = seg[1], s3 = str(seg[2]), s4 = seg[3], s5 = seg[4], s6 = upper(seg[5]), s8 = upper(seg[7]);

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
    if (req2 && s2 !== req2.seg2 && !(req2.exceptCustomers || []).includes(s6)) reasons.push(`Seg5 ${s5} requires Seg2 ${req2.seg2}`);

    ["seg6", "seg7", "seg8", "seg9"].forEach((k, i) => {
      const v = seg[5 + i];
      if (isForbiddenDefaultLike(k, v)) reasons.push(`${SEGMENT_NAMES[5 + i]} ${v} is a default-like value that is not allowed`);
    });
    if (s6 === POSTING_RECOMMENDER_CONFIG.apallocRule.seg6 && s8 !== POSTING_RECOMMENDER_CONFIG.apallocRule.missingSeg8 &&
        !POSTING_RECOMMENDER_CONFIG.apallocRule.seg8Pattern.test(s8)) {
      reasons.push(`APALLOC requires the warehouse Seg8 (BE12xxx from RealEstatePool), not ${s8 || "empty"}`);
    }
    if (s6 === POSTING_RECOMMENDER_CONFIG.apallocRule.seg6 && companyLocation && s8 === upper(companyLocation)) {
      reasons.push(`APALLOC cannot be posted on the general company location ${upper(companyLocation)}`);
    }
    SOP_RULES.accountPairs.forEach(p => {
      if (p.seg4.includes(s4) && s3 !== p.seg3) reasons.push(`Seg4 ${s4} must be paired only with GL ${p.seg3} (Seg3 is ${s3})`);
      if (s3 === p.seg3 && !p.seg4.includes(s4)) reasons.push(`GL ${p.seg3} must be paired only with Seg4 ${p.seg4.join(" or ")} (Seg4 is ${s4})`);
    });
    return reasons;
  }

  // ==========================================================
  // Context detection
  // ==========================================================
  function supplierTypeList(supplier) {
    return str(supplier?.SupplierType).split(/[;,]/).map(t => t.trim()).filter(Boolean);
  }

  // True when a value is a forbidden default-like placeholder (Seg7 997, Seg8 AA99998, Seg9 AA99999997/8 …).
  function isForbiddenDefaultLike(segKey, value) {
    const f = POSTING_RECOMMENDER_CONFIG.forbiddenDefaultLike;
    if (!f || !f.enabled || !f[segKey]) return false;
    const v = upper(value);
    return f[segKey].values.includes(v) || (f[segKey].pattern ? f[segKey].pattern.test(v) : false);
  }
  const isDefaultSeg9 = v => upper(v) === POSTING_RECOMMENDER_CONFIG.defaults.seg9 || isForbiddenDefaultLike("seg9", v);

  // ---------- APALLOC / RealEstatePool ----------
  // Warehouse references in free text: "WAREHOUSE 44E", "WH44E", "WH 47ABCD-MAINTENANCE WH",
  // "WAREHOUSE 14-TECHNICA", "Warehouse 47 EFG" → { num, suffix, hint }.
  // A suffix (A–G) is only taken when it is not the start of a longer word ("WAREHOUSE 22 DOOR" → 22).
  function parseWarehouseRefs(text) {
    const out = [];
    const re = /\b(?:WAREHOUSE|WH)\s*[-.:]?\s*(\d{1,3})(?:\s*([A-G]{1,4}))?(?![A-Z0-9])(?:\s*-\s*([A-Z][A-Z0-9]{2,}))?/g;
    const t = upper(text);
    let m;
    while ((m = re.exec(t)) !== null) {
      out.push({ num: m[1].replace(/^0+/, ""), suffix: m[2] || "", hint: m[3] || "" });
    }
    return out;
  }

  // RealEstatePool rows of the latest month, grouped per warehouse name.
  function buildRealEstateIndex(pool) {
    const rows = (pool || []).filter(r => str(r.RealEstatePool_WH));
    if (!rows.length) return null;
    const months = [...new Set(rows.map(r => str(r.RealEstatePool_Month)))].sort();
    const last = months[months.length - 1];
    const byWh = new Map();
    rows.filter(r => str(r.RealEstatePool_Month) === last).forEach(r => {
      const wh = upper(r.RealEstatePool_WH);
      if (!byWh.has(wh)) byWh.set(wh, []);
      byWh.get(wh).push(r);
    });
    return { month: last, byWh };
  }

  function realEstateSeg6(customerName) {
    const ar = POSTING_RECOMMENDER_CONFIG.apallocRule;
    const u = upper(customerName);
    if (ar.customerAliases[u]) return ar.customerAliases[u];
    return u.replace(/\([^)]*\)/g, "").replace(/[^A-Z0-9]/g, "").slice(0, 8);
  }

  // RealEstatePool warehouses matching one reference. "44" matches "44 E" when it is the only WH 44.
  function matchWarehouse(ref, reIndex) {
    const found = [];
    reIndex.byWh.forEach((rows, wh) => {
      const m = wh.match(/^WAREHOUSE\s+(\d+)\s*([A-Z ]*)$/);
      if (!m || m[1] !== ref.num) return;
      const whSuffix = m[2].replace(/\s+/g, "");
      if (ref.suffix && (!whSuffix || !whSuffix.includes(ref.suffix))) return;
      found.push({ wh, rows, exact: ref.suffix === whSuffix });
    });
    const exact = found.filter(f => f.exact);
    return exact.length ? exact : found;
  }

  // Customer / location for a PO distribution, from the PO Seg6/Seg8 and the warehouse mentioned in
  // PO Header Description / Ship To Location (RealEstatePool.json, latest month).
  //   "kept"     : PO already has APALLOC + a warehouse Seg8 → nothing changes
  //   "customer" : warehouse with one customer (or customer named next to the WH) → Seg6 customer, Seg8 company location
  //   "apalloc"  : warehouse with several customers → Seg6 APALLOC, Seg8 RealEstateOracleSegment8_code
  //   "unknown"  : no usable warehouse → Seg6 CUSTOMER? / Seg8 BE12??? + warning
  function resolveApalloc(rows, po, reIndex, company) {
    const ar = POSTING_RECOMMENDER_CONFIG.apallocRule;
    if (!ar || !ar.enabled) return null;
    const co = upper(company?.CompanyID || po?.[0]);
    if (ar.companies && co && !ar.companies.includes(co)) return null;

    const poSeg6 = upper(po?.[5]);
    const poSeg8 = upper(po?.[7]);
    const companyLoc = upper(company?.CompanyLocation);
    const texts = [];
    ar.textFields.forEach(f => (rows || []).forEach(r => { const v = str(r[f]); if (v && !texts.includes(v)) texts.push(v); }));
    const isApalloc = poSeg6 === ar.seg6;
    const isDefault = ar.defaultSeg6.includes(poSeg6);
    const mentionsApalloc = texts.some(t => /\bAPALLOC\b/i.test(t));
    if (!isApalloc && !isDefault && !mentionsApalloc) return null;

    const res = { mode: null, wh: null, customers: [], seg6: null, seg8: null, note: null, warning: null, month: reIndex?.month, source: null };

    // 1. PO already APALLOC with a specific warehouse location → keep.
    if (isApalloc && ar.seg8Pattern.test(poSeg8) && poSeg8 !== companyLoc) {
      // A warehouse with only one customer may never be posted on APALLOC (business rule).
      if (reIndex) {
        const whOfCode = [...reIndex.byWh.entries()].filter(([, rws]) => rws.some(r => upper(r.RealEstateOracleSegment8_code) === poSeg8));
        const custs = [...new Set(whOfCode.flatMap(([, rws]) => rws.map(r => realEstateSeg6(r.RealEstatePool_Customer))))];
        if (whOfCode.length && custs.length === 1) {
          res.mode = "customer"; res.wh = whOfCode.map(([w]) => w).join(" / "); res.customers = custs;
          res.seg6 = custs[0]; res.seg8 = null;
          res.note = `${res.wh} (${poSeg8}) has one customer (${custs[0]}) → APALLOC not allowed: Seg6 ${custs[0]}, Seg8 company location ${companyLoc}.`;
          return res;
        }
      }
      res.mode = "kept"; res.seg6 = ar.seg6; res.seg8 = poSeg8;
      res.note = `APALLOC with warehouse location ${poSeg8} on the PO — kept as is.`;
      return res;
    }
    if (!reIndex) {
      res.mode = "unknown";
      res.seg6 = isApalloc || mentionsApalloc ? ar.seg6 : ar.missingCustomer;
      res.seg8 = isApalloc || mentionsApalloc ? ar.missingSeg8 : null;
      res.warning = "RealEstatePool.json is not loaded — customer / warehouse location cannot be determined.";
      return res;
    }

    // 2. Warehouse(s) mentioned in the PO.
    const refs = [];
    texts.forEach(t => parseWarehouseRefs(t).forEach(r => {
      const same = refs.find(x => x.num === r.num && x.suffix === r.suffix);
      if (!same) refs.push(r);
      else if (r.hint && !same.hint) same.hint = r.hint;
    }));
    // Unit letters written separately, e.g. "WAREHOUSE 47 47F" or "47G ser" → WAREHOUSE 47 + unit F/G.
    texts.forEach(t => {
      const re = /\b(\d{1,3})([A-G])\b/g;
      let m;
      const u = upper(t);
      while ((m = re.exec(u)) !== null) {
        const num = m[1].replace(/^0+/, "");
        if (refs.some(x => x.num === num) && !refs.some(x => x.num === num && x.suffix === m[2])) refs.push({ num, suffix: m[2], hint: "" });
      }
    });
    // "WAREHOUSE 44" next to "WAREHOUSE 44E" is the same building — keep the most specific reference.
    const specific = refs.filter(r => r.suffix || !refs.some(x => x.num === r.num && x.suffix));
    const matches = new Map();
    const hints = [];
    specific.forEach(ref => {
      matchWarehouse(ref, reIndex).forEach(m => matches.set(m.wh, m.rows));
      if (ref.hint) hints.push(ref.hint);
    });
    refs.forEach(r => { if (r.hint && !hints.includes(r.hint)) hints.push(r.hint); });

    if (!matches.size) {
      res.mode = "unknown";
      res.seg6 = isApalloc || mentionsApalloc ? ar.seg6 : ar.missingCustomer;
      res.seg8 = isApalloc || mentionsApalloc ? ar.missingSeg8 : null;
      res.warning = refs.length
        ? `Warehouse ${refs.map(r => r.num + r.suffix).join(", ")} found in the PO but not in RealEstatePool (${reIndex.month}) — identify the customer / Seg8 manually.`
        : (isApalloc || mentionsApalloc
            ? "APALLOC on the PO but no warehouse found in PO Header Description / Ship To Location — enter the warehouse Seg8 manually."
            : `Seg6 ${poSeg6 || "empty"} is a default value and no warehouse is mentioned in PO Header Description / Ship To Location — identify the customer manually.`);
      return res;
    }

    const whList = [...matches.keys()];
    const allRows = whList.flatMap(w => matches.get(w));
    const customers = [...new Set(allRows.map(r => realEstateSeg6(r.RealEstatePool_Customer)))];
    const codes = [...new Set(allRows.map(r => str(r.RealEstateOracleSegment8_code)).filter(Boolean))];
    res.wh = whList.join(" / ");
    res.customers = customers;
    res.source = specific.map(r => r.num + r.suffix).join(", ");

    // Customer named next to the warehouse (e.g. "WAREHOUSE 14-TECHNICA") or elsewhere in the PO text
    // (e.g. "WH25 LUQOM") and present in that WH. Several named customers → no single customer.
    let hinted = hints.map(h => customers.find(c => c === h.slice(0, 8) || h.startsWith(c))).find(Boolean);
    if (!hinted) {
      const joined = " " + texts.map(t => upper(t).replace(/[^A-Z0-9]+/g, " ")).join(" ") + " ";
      const named = customers.filter(c => c.length >= 4 && !["COMPANY", "EQUIPMEN"].includes(c) && joined.includes(" " + c));
      if (named.length === 1) hinted = named[0];
    }

    if (customers.length === 1 || hinted) {
      res.mode = "customer";
      res.seg6 = hinted || customers[0];
      res.seg8 = null;                              // → company location
      res.note = hinted && customers.length > 1
        ? `${res.wh}: customer ${hinted} named in the PO (WH customers: ${customers.join(", ")}) → Seg6 ${hinted}, Seg8 company location ${companyLoc}.`
        : `${res.wh} has one customer (${res.seg6}) → Seg6 ${res.seg6}, Seg8 company location ${companyLoc}.`;
      if (isApalloc && customers.length === 1) res.note += " APALLOC is not allowed for a single-customer warehouse.";
      if (isDefault) res.note += ` (PO Seg6 ${poSeg6 || "empty"} is a default value.)`;
      return res;
    }

    res.mode = "apalloc";
    res.seg6 = ar.seg6;
    if (codes.length === 1) {
      res.seg8 = codes[0];
      res.note = `${res.wh} has ${customers.length} customers (${customers.join(", ")}) → Seg6 APALLOC, Seg8 ${codes[0]}.`;
    } else {
      res.seg8 = ar.missingSeg8;
      res.warning = codes.length
        ? `Several warehouse locations possible (${whList.join(", ")} → ${codes.join(" / ")}) — choose the correct Seg8.`
        : `RealEstateOracleSegment8_code is empty for ${res.wh} — enter Seg8 manually.`;
      res.note = `${res.wh} has ${customers.length} customers (${customers.join(", ")}) → Seg6 APALLOC.`;
    }
    if (isDefault) res.note += ` (PO Seg6 ${poSeg6 || "empty"} is a default value.)`;
    return res;
  }

  function forbiddenCustomerRule(supplier, seg6) {
    const types = supplierTypeList(supplier).map(t => t.toLowerCase());
    return (POSTING_RECOMMENDER_CONFIG.forbiddenCustomers || []).find(fc =>
      upper(seg6) === upper(fc.seg6) && fc.supplierTypes.some(t => types.includes(t.toLowerCase()))) || null;
  }

  function isDamageRepair(manualMatches) {
    return manualMatches.some(m => POSTING_RECOMMENDER_CONFIG.damageLabelPatterns.some(p => p.test(m.label)));
  }

  // Maintenance_PO equipment category from the PO Item Description.
  // Returns null, { conflict: true }, or { type, rule, block, fleet, customer }.
  function detectEquipmentCategory(supplier, rows, itemDescriptions, po, company) {
    const er = POSTING_RECOMMENDER_CONFIG.equipmentRules;
    if (!er || !er.enabled) return null;
    const types = supplierTypeList(supplier).map(t => t.toLowerCase());
    if (!er.supplierTypes.some(t => types.includes(t.toLowerCase()))) return null;
    if (po && /^4/.test(str(po[2]))) return null;   // multi-fleet provision on GL 4440000 (Provision_PO)

    const found = new Set();
    itemDescriptions.forEach(d => {
      if (er.exclusions.some(p => p.test(d))) return;
      if (er.damage.patterns.some(p => p.test(d))) found.add("damage");
      else if (er.fullService.patterns.some(p => p.test(d))) found.add("fullService");
      else if (er.maintenance.patterns.some(p => p.test(d))) found.add("maintenance");
    });
    if (!found.size) return null;
    if (found.size > 1) return { conflict: true };

    const type = [...found][0];
    const rule = er[type];
    const poSeg3 = str(po?.[2]);
    const seg3 = er.allowedSeg3.includes(poSeg3) ? poSeg3 : er.defaultSeg3;

    // Fleet number: PO Seg9 (if not default/placeholder), else the PO "PROJECT" column.
    const d9 = POSTING_RECOMMENDER_CONFIG.defaults.seg9;
    const poSeg9 = str(po?.[8]);
    let fleet = (poSeg9 && !isDefaultSeg9(poSeg9) && !isPlaceholder(poSeg9)) ? poSeg9 : null;
    if (!fleet) {
      const proj = (rows || []).map(r => str(r["PROJECT"])).find(v => v && !isDefaultSeg9(v) && upper(v) !== "NULL");
      if (proj) fleet = proj;
    }

    let customer = null;
    if (type === "damage") {
      const s6 = upper(po?.[5]);
      if (s6 && !er.nonCustomerSeg6.includes(s6)) customer = s6;
      else {
        const poCust = (rows || []).map(r => upper(r["Customer"])).find(v => v && !er.nonCustomerSeg6.includes(v));
        if (poCust) customer = poCust;
      }
    }
    return {
      type, rule, label: rule.label,
      block: [rule.seg2, seg3, rule.seg4, rule.seg5],
      fleet, customer,
      seg8: type === "damage" ? str(company?.CompanyLocation) : rule.seg8
    };
  }

  function blockMatchesEquipment(block, eq) {
    const er = POSTING_RECOMMENDER_CONFIG.equipmentRules;
    return block[0] === eq.block[0] && er.allowedSeg3.includes(block[1]) &&
      block[2] === eq.block[2] && block[3] === eq.block[3];
  }

  // ---------- Rental (PoolEquipment_qry.json) ----------
  const fleetKey = v => upper(v).replace(/[^A-Z0-9]/g, "").replace(/^0+(?=\d)/, "");
  const escRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const poolIndexCache = new WeakMap();

  // PoolEquipment rows indexed by "Label No" (and "Nummer", the same number without dash).
  function buildPoolEquipmentIndex(pool) {
    if (!Array.isArray(pool) || !pool.length) return null;
    let idx = poolIndexCache.get(pool);
    if (idx) return idx;
    const byKey = new Map();
    pool.forEach(r => {
      const label = str(r["Label No"]);
      if (!label) return;
      [label, str(r["Nummer"])].map(fleetKey).filter(Boolean).forEach(k => {
        if (!byKey.has(k)) byKey.set(k, []);
        if (!byKey.get(k).includes(r)) byKey.get(k).push(r);
      });
    });
    idx = { byKey, rows: pool, labels: [...new Set(pool.map(r => str(r["Label No"])).filter(Boolean))] };
    poolIndexCache.set(pool, idx);
    return idx;
  }

  function lookupFleet(fleet, poolIdx) {
    if (!poolIdx) return [];
    return poolIdx.byKey.get(fleetKey(fleet)) || [];
  }

  // True when the fleet number (or its PoolEquipment "Nummer" form) is written in the text.
  // "60010-26" also matches "60010 26", "60010/26" and "6001026"; leading zeros are accepted
  // ("000000000090714307" = 90714307).
  function fleetInText(fleet, text, poolRows) {
    const t = upper(text);
    if (!t) return false;
    const forms = new Set([upper(fleet)]);
    (poolRows || []).forEach(r => { forms.add(upper(r["Label No"])); forms.add(upper(r["Nummer"])); });
    return [...forms].filter(Boolean).some(f => {
      const body = f.replace(/^0+(?=\d)/, "").split(/[\s\-./]+/).filter(Boolean).map(escRe).join("[\\s\\-./]?");
      return body && new RegExp(`(?<![A-Z0-9])0*${body}(?![A-Z0-9])`).test(t);
    });
  }

  // Fleet numbers written in a free text (PO Header Description). Tokens are confirmed against
  // PoolEquipment; tokens with the typical "99999-999" format are also kept when not in the table.
  function extractFleetsFromText(text, poolIdx) {
    const out = [];
    const re = /(?<![A-Z0-9])([A-Z]{0,2}\d{3,9}(?:\s?-\s?\d{1,4})?)(?![A-Z0-9])/g;
    const t = upper(text);
    let m;
    while ((m = re.exec(t)) !== null) {
      const token = m[1].replace(/\s+/g, "");
      const rows = lookupFleet(token, poolIdx);
      const known = rows.length > 0;
      if (!known && !/^\d{5}-\d{1,4}$/.test(token)) continue;
      const fleet = known ? str(rows[0]["Label No"]) : token;
      if (!out.some(f => fleetKey(f.fleet) === fleetKey(fleet))) out.push({ fleet, known });
    }
    return out;
  }

  // Fleet numbers found in the invoice text:
  //   (a) every PoolEquipment "Label No" written on the invoice (short purely numeric labels excluded);
  //   (b) numbers after equipment labels ("Equip.Nr.: 000000000090714307" → 90714307).
  function findFleetsOnInvoice(invoiceText, poolIdx) {
    const rr = POSTING_RECOMMENDER_CONFIG.rentalRule;
    const out = [];
    const add = (fleet, known, how) => {
      if (!out.some(f => fleetKey(f.fleet) === fleetKey(fleet))) out.push({ fleet, known, how });
    };
    const text = str(invoiceText);
    if (!text) return out;
    if (poolIdx) {
      poolIdx.labels.forEach(label => {
        const k = fleetKey(label);
        if (/^\d+$/.test(k) && k.length < rr.minNumericLabelLength) return;
        if (fleetInText(label, text, lookupFleet(label, poolIdx))) add(label, true, "PoolEquipment label on invoice");
      });
    }
    const re = new RegExp(rr.equipmentNumberLabels.source + "([A-Z]{0,2}\\d[\\d\\-]{2,})", "gi");
    let m;
    while ((m = re.exec(upper(text))) !== null) {
      const raw = m[1].replace(/-+$/, "").replace(/^0+(?=\d)/, "");
      if (!raw) continue;
      const rows = lookupFleet(raw, poolIdx);
      add(rows.length ? str(rows[0]["Label No"]) : raw, rows.length > 0, "equipment number on invoice");
    }
    return out;
  }

  // Rental period: (1) Multiperiod validation on the invoice text, (2) Multiperiod validation on the
  // PO Header Description, (3) the period / month written after "RENTAL" in the PO Header Description.
  const PERIOD_MONTHS = "JAN(?:UARY|UARI|VIER)?|FEB(?:RUARY|RUARI)?|FEVRIER|MAR(?:CH)?|MAART|MARS|APR(?:IL)?|AVRIL|MAY|MEI|MAI|JUN(?:E|I)?|JUIN|JUL(?:Y|I)?|JUILLET|AUG(?:UST|USTUS)?|AOUT|SEP(?:T(?:EMBER)?)?|SEPTEMBRE|OCT(?:OBER)?|OKT(?:OBER)?|OCTOBRE|NOV(?:EMBER)?|NOVEMBRE|DEC(?:EMBER)?|DECEMBRE";
  function periodAfterKeyword(header) {
    const rr = POSTING_RECOMMENDER_CONFIG.rentalRule;
    const raw = upper(header);
    const kr = raw.search(rr.periodKeyword);
    if (kr < 0) return null;
    const rawRest = raw.slice(kr).replace(rr.periodKeyword, "");
    if (typeof global.findMultiPeriodRanges === "function") {
      const r = global.findMultiPeriodRanges(rawRest)[0];
      if (r && r.normalized) return r.normalized;
    }
    // Month names are matched on the accent-free text (FEVRIER, AOUT, DECEMBRE …).
    const rest = normUpper(rawRest);
    const pats = [
      new RegExp(`^\\s*(?:(?:${PERIOD_MONTHS})\\s*(?:-|TO|TOT|AU)\\s*)?(?:${PERIOD_MONTHS})(?:\\s+(?:19|20|21)?\\d{2})?\\b`),
      /^\s*Q[1-4]\s*(?:19|20|21)?\d{2}\b/
    ];
    for (const p of pats) { const m = rest.match(p); if (m) return m[0].trim(); }
    const num = rawRest.match(/^[\s:.\-]*(\d{1,2}\s*[\/.\-]\s*(?:19|20|21)?\d{2})(?![\d])/);
    if (num) return num[1].replace(/\s+/g, "");
    return null;
  }

  // "Huurperiode : 05.11.2026 30.11.2026" / "Huurperiode van 05.11.2026 - tot 30.11.2026" → "05/11/2026 - 30/11/2026".
  function periodAfterInvoiceLabel(invoiceText) {
    const rr = POSTING_RECOMMENDER_CONFIG.rentalRule;
    const t = upper(invoiceText);
    if (!t) return null;
    const D = "(\\d{1,2})[./-](\\d{1,2})[./-]((?:19|20|21)?\\d{2})";
    const re = new RegExp(rr.invoicePeriodLabels.source + `\\s*(?:[:]|VAN|FROM|DU|VOM)?\\s*(?:[:]\\s*)?${D}\\s*(?:-|TOT|TO|AU|BIS|T/M)?\\s*(?:-\\s*)?(?:TOT|TO|AU|BIS)?\\s*${D}`, "gi");
    const m = re.exec(t);
    if (!m) return null;
    const pad = v => String(v).padStart(2, "0");
    const yr = v => (String(v).length === 2 ? "20" + v : String(v));
    const a = [pad(m[1]), pad(m[2]), yr(m[3])], b = [pad(m[4]), pad(m[5]), yr(m[6])];
    const n = x => +(x[2] + x[1] + x[0]);
    if (+a[1] > 12 || +b[1] > 12 || n(a) > n(b)) return null;
    return `${a.join("/")} - ${b.join("/")}`;
  }

  function detectRentalPeriod(invoiceText, headers) {
    const ranges = typeof global.findMultiPeriodRanges === "function" && str(invoiceText)
      ? global.findMultiPeriodRanges(invoiceText) : [];
    if (ranges.length) {
      const distinct = [...new Set(ranges.map(r => r.normalized))];
      return { period: distinct[0], source: "invoice (Multiperiod validation)", others: distinct.slice(1) };
    }
    const labelled = periodAfterInvoiceLabel(invoiceText);
    if (labelled) return { period: labelled, source: "invoice (rental period label)", others: [] };
    for (const h of headers) {
      const r = typeof global.findMultiPeriodRanges === "function" ? global.findMultiPeriodRanges(h)[0] : null;
      if (r && r.normalized) return { period: r.normalized, source: "PO Header Description (Multiperiod validation)", others: [] };
    }
    for (const h of headers) {
      const p = periodAfterKeyword(h);
      if (p) return { period: p, source: 'PO Header Description (after "RENTAL")', others: [] };
    }
    return null;
  }

  // Rental context for one PO distribution group, or null when the rule does not apply.
  function detectRentalContext(rows, itemDescriptions, po, ctx) {
    const rr = POSTING_RECOMMENDER_CONFIG.rentalRule;
    if (!rr || !rr.enabled) return null;
    const rentItems = itemDescriptions.filter(d => rr.itemDescriptionPattern.test(d));
    if (!rentItems.length) return null;

    const co = upper(ctx.company?.CompanyID);
    const poolIdx = ctx.poolEquipment;
    const invoiceText = str(ctx.invoiceText);
    const headers = [...new Set((rows || []).map(r => repairMojibake(str(r["PO Header Description"]))).filter(Boolean))];
    const warnings = [], notes = [];
    if (!poolIdx) warnings.push("PoolEquipment_qry.json is not loaded — customer / Customer_Entity cannot be determined from the fleet number.");

    // 1. Fleet number(s) — the invoice is decisive.
    const poCands = [];
    const addPo = (fleet, src) => { if (!poCands.some(c => fleetKey(c.fleet) === fleetKey(fleet))) poCands.push({ fleet, src }); };
    const poSeg9 = str(po?.[8]);
    if (poSeg9 && !isDefaultSeg9(poSeg9) && !isPlaceholder(poSeg9)) addPo(poSeg9, "PO Seg9");
    headers.forEach(h => extractFleetsFromText(h, poolIdx).forEach(f => addPo(f.fleet, "PO Header Description")));

    let fleets = [], fleetSource = null;
    const unknownFleets = [];
    if (invoiceText) {
      const found = [];
      const addFound = (fleet, src, known) => {
        if (!found.some(f => fleetKey(f.fleet) === fleetKey(fleet))) found.push({ fleet, src, known });
      };
      poCands.filter(c => fleetInText(c.fleet, invoiceText, lookupFleet(c.fleet, poolIdx)))
        .forEach(c => addFound(c.fleet, `${c.src}, confirmed on the invoice`, lookupFleet(c.fleet, poolIdx).length > 0));
      findFleetsOnInvoice(invoiceText, poolIdx).forEach(f => addFound(f.fleet, f.how, f.known));

      const notOnInvoice = poCands.filter(c => !found.some(f => fleetKey(f.fleet) === fleetKey(c.fleet)));
      if (notOnInvoice.length) {
        warnings.push(`Fleet number(s) from the PO not found on the invoice — not used: ${notOnInvoice.map(c => `${c.fleet} (${c.src})`).join(", ")}.`);
      }
      if (found.length) {
        fleets = found.map(f => f.fleet);
        fleetSource = [...new Set(found.map(f => f.src))].join("; ");
        found.filter(f => !f.known).forEach(f => unknownFleets.push(f.fleet));
        if (found.length > 1) notes.push(`Fleet numbers found on the invoice: ${fleets.join(", ")}.`);
      }
    } else if (poCands.length) {
      fleets = poCands.map(c => c.fleet);
      fleetSource = [...new Set(poCands.map(c => c.src))].join("; ") + " (invoice text not available — not confirmed)";
      warnings.push(`Invoice text not available — fleet number(s) ${fleets.join(", ")} taken from the PO without checking the invoice.`);
    }
    if (!fleets.length) {
      warnings.push("Rental: no fleet number found on the invoice (PoolEquipment \"Label No\" or equipment number). Seg9 must contain the fleet number — identify it manually.");
      fleets = [rr.missingFleet];
    }

    // 2. Rental period.
    const per = detectRentalPeriod(invoiceText, headers);
    const period = per ? per.period : rr.missingPeriod;
    if (!per) warnings.push('Rental period not found (Multiperiod validation / "RENTAL" in PO Header Description) — add it to the Description.');
    else if (per.others.length) notes.push(`Several periods on the invoice (${[per.period].concat(per.others).join("; ")}) — the first is used in the Description; check per fleet.`);

    // 3. Entries per fleet × applicable PoolEquipment row.
    const poCustomer = (() => {
      const s6 = upper(po?.[5]);
      const nonCust = POSTING_RECOMMENDER_CONFIG.equipmentRules.nonCustomerSeg6;
      if (s6 && !nonCust.includes(s6)) return s6;
      return (rows || []).map(r => upper(r["Customer"])).find(v => v && !nonCust.includes(v)) || null;
    })();
    const item = rentItems[0];
    const [ob, cb] = rr.fleetBrackets;
    const entries = [];
    const groupIndicator = [];
    fleets.forEach(fleet => {
      const pr = fleet === rr.missingFleet ? [] : lookupFleet(fleet, poolIdx);
      const distinct = [];
      pr.forEach(r => {
        const k = upper(r["Cost Center User"]) + "|" + upper(r["Customer_Entity"]);
        if (!distinct.some(x => x.k === k)) distinct.push({ k, r });
      });
      if (!distinct.length) {
        if (fleet !== rr.missingFleet && poolIdx) warnings.push(`Fleet ${fleet} (from the invoice) is not in PoolEquipment_qry.json ("Label No") — customer taken from the PO${poCustomer ? ` (${poCustomer})` : " (not found)"}; verify customer and entity.`);
        entries.push({ fleet, seg6: poCustomer || rr.missingCustomer, seg9: fleet, costCenterUser: null, customerEntity: null,
          sameEntity: null, unconfirmed: fleet !== rr.missingFleet, description: `${item} ${period}`, basis: "PO (fleet not in PoolEquipment)" });
        return;
      }
      distinct.forEach(({ r }) => {
        const ccu = upper(r["Cost Center User"]);
        const ent = upper(r["Customer_Entity"]);
        const gd = str(r["Group Description"]);
        if (gd && !groupIndicator.includes(gd)) groupIndicator.push(gd);
        const same = !ent || ent === co;
        if (!ent) warnings.push(`Fleet ${fleet} / ${ccu || "?"}: Customer_Entity is empty in PoolEquipment — treated as the same entity (${co}); verify.`);
        if (!ccu) warnings.push(`Fleet ${fleet}: Cost Center User is empty in PoolEquipment — identify the customer manually.`);
        entries.push(same
          ? { fleet, seg6: ccu || poCustomer || rr.missingCustomer, seg9: fleet, costCenterUser: ccu, customerEntity: ent || null,
              sameEntity: true, description: `${item} ${period}`, basis: "PoolEquipment (same entity)" }
          : { fleet, seg6: rr.costThroughPrefix + ent, seg9: ccu || rr.missingCustomer, costCenterUser: ccu, customerEntity: ent,
              sameEntity: false, description: `${item} ${ob}${fleet}${cb} ${period}`, basis: `PoolEquipment (cost-through to ${ent})` });
      });
      if (distinct.length > 1) notes.push(`Fleet ${fleet} has ${distinct.length} PoolEquipment rows (Cost Center User / Customer_Entity) — one distribution entry each; split the amount accordingly.`);
    });
    if (fleets.length > 1) notes.push(`${fleets.length} fleet numbers → separate distribution entries; split the amount per fleet as shown on the invoice.`);
    if (groupIndicator.length) {
      const isRent = groupIndicator.some(g => rr.groupDescriptionPattern.test(g));
      notes.push(isRent
        ? `PoolEquipment Group Description confirms rental equipment (${groupIndicator.join(", ")}).`
        : `PoolEquipment Group Description is ${groupIndicator.join(", ")} (not RENT/HUUR) — rental detected from the PO Item Description only.`);
    }
    if (poCustomer && entries.some(e => e.sameEntity && e.seg6 !== poCustomer)) {
      notes.push(`PO Seg6/Customer is ${poCustomer}; the rental entries use the PoolEquipment Cost Center User.`);
    }

    return {
      block: [rr.seg2, rr.seg3, rr.seg4, rr.seg5],
      item, fleets, fleetSource, unknownFleets, period, periodSource: per ? per.source : null,
      entries, warnings: [...new Set(warnings)], notes: [...new Set(notes)]
    };
  }

  // ---------- CarRepair_PO / car Capital Purchase ----------
  // Oracle form of a car fleet number: "77103-1730" → "771031730".
  const carFleetOracle = v => upper(v).replace(/[\s\-]+/g, "");

  // Hyphenated car fleet numbers in a free text → Oracle form, unique.
  function extractCarFleets(text) {
    const cr = POSTING_RECOMMENDER_CONFIG.carRule;
    const out = [];
    const re = new RegExp(cr.fleetPattern.source, "g");
    const t = upper(text);
    let m;
    while ((m = re.exec(t)) !== null) {
      const f = m[1] + m[2];
      if (!out.includes(f)) out.push(f);
    }
    return out;
  }

  // True when the fleet (Oracle form) is written on the invoice, with or without hyphen.
  function carFleetOnInvoice(fleet, invoiceText) {
    const t = upper(invoiceText);
    if (!t || !fleet) return false;
    if (extractCarFleets(t).includes(fleet)) return true;
    return new RegExp(`(?<![0-9])${fleet}(?![0-9])`).test(t.replace(/(\d)[\s\-](?=\d)/g, "$1"));
  }

  // Car context for one PO distribution, or null when the supplier / PO is not a car case.
  function detectCarContext(rows, itemDescriptions, po, manualMatches, ctx) {
    const cr = POSTING_RECOMMENDER_CONFIG.carRule;
    if (!cr || !cr.enabled) return null;
    const types = supplierTypeList(ctx.supplier).map(t => t.toLowerCase());
    const isCarRepair = cr.supplierTypes.some(t => types.includes(t.toLowerCase()));
    const headers = [...new Set((rows || []).map(r => repairMojibake(str(r["PO Header Description"]))).filter(Boolean))];
    const texts = itemDescriptions.concat(headers);
    const poSeg3 = str(po?.[2]);
    const poSeg9 = str(po?.[8]);
    const poSeg9Fleet = poSeg9 && !isDefaultSeg9(poSeg9) && !isPlaceholder(poSeg9) ? carFleetOracle(poSeg9) : null;
    const headerFleets = [];
    headers.forEach(h => extractCarFleets(h).forEach(f => { if (!headerFleets.includes(f)) headerFleets.push(f); }));
    const hasCarFleet = headerFleets.length > 0 || (poSeg9Fleet && cr.compactPattern.test(poSeg9Fleet));
    // Capital purchase: confirmed by the new-car wording. A balance-sheet PO account (e.g. 2799999)
    // alone is NOT enough when the Item Description matches a car repair / maintenance Manual row.
    const textCapital = texts.some(t => cr.capitalPatterns.some(p => p.test(t)));
    const repairManual = isCarRepair && manualMatches.some(m => cr.supplierTypes.some(t => upper(m.manual.OperationType) === upper(t)));
    const glCapital = cr.capitalSeg3Prefixes.some(x => poSeg3.startsWith(x)) && (isCarRepair || hasCarFleet);
    const capital = textCapital || (glCapital && !repairManual);
    if (!isCarRepair && !capital) return null;
    const poOnBalanceSheetForRepair = !capital && glCapital;

    const warnings = [], notes = [];
    if (poOnBalanceSheetForRepair) {
      warnings.push(`The PO is on balance-sheet account ${poSeg3} (Seg2 ${str(po?.[1])}), but the Item Description is a car repair / maintenance — post it as a repair (P&L), not as a capital purchase.`);
    }
    const invoiceText = str(ctx.invoiceText);
    const label = capital ? "Capital purchase (new car)" : "CarRepair_PO";
    let fleet = null, fleetSource = null;

    // 1. PO Seg9
    if (poSeg9Fleet) {
      fleet = poSeg9Fleet; fleetSource = "PO Seg9";
      if (fleet !== upper(poSeg9)) notes.push(`PO Seg9 ${poSeg9} written without hyphen for Oracle → ${fleet}.`);
      if (invoiceText && !carFleetOnInvoice(fleet, invoiceText) && extractCarFleets(invoiceText).length) {
        warnings.push(`PO Seg9 fleet ${fleet} is not on the invoice; the invoice shows ${extractCarFleets(invoiceText).join(", ")} — check the fleet number.`);
      }
    }
    // 2. PO Header Description
    if (!fleet && headerFleets.length) {
      const onInv = invoiceText ? headerFleets.filter(f => carFleetOnInvoice(f, invoiceText)) : [];
      if (headerFleets.length === 1) {
        fleet = headerFleets[0]; fleetSource = "PO Header Description" + (onInv.length ? ", confirmed on the invoice" : "");
        if (invoiceText && !onInv.length && capital) warnings.push(`Fleet ${fleet} from the PO Header Description is not found on the invoice — verify.`);
      } else if (onInv.length === 1) {
        fleet = onInv[0]; fleetSource = "PO Header Description, the one written on the invoice";
        notes.push(`Several fleet numbers in the PO Header Description (${headerFleets.join(", ")}) — ${fleet} is the one on the invoice.`);
      } else {
        warnings.push(`Several fleet numbers in the PO Header Description (${headerFleets.join(", ")})` +
          (invoiceText ? (onInv.length ? ` and ${onInv.length} of them on the invoice` : " and none on the invoice") : " and no invoice text") +
          " — choose the fleet number manually.");
      }
    }
    // 3. PDF invoice
    if (!fleet && !headerFleets.length && invoiceText) {
      const invFleets = extractCarFleets(invoiceText);
      if (invFleets.length === 1) { fleet = invFleets[0]; fleetSource = "PDF invoice"; }
      else if (invFleets.length > 1) warnings.push(`Several fleet numbers on the invoice (${invFleets.join(", ")}) — choose the fleet number manually.`);
    }
    if (fleet) notes.push(`${label}: fleet number ${fleet} (from ${fleetSource}; Oracle form without hyphen).`);
    else warnings.push(`${label}: the fleet number (Seg9, format 77xxx-n, posted without hyphen) is mandatory and was not found in PO Seg9, ` +
      `PO Header Description${capital ? " or the PDF invoice" : " or the invoice"} — identify it manually.`);

    // Customer placeholder in Manual (e.g. TerexCustomer) → Seg6 identified manually from the driver.
    const placeholders = cr.customerPlaceholders.map(upper);
    const customerManuals = isCarRepair ? manualMatches.filter(m => placeholders.includes(upper(m.manual.ManualClient))) : [];
    const customerBlocks = new Set(customerManuals.map(m => m.block.join(".")));
    // Real Manual client per Seg2–Seg5 block (e.g. POOL for periodic maintenance), used when the PO Seg6 is a default.
    const manualClientByBlock = new Map();
    if (isCarRepair) manualMatches.forEach(m => {
      const c = upper(m.manual.ManualClient);
      if (c && !placeholders.includes(c) && !isPlaceholder(c)) manualClientByBlock.set(m.block.join("."), c);
    });
    // Capital purchase: Seg8 from the matching Manual row (ManualLocatiion), else the configured default.
    let capitalSeg8 = null;
    if (capital) {
      const withLoc = manualMatches.find(m => str(m.manual.ManualLocatiion) && !isPlaceholder(m.manual.ManualLocatiion));
      capitalSeg8 = withLoc ? upper(withLoc.manual.ManualLocatiion) : cr.capitalSeg8;
      const poSeg8 = upper(po?.[7]);
      if (poSeg8 && poSeg8 !== capitalSeg8) {
        warnings.push(`PO Seg8 ${poSeg8} differs from the capital-purchase location ${capitalSeg8}${withLoc ? " (Manual)" : ""} — ${capitalSeg8} recommended.`);
      }
    }
    return {
      label, capital, isCarRepair, fleet, fleetSource, headerFleets, capitalSeg8,
      customerBlocks, manualClientByBlock, customerManualLabels: customerManuals.map(m => m.label),
      warnings, notes
    };
  }

  // Consumables_PO + "Pass On Customer" filled on the PO.
  // Material type from PO Seg4: packing (609007/601101) or small materials (any other).
  // Packing → GL 6100000 + 609007, or 601101 for DELONGHI / KITCHENA. Small materials → GL 6121130 + 607598.
  // Consumables_PO: RC / NRC from the PO "Pass On Customer" field (the only source).
  //   RC  (filled)      → packing GL 6100000 + 609007 (601101 DELONGHI/KITCHENA); small materials 607598
  //   NRC (empty / NO)  → packing GL 6100000 + 601101; small materials 607508 (PO GL kept)
  // Material type: PO GL 6100000 or PO Seg4 609007/601101 = packing (RC also uses History when the PO is unclear).
  function getPassOnCustomerRule(supplier, rows, seg6, po, historyMatches) {
    const rule = POSTING_RECOMMENDER_CONFIG.passOnCustomerRule;
    if (!rule || !rule.enabled) return null;
    const types = supplierTypeList(supplier).map(t => t.toLowerCase());
    if (!rule.supplierTypes.some(t => types.includes(t.toLowerCase()))) return null;

    const poSeg3 = str(po?.[2]), poSeg4 = str(po?.[3]);
    if (rule.excludedSeg3.includes(poSeg3)) return null;

    const passOn = [...new Set((rows || []).map(r => upper(r["Pass On Customer"]))
      .filter(v => v && !rule.notPassOnValues.includes(v)))];
    const rc = passOn.length > 0;

    const poPacking = poSeg3 === rule.packingSeg3 || rule.packingSeg4.includes(poSeg4);
    let histPacking = false;
    if (rc && !poPacking && !rule.smallMaterialsPoSeg4.includes(poSeg4) && historyMatches && historyMatches.length) {
      let pk = 0, all = 0;
      historyMatches.forEach(m => { all += m.sim; if (m.info.block[1] === rule.packingSeg3) pk += m.sim; });
      histPacking = all > 0 && pk / all >= rule.historyPackingShare;
    }
    const packing = poPacking || histPacking;
    const basis = packing && !poPacking ? "History" : "PO GL/Seg4";

    if (!rc) {
      // NRC: the PO GL is kept for small materials (unless it is the packing GL).
      const smallSeg3 = poSeg3 && poSeg3 !== rule.packingSeg3 ? poSeg3 : rule.nrcSmallMaterialsSeg3;
      return {
        rc: false, passOn: [], special: false, basis,
        materialType: packing ? "packing material" : "small materials",
        seg3: packing ? rule.packingSeg3 : smallSeg3,
        allowedSeg3: packing ? [rule.packingSeg3] : [smallSeg3],
        allowedSeg4: [packing ? rule.nrcPackingSeg4 : rule.nrcSmallMaterialsSeg4]
      };
    }

    const special = rule.specialCustomers.map(upper);
    const isSpecial = special.includes(upper(seg6)) ||
      passOn.some(p => special.some(s => p === s || p.includes(s)));
    const smallSeg3 = rule.smallMaterialsAllowedSeg3.includes(poSeg3) ? poSeg3 : rule.smallMaterialsSeg3;
    return {
      rc: true, passOn, special: isSpecial, basis,
      materialType: packing ? "packing material" : "small materials",
      seg3: packing ? rule.packingSeg3 : smallSeg3,
      allowedSeg3: packing ? [rule.packingSeg3] : rule.smallMaterialsAllowedSeg3,
      allowedSeg4: packing
        ? [isSpecial ? rule.packingSpecialSeg4 : rule.packingDefaultSeg4]
        : [rule.smallMaterialsSeg4]
    };
  }

  // Remaps candidate blocks with `fn(block) → block` and merges duplicates.
  function remapCandidates(candidates, fn) {
    let changed = false;
    const merged = new Map();
    candidates.forEach(c => {
      const block = fn(c.block);
      if (block.join(".") !== c.block.join(".")) changed = true;
      const key = block.join(".");
      const cur = merged.get(key);
      if (!cur) merged.set(key, Object.assign({}, c, { block, key }));
      else {
        cur.votes += c.votes;
        cur.historyRows = cur.historyRows.concat(c.historyRows);
        cur.manualRules = cur.manualRules.concat(c.manualRules);
        cur.fromPO = cur.fromPO || c.fromPO;
      }
    });
    return { candidates: [...merged.values()], changed };
  }

  // GL 6100000: Seg4 601101 for DELONGHI / KITCHENA, 609007 otherwise.
  function applyPackingCustomerRule(candidates, seg6) {
    const pr = POSTING_RECOMMENDER_CONFIG.packingCustomerRule;
    if (!pr || !pr.enabled) return { candidates, changed: false };
    const target = pr.specialCustomers.includes(upper(seg6)) ? pr.specialSeg4 : pr.defaultSeg4;
    const r = remapCandidates(candidates, b =>
      (b[1] === pr.seg3 && pr.seg4.includes(b[2]) && b[2] !== target) ? [b[0], b[1], target, b[3]] : b);
    return Object.assign(r, { target });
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

  // Applies a hard business rule: keeps candidates accepted by `accept`, rejects the others
  // with `reason`, and adds rule-derived blocks when no candidate is left.
  function applyHardRule(candidates, rejectedOut, accept, reason, derivedBlocks, ruleSource) {
    const kept = [];
    candidates.forEach(c => {
      if (accept(c.block)) kept.push(c);
      else { c.ruleReason = reason; rejectedOut.push(c); }
    });
    if (!kept.length) {
      derivedBlocks.forEach(block => {
        kept.push({ block, key: block.join("."), votes: 0, historyRows: [], manualRules: [], fromPO: false, ruleDerived: true, ruleSource });
      });
    }
    return kept;
  }

  // ==========================================================
  // Compose the full 10-segment combination for a candidate block (PO engine)
  // ==========================================================
  function composeCombination(block, ctx) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const er = cfg.equipmentRules;
    const po = ctx.poSegments || [];
    const notes = [];
    const eq = ctx.equipment && !ctx.equipment.conflict ? ctx.equipment : null;

    const seg1 = upper(ctx.company?.CompanyID);
    const companyLoc = str(ctx.company?.CompanyLocation);
    const seg7 = (po[6] && !isForbiddenDefaultLike("seg7", po[6])) ? po[6] : cfg.defaults.seg7;
    const seg10 = po[9] || cfg.defaults.seg10;
    let seg6 = ctx.seg6, seg8, seg9 = (po[8] && !isForbiddenDefaultLike("seg9", po[8])) ? po[8] : cfg.defaults.seg9;
    let maintenance = false;
    const ap = ctx.apalloc;

    if (ctx.rental) {
      // Rental: first entry (all entries are listed separately in the result).
      const e0 = ctx.rental.entries[0];
      seg6 = e0 ? e0.seg6 : cfg.rentalRule.missingCustomer;
      seg8 = companyLoc || po[7] || "";
      seg9 = e0 ? e0.seg9 : cfg.rentalRule.missingFleet;
    } else if (eq && eq.type !== "damage") {
      // SOP: [BU].111.6121030.603201.20200.99999999.999.BE94010.[fleet number].99999
      maintenance = true;
      seg6 = eq.rule.seg6;
      seg8 = eq.rule.seg8;
      seg9 = eq.fleet || er.missingFleet;
    } else if (eq && eq.type === "damage") {
      // SOP: [BU].141.6121030.603603.12001.[customer].999.BE12000.[fleet number].99999
      seg6 = eq.customer || (ap && ap.mode === "customer" ? ap.seg6 : er.missingCustomer);
      seg8 = companyLoc || po[7] || "";
      seg9 = eq.fleet || er.missingFleet;
    } else if (block[0] === er.maintenance.seg2 && block[3] === er.maintenance.seg5) {
      // Seg2 111 + Seg5 20200 without a recognised description → same Seg6/Seg8 as Maintenance.
      maintenance = true;
      seg6 = er.maintenance.seg6;
      seg8 = er.maintenance.seg8;
    } else if (ap) {
      // Customer / APALLOC from RealEstatePool (kept, single customer, APALLOC + WH Seg8, or unknown).
      seg6 = ap.seg6 || seg6;
      seg8 = ap.seg8 || companyLoc;
    } else {
      const seg8Exception = cfg.seg8KeepPoCustomers.includes(seg6);
      const poSeg8 = isForbiddenDefaultLike("seg8", po[7]) ? "" : po[7];
      seg8 = seg8Exception ? (poSeg8 || companyLoc) : (companyLoc || poSeg8 || "");
    }
    if (ctx.car && !ctx.rental) {
      seg9 = ctx.car.fleet || cfg.carRule.missingFleet;
      if (ctx.car.capital) {
        // Capital purchase (balance sheet): Seg6 / Seg8 as on the PO (e.g. 99999999 / AA99999).
        seg6 = upper(po[5]) || seg6;
        seg8 = ctx.car.capitalSeg8 || cfg.carRule.capitalSeg8;
      }
      if (!ctx.car.capital) {
        // Car damage repair / periodic maintenance: no default segments.
        seg8 = companyLoc || cfg.carRule.missingLocation;
        if (cfg.carRule.defaultSeg6.includes(upper(seg6)) || upper(seg6) === cfg.apallocRule.missingCustomer) {
          seg6 = ctx.car.manualClientByBlock.get(block.join(".")) || cfg.carRule.missingCustomer;
        }
      }
      if (ctx.car.customerBlocks.has(block.join("."))) seg6 = cfg.carRule.missingCustomer;
    }
    if (ctx.forbiddenCustomer && upper(seg6) === upper(ctx.forbiddenCustomer.seg6)) {
      seg6 = cfg.forbiddenCustomerPlaceholder;
    }
    // Forbidden default-like Seg6 (e.g. 99999998): capital purchase -> valid default 99999999,
    // otherwise the customer must be identified.
    if (isForbiddenDefaultLike("seg6", seg6)) {
      seg6 = (ctx.car && ctx.car.capital) ? "99999999" : cfg.forbiddenCustomerPlaceholder;
    }

    if (block[0] !== cfg.defaults.seg2 && !maintenance && !cfg.seg2ExceptionCustomers.includes(seg6)) {
      notes.push(`Seg2 ${block[0]} is not the usual ${cfg.defaults.seg2} and no Maintenance/Full Service, BOERENTO, HELIPORT or OOKTN context was detected.`);
    }
    return { segments: [seg1, ...block, seg6, seg7, seg8, seg9, seg10], maintenance, notes };
  }

  // ==========================================================
  // Per-group evaluation (PO engine)
  // ==========================================================
  function evaluatePOCombination(group, ctx) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    const er = cfg.equipmentRules;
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
    let candidates = calculateCandidateEvidence(poBlock, historyMatches, manualMatches);
    const ruleRejected = [];
    const ruleNames = [];

    // ---- Business rule 1: Consumables_PO + Pass On Customer ----
    // ---- Rule 0a: GL 6100000 packing Seg4 follows the customer ----
    // Consumables_PO: Seg4 on GL 6100000 depends on RC/NRC (Pass On Customer) → handled by the RC/NRC rule.
    const pcr = cfg.passOnCustomerRule;
    const isConsumables = pcr && pcr.enabled &&
      supplierTypeList(ctx.supplier).some(t => pcr.supplierTypes.some(x => x.toLowerCase() === t.toLowerCase()));
    const pk = isConsumables ? { candidates, changed: false } : applyPackingCustomerRule(candidates, seg6);
    candidates = pk.candidates;
    if (pk.changed) {
      ruleNames.push("Packing customer rule");
      notes.push(`GL 6100000 (packing): Seg4 ${pk.target} for customer ${seg6} (601101 only for DELONGHI / KITCHENA).`);
    }

    // ---- Rule 0b: overhead clients — Seg6 decides Seg5 ----
    const oh = POSTING_RECOMMENDER_CONFIG.overheadClientRule;
    if (oh && oh.enabled && po && Object.prototype.hasOwnProperty.call(oh.map, seg6)) {
      const target = oh.map[seg6] || (oh.defaultSeg5Placeholders.includes(po[4]) ? null : po[4]);
      if (target) {
        const r = remapCandidates(candidates, b => b[3] === target ? b : [b[0], b[1], b[2], target]);
        candidates = r.candidates;
        ruleNames.push("Overhead client rule");
        notes.push(`Client ${seg6} → Seg5 ${target}${oh.map[seg6] ? "" : " (from PO)"}.`);
      }
    }

    // ---- Rule 0c: description-driven GL (inspection, high-worker rental) ----
    POSTING_RECOMMENDER_CONFIG.descriptionAccountRules.forEach(dr => {
      if (!itemDescriptions.some(d => dr.patterns.some(p => p.test(d)))) return;
      if (dr.onlyIfPoSeg4 && !(po && dr.onlyIfPoSeg4.includes(po[3]))) return;
      const r = remapCandidates(candidates, b => [b[0], dr.seg3 || b[1], dr.seg4 || b[2], dr.seg5 || b[3]]);
      candidates = r.candidates;
      if (!candidates.length && po) candidates = calculateCandidateEvidence([po[1], dr.seg3 || po[2], dr.seg4 || po[3], dr.seg5 || po[4]], [], []);
      ruleNames.push(dr.name);
      notes.push(`${dr.name}: GL ${dr.seg3}${dr.seg4 ? " / Seg4 " + dr.seg4 : ""}${dr.seg5 ? " / Seg5 " + dr.seg5 : ""}.`);
    });

    // ---- Rule 0d: building cost type from PO Seg4 (603106 → 11001, 603602 → 12001) ----
    const bc = POSTING_RECOMMENDER_CONFIG.buildingCostRule;
    if (bc && bc.enabled && po && bc.seg4ToSeg5[po[3]] && po[1] === bc.seg2 &&
        !bc.excludedSeg6.includes(seg6) && isDefaultSeg9(po[8])) {
      const s4 = po[3], s5 = bc.seg4ToSeg5[s4];
      const r = remapCandidates(candidates, b => (bc.seg4ToSeg5[b[2]] ? [b[0], b[1], s4, s5] : b));
      candidates = applyHardRule(r.candidates, ruleRejected,
        b => b[2] === s4 && b[3] === s5,
        `Building cost rule: PO Seg4 ${s4} → Seg5 ${s5}`,
        [[po[1], po[2], s4, s5]], "Building cost rule");
      ruleNames.push("Building cost rule");
      notes.push(`Building cost type from PO: Seg4 ${s4} (${s4 === "603106" ? "one-time cost" : "damage"}) → Seg5 ${s5}.`);
    }

    // ---- Rental rule (PO Item Description starts with RENT) — detected before Pass On / equipment ----
    const rr = cfg.rentalRule;
    let rental = null;
    if (rr && rr.enabled && itemDescriptions.some(d => rr.itemDescriptionPattern.test(d))) {
      const yielded = (rr.yieldToRules || []).filter(n => ruleNames.includes(n));
      if (yielded.length) notes.push(`Rental rule not applied: ${yielded.join(", ")} already matched this Item Description.`);
      else rental = detectRentalContext(group.rows, itemDescriptions, po, ctx);
    }

    const passOnRule = rental ? null : getPassOnCustomerRule(ctx.supplier, group.rows, seg6, po, historyMatches);
    if (passOnRule) {
      const req = `GL ${passOnRule.seg3} + Seg4 ${passOnRule.allowedSeg4.join(" or ")}`;
      const ruleName = passOnRule.rc ? "Pass On Customer rule (RC)" : "No Pass On Customer rule (NRC)";
      ruleNames.push(ruleName);
      notes.push(passOnRule.rc
        ? `RC — Pass On Customer (${passOnRule.passOn.join(", ")}), ${passOnRule.materialType} (from ${passOnRule.basis}) → ${req}` +
          (passOnRule.special && passOnRule.materialType === "packing material" ? " (DELONGHI / KITCHENA)." : ".")
        : `NRC — Pass On Customer is empty on the PO, ${passOnRule.materialType} (from ${passOnRule.basis}) → ${req}.`);
      const base = poBlock || [cfg.defaults.seg2, passOnRule.seg3, "", "12001"];
      candidates = applyHardRule(candidates, ruleRejected,
        b => passOnRule.allowedSeg3.includes(b[1]) && passOnRule.allowedSeg4.includes(b[2]),
        `${ruleName}: ${req}`,
        passOnRule.allowedSeg4.map(s4 => [base[0], passOnRule.seg3, s4, base[3]]),
        ruleName);
      if (po && (!passOnRule.allowedSeg3.includes(po[2]) || !passOnRule.allowedSeg4.includes(po[3]))) {
        warnings.push(`PO GL ${po[2]} / Seg4 ${po[3]} does not follow the ${passOnRule.rc ? "RC" : "NRC"} rule (expected ${req}).`);
      }
    }

    // ---- Business rule 2: Maintenance_PO equipment (Maintenance / Full Service, Damage Repair) ----
    const equipment = rental ? null : detectEquipmentCategory(ctx.supplier, group.rows, itemDescriptions, po, ctx.company);
    if (equipment && equipment.conflict) {
      warnings.push("The PO lines of this distribution mix Maintenance & Repair, Full Service and/or Damage Repair descriptions — they must be posted on different combinations. Split the lines.");
    } else if (equipment) {
      const eqBlockText = `${equipment.block[0]}.${er.allowedSeg3.join("/")}.${equipment.block[2]}.${equipment.block[3]}`;
      ruleNames.push(`${equipment.label} rule`);
      notes.push(equipment.type !== "damage"
        ? `${equipment.label} (from Item Description) → [BU].${eqBlockText}.${equipment.rule.seg6}.999.${equipment.rule.seg8}.[fleet number].99999. Seg5 20200 only with Seg2 111.`
        : `${equipment.label} (from Item Description) → [BU].${eqBlockText}.[customer].999.${equipment.seg8 || "[company location]"}.[fleet number].99999. The cost is allocated to the customer of the fleet equipment.`);
      candidates = applyHardRule(candidates, ruleRejected,
        b => blockMatchesEquipment(b, equipment),
        `${equipment.label} rule: Seg2–Seg5 must be ${eqBlockText} (History before the rule change may differ)`,
        [equipment.block],
        `${equipment.label} rule`);
      if (!equipment.fleet) {
        warnings.push(`Seg9 fleet number is mandatory for ${equipment.label} but was not found on the PO (Seg9 / PROJECT). Add it; if it is missing in Oracle, raise a ticket.`);
      }
      if (equipment.type === "damage" && !equipment.customer) {
        warnings.push("Damage Repair: Seg6 must be the customer of the fleet equipment — identify it from the fleet number (PO Seg6 is empty or a default value).");
      }
    }

    if (rental) {
      const rb = rental.block.join(".");
      ruleNames.push("Rental rule");
      notes.push(`Rental (Item Description starts with RENT) → [BU].${rb}.[customer].999.[company location].[fleet number].99999; ` +
        `fleet from ${rental.fleetSource || "—"}, period from ${rental.periodSource || "—"}.`);
      candidates = applyHardRule(candidates, ruleRejected,
        b => b.join(".") === rb,
        `Rental rule: Seg2–Seg5 must be ${rb}`,
        [rental.block], "Rental rule");
      rental.warnings.forEach(w => warnings.push(w));
      rental.notes.forEach(n => notes.push(n));
    }

    const ranked = rankSegmentCombinations(candidates);
    rankSegmentCombinations(ruleRejected);
    // CarRepair_PO / car Capital Purchase: fleet number (Seg9) and customer placeholder (Seg6).
    const car = (rental || (equipment && !equipment.conflict)) ? null : detectCarContext(group.rows, itemDescriptions, po, manualMatches, ctx);
    if (car) {
      ruleNames.push(car.capital ? "Capital purchase car rule" : "CarRepair rule");
      car.warnings.forEach(w => warnings.push(w));
      car.notes.forEach(n => notes.push(n));
      if (!car.capital && po) {
        if (cfg.carRule.defaultSeg8.includes(upper(po[7])) || isForbiddenDefaultLike("seg8", po[7]))
          warnings.push(`PO Seg8 ${po[7]} is a default value — not allowed for car repair / maintenance. Use the company location ${str(ctx.company?.CompanyLocation) || "(Company.CompanyLocation missing)"}.`);
        if (cfg.carRule.defaultSeg6.includes(upper(po[5])))
          warnings.push(`PO Seg6 ${po[5] || "empty"} is a default value — not allowed for car repair / maintenance.`);
        if (!str(ctx.company?.CompanyLocation)) warnings.push("Company.CompanyLocation is missing for the detected company — Seg8 cannot be set.");
      }
      if (car.customerManualLabels.length) {
        warnings.push(`Manual (${car.customerManualLabels.join("; ")}) requires the customer: identify Seg6 manually from the driver assigned to the car in the period when it was damaged.`);
      }
    }
    // APALLOC (not for equipment maintenance / damage rules) and forbidden customers
    // Customer / location from the warehouse — not for Maintenance & Repair / Full Service (Seg6 99999999 by rule).
    const isEquipmentMaint = equipment && !equipment.conflict && equipment.type !== "damage";
    const apalloc = (isEquipmentMaint || rental || car) ? null : resolveApalloc(group.rows, po, ctx.realEstate, ctx.company);
    if (apalloc) {
      ruleNames.push(apalloc.mode === "kept" ? "APALLOC (kept)" : apalloc.mode === "customer" ? "Warehouse customer rule" : "APALLOC rule");
      if (apalloc.note) notes.push(apalloc.note);
      if (apalloc.warning) warnings.push(apalloc.warning);
    }
    const forbiddenCustomer = forbiddenCustomerRule(ctx.supplier, apalloc ? apalloc.seg6 : seg6);
    if (forbiddenCustomer) {
      ruleNames.push(`Forbidden customer rule (${forbiddenCustomer.seg6})`);
      warnings.push(forbiddenCustomer.message);
    }
    const cctx = { company: ctx.company, poSegments: po, seg6, manualMatches, equipment, apalloc, forbiddenCustomer, rental, car };

    const valid = [], rejected = [];
    ranked.forEach(c => {
      const comp = composeCombination(c.block, cctx);
      const reasons = validateAgainstSOP(comp.segments, ctx.company?.CompanyLocation);
      const entry = Object.assign(c, { combination: comp.segments, composeNotes: comp.notes, maintenance: comp.maintenance, sopReasons: reasons });
      (reasons.length ? rejected : valid).push(entry);
    });
    ruleRejected.forEach(c => {
      const comp = composeCombination(c.block, cctx);
      const reasons = [c.ruleReason].concat(validateAgainstSOP(comp.segments, ctx.company?.CompanyLocation));
      rejected.push(Object.assign(c, { combination: comp.segments, composeNotes: comp.notes, maintenance: comp.maintenance, sopReasons: reasons }));
    });

    const top = valid[0] || null;
    let level = top ? classifyConfidence(top.confidence, top.support) : cfg.insufficientLabel;
    if (top && top.ruleDerived) {
      level = cfg.ruleBasedLabel;
      if (valid.filter(v => v.ruleDerived).length > 1) warnings.push(`${top.ruleSource}: several allowed values without History support — choose the correct one.`);
    } else if (top && valid[1] && (top.confidence - valid[1].confidence) < cfg.closeCallMargin &&
        level !== cfg.insufficientLabel && level !== "Low") {
      level = "Low";
      warnings.push("Two or more combinations have similar support — review the alternatives.");
    }

    // Rental: Seg2–Seg5 are fixed by the rule → "Rule-based" unless a customer / fleet is missing
    // or a fleet from the invoice is not in PoolEquipment.
    if (top && rental && top.key === rental.block.join(".") && level === cfg.insufficientLabel) level = cfg.ruleBasedLabel;
    if (top && rental && rental.entries.some(e => e.unconfirmed ||
        [cfg.rentalRule.missingCustomer, cfg.rentalRule.missingFleet].includes(e.seg6) ||
        [cfg.rentalRule.missingCustomer, cfg.rentalRule.missingFleet].includes(e.seg9))) level = cfg.insufficientLabel;
    // RC/NRC rule: the PO block is the only allowed candidate → rule-based, not "insufficient".
    if (top && passOnRule && top.fromPO && !top.support && level === cfg.insufficientLabel) {
      level = cfg.ruleBasedLabel;
      top.ruleSource = passOnRule.rc ? "Pass On Customer rule (RC)" : "No Pass On Customer rule (NRC)";
    }
    if (top && forbiddenCustomer) level = cfg.insufficientLabel;
    if (top && apalloc && apalloc.mode === "unknown" &&
        [cfg.apallocRule.missingCustomer, cfg.apallocRule.missingSeg8].some(v => top.combination.includes(v))) {
      level = cfg.insufficientLabel;
    }

    const poCand = ranked.concat(ruleRejected).find(c => c.fromPO);
    if (poCand) {
      const sopOnly = validateAgainstSOP(poCand.combination, ctx.company?.CompanyLocation);
      if (sopOnly.length) warnings.push(`The current PO combination violates the SOP validation rules: ${sopOnly.join("; ")}.`);
    }
    if (po && upper(po[0]) !== upper(ctx.company?.CompanyID)) {
      warnings.push(`PO Seg1 (${po[0]}) differs from the detected company (${ctx.company?.CompanyID}).`);
    }
    if (po) {
      ["seg6", "seg7", "seg8", "seg9"].forEach((k, i) => {
        if (isForbiddenDefaultLike(k, po[5 + i])) warnings.push(`PO ${SEGMENT_NAMES[5 + i]} ${po[5 + i]} is a default-like value that is not allowed — replaced in the recommendation.`);
      });
    }
    if (po && po[6] !== cfg.defaults.seg7 && !isForbiddenDefaultLike("seg7", po[6])) notes.push(`Seg7 ${po[6]} is not ${cfg.defaults.seg7} — this case is not covered by the engine; PO value kept.`);
    if (po && po[9] !== cfg.defaults.seg10) notes.push(`Seg10 ${po[9]} is not ${cfg.defaults.seg10} — this case is not covered by the engine; PO value kept.`);

    if (top) {
      if ((!equipment || equipment.conflict) && !rental && !car) {
        const fleetContext = top.maintenance || isDamageRepair(manualMatches) ||
          supplierTypeList(ctx.supplier).some(t => cfg.fleetSupplierTypes.includes(t));
        const seg9 = top.combination[8];
        if (fleetContext && seg9 === cfg.defaults.seg9) {
          warnings.push("Seg9 must contain the equipment fleet number for Maintenance/Full Service, Damage repair and CarRepair_PO invoices — PO has the default value.");
        } else if (!fleetContext && !isDefaultSeg9(seg9)) {
          warnings.push(`Seg9 is ${seg9} (not the default ${cfg.defaults.seg9}). If this is a project, the workflow says the invoice must NOT be posted.`);
        }
      }
      top.composeNotes.forEach(n => notes.push(n));

      if (seg6 && !top.maintenance && !equipment && !rental && top.historyRows.length >= cfg.minSupportRows) {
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

    // Rental: one full combination + Description per fleet / PoolEquipment row (Seg2–Seg5 of the rule).
    let rentalOut = null;
    if (rental) {
      const seg1 = upper(ctx.company?.CompanyID);
      const loc = str(ctx.company?.CompanyLocation) || str(po?.[7]);
      const seg7 = (po && po[6] && !isForbiddenDefaultLike("seg7", po[6])) ? po[6] : cfg.defaults.seg7;
      const seg10 = (po && po[9]) || cfg.defaults.seg10;
      const entries = rental.entries.map(e => {
        const combination = [seg1, ...rental.block, e.seg6, seg7, loc, e.seg9, seg10];
        return Object.assign({}, e, { combination, sopReasons: validateAgainstSOP(combination, ctx.company?.CompanyLocation) });
      });
      entries.filter(e => e.sopReasons.length).forEach(e =>
        warnings.push(`Rental entry ${e.combination.join(".")}: ${e.sopReasons.join("; ")}.`));
      rentalOut = { fleets: rental.fleets, fleetSource: rental.fleetSource, period: rental.period, periodSource: rental.periodSource, entries };
    }

    const changed = top && po ? top.combination.map((v, i) => upper(v) !== upper(po[i]) ? i : -1).filter(i => i >= 0) : [];

    return {
      poLines: group.rows.length,
      poNumbers: [...new Set(group.rows.map(r => str(r["PO Number"])))],
      itemDescriptions,
      poCombination: po,
      passOnRule: passOnRule ? { passOn: passOnRule.passOn, seg3: passOnRule.seg3, allowedSeg4: passOnRule.allowedSeg4, materialType: passOnRule.materialType } : null,
      equipment: equipment && !equipment.conflict ? { type: equipment.type, label: equipment.label, fleet: equipment.fleet, customer: equipment.customer } : null,
      rulesApplied: ruleNames,
      apalloc: apalloc ? { mode: apalloc.mode, wh: apalloc.wh, customers: apalloc.customers, seg6: apalloc.seg6, seg8: apalloc.seg8, month: apalloc.month } : null,
      forbiddenCustomer: forbiddenCustomer ? forbiddenCustomer.seg6 : null,
      rental: rentalOut,
      car: car ? { label: car.label, capital: car.capital, fleet: car.fleet, fleetSource: car.fleetSource,
                   customerManual: car.customerManualLabels.length > 0 } : null,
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
        ruleSource: top.ruleSource || (rental && level === cfg.ruleBasedLabel ? "Rental rule" : null),
        maintenanceApplied: !!top.maintenance
      } : null,
      alternatives: valid.slice(1, 1 + cfg.maxAlternatives).map(c => ({
        combination: c.combination, confidence: c.confidence, support: c.support, fromPO: c.fromPO, ruleDerived: !!c.ruleDerived
      })),
      rejected: rejected.map(c => ({ combination: c.combination, reasons: c.sopReasons, support: c.support, fromPO: c.fromPO })),
      warnings, notes
    };
  }

  function recommendForPO({ company, supplier, poRows, history, manualArray, realEstatePool, poolEquipment, invoiceText }) {
    const cfg = POSTING_RECOMMENDER_CONFIG;
    if (!Array.isArray(poRows) || !poRows.length) return { status: "skipped", reason: "No PO lines found for this invoice." };

    const historyPool = filterHistoryForContext(history, supplier?.["Supplier Name"], company.CompanyID);
    const idf = buildIdf(historyPool);
    const groups = groupPOLines(poRows);
    const ctx = { company, supplier, historyPool, idf, manualArray, realEstate: buildRealEstateIndex(realEstatePool),
                  poolEquipment: buildPoolEquipmentIndex(poolEquipment), invoiceText };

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

  function aliasAtStart(textUpper, alias) {
    if (!textUpper.startsWith(alias)) return false;
    if (alias.length >= 6) return true;
    const next = textUpper.charAt(alias.length);
    return !next || next === " ";
  }

  function aliasInText(textUpperNorm, alias) {
    if (GENERIC_CLIENT_NAMES.includes(alias) || alias.length < 4) return false;
    const re = alias.length >= 6
      ? new RegExp(`(?:^| )${alias}`)
      : new RegExp(`(?:^| )${alias}(?: |$)`);
    return re.test(textUpperNorm);
  }

  // ==========================================================
  // NPO — Transport_NPO
  // ==========================================================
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

    const coRe = /\bC\s*\/\s*O\b\s*:?\s*([A-Za-z][A-Za-z0-9&'.\- ]{1,40})/gi;
    let m;
    while ((m = coRe.exec(text)) !== null) {
      const cap = normUpper(m[1]);
      aliases.forEach(a => a.names.forEach(n => { if (aliasAtStart(cap, n)) add(a, 3, `“C/O ${m[1].trim().split(/\s+/)[0]}”`); }));
    }

    aliases.forEach(a => a.names.forEach(n => { if (aliasInText(textNorm, n)) add(a, 2, `name “${n}” in the invoice`); }));

    const supplierVat = str(supplier?.VAT).replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    aliases.forEach(a => a.numbers.forEach(code => {
      if (code.length < 4 || !text.includes(code)) return;
      const codeNorm = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      const isSupplierVat = supplierVat && (supplierVat.includes(codeNorm) || codeNorm.includes(supplierVat));
      add(a, isSupplierVat ? 1 : 2, isSupplierVat ? `number ${code} (= supplier VAT — supplier-level mapping)` : `client/debtor number ${code}`);
    }));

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
      return { combination: combo, client: c.entry.client, level: levelByScore[c.score] || "Low", basis, signals: c.signals, sopReasons: validateAgainstSOP(combo, loc) };
    };

    const candidates = clients.map(build);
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

    return { status: "ok", mode: "Transport_NPO", recommended: top, alternatives: valid.slice(1, 1 + cfg.maxAlternatives), rejected, warnings, notes };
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

    const rows = [];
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
                      combination: combo, basis, level, sopReasons: validateAgainstSOP(combo, loc) });
        };

        if (locRule) {
          // Location rule: when the location customer is cost-through (CT…), Seg9 = the operation
          // named in the trip text (Trip Purpose / Project) if certain, otherwise locRule.seg9 / COMPANY.
          const locIsCT = upper(locRule.seg6).startsWith(tv.costThroughPrefix);
          const locSeg9 = locIsCT ? (operation || locRule.seg9 || tv.costThroughDefaultSeg9) : (locRule.seg9 || d.seg9);
          const locBasis = `Location rule (${line.destination})` +
            (locIsCT ? ` — cost-through ${locRule.seg6}, Seg9 ${operation ? "= operation from trip text" : "= " + locSeg9 + " (operation not certain)"}` : "");
          push(locRule.seg5, locRule.seg6, locSeg9, 1, locBasis, "High");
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
    if (rows.some(r => r.basis.startsWith("Location rule") && r.combination[5].startsWith(tv.costThroughPrefix))) {
      notes.push(operation
        ? `Location rule (cost-through): operation ${operation} detected in the trip text → Seg9 ${operation}. Check it before posting.`
        : `Location rule (cost-through): no operation found in Trip Purpose / Project → Seg9 ${tv.costThroughDefaultSeg9}.`);
    }
    if (parsed.lines.some(l => l.travellers.length > 1)) notes.push("Shared lines (several travellers) are split equally between travellers, then by each traveller's PRES hours.");
    const vat = parseVatSummary(invoiceText);
    if (vat && vat.length > 1) notes.push(`Separate lines per VAT rate: ${vat.map(v => `${v.rate} on ${v.taxable}`).join(", ")} (fees at 21% keep the segments of their booking).`);
    if (isCreditNoteText(invoiceText)) notes.push("Credit note — post with the same segments as the original invoice.");

    return { status: "ok", mode: "Travel_NPO", lines: rows, combinations: valid, rejected, warnings: [...new Set(warnings)], notes };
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
          confidence: g.recommended?.confidence, level: g.recommended?.level,
          rules: g.rulesApplied, rejected: g.rejected.length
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
          html += `<div class="posting-rec-row"><span class="posting-rec-label">Match confidence:</span> ${levelBadge(cfg.ruleBasedLabel)} derived from the ${esc(r.ruleSource || "business rule")}, no History/Manual support</div>`;
        } else {
          const lvlClass = "level-" + r.level.toLowerCase();
          html += `<div class="posting-rec-row"><span class="posting-rec-label">Match confidence:</span> <span class="posting-rec-badge ${lvlClass}">${pct(r.confidence)} — ${esc(r.level)}</span></div>`;
        }
        const diff = r.changed.length
          ? `Differs from the PO in ${r.changed.map(i => `${SEGMENT_NAMES[i]} (${esc(g.poCombination?.[i])} → ${esc(r.combination[i])})`).join(", ")}`
          : "Same as the current PO";
        html += `<div class="posting-rec-row"><span class="posting-rec-label">PO comparison:</span> ${diff}</div>`;
      }

      if (g.rental && g.rental.entries.length) {
        const th = 'style="text-align:left;padding:3px 6px;"';
        const td = 'style="padding:3px 6px;"';
        html += `<div class="posting-rec-row"><span class="posting-rec-label">Rental distribution entries:</span> fleet from ${esc(g.rental.fleetSource || "—")}, period ${esc(g.rental.period)} (${esc(g.rental.periodSource || "not found")})</div>`;
        html += `<table class="posting-rec-table" style="border-collapse:collapse;width:100%;font-size:12px;margin:4px 0;">
          <thead><tr style="background:var(--surface-blue);"><th ${th}>#</th><th ${th}>Fleet</th><th ${th}>Cost Center User</th>
          <th ${th}>Customer_Entity</th><th ${th}>Combination</th><th ${th}>Description</th></tr></thead><tbody>`;
        g.rental.entries.forEach((e, j) => {
          html += `<tr style="border-top:1px solid var(--line-soft);"><td ${td}>${j + 1}</td><td ${td}>${esc(e.fleet)}${e.unconfirmed ? " ⚠️ not in PoolEquipment" : ""}</td>
            <td ${td}>${esc(e.costCenterUser || "—")}</td>
            <td ${td}>${esc(e.customerEntity || "—")}${e.sameEntity === false ? " (CT)" : ""}</td>
            <td ${td}>${renderCombination(e.combination)}${e.sopReasons.length ? ` <span class="posting-rec-warning" style="display:inline;">${esc(e.sopReasons.join("; "))}</span>` : ""}</td>
            <td ${td}>${esc(e.description)}</td></tr>`;
        });
        html += `</tbody></table>`;
      }

      if (r) {
        const ev = [];
        if (g.rulesApplied && g.rulesApplied.length) ev.push(`Business rule(s) applied: ${esc(g.rulesApplied.join(", "))}`);
        if (g.car) ev.push(`${esc(g.car.label)}: fleet number ${esc(g.car.fleet || "not found")}${g.car.fleetSource ? ` (${esc(g.car.fleetSource)})` : ""}${g.car.customerManual ? ", customer to be identified from the assigned driver" : ""}`);
        if (g.equipment) ev.push(`${esc(g.equipment.label)}: fleet number ${esc(g.equipment.fleet || "not found")}${g.equipment.type === "damage" ? `, customer ${esc(g.equipment.customer || "not found")}` : ""}`);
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

  // ==========================================================
  // Month-end closing locks (Tools menu)
  // When a report is finalised, invoices that would land in it must not be posted.
  // A lock is ACTIVE when it is switched on in this browser (Tools menu, localStorage)
  // OR in the shared file json/ClosingLocks.json (central switch for all users).
  // Matching is done on the recommended combination(s) AND on the current PO combination.
  // ==========================================================
  const CLOSING_LOCKS = [
    {
      id: "consumablesRC",
      label: "Consumables Report (RC)",
      message: "Do not post any RC invoices for the reporting month! (Consumables Report is closed)",
      seg4: ["609007", "601101", "607598", "605039"],
      // 601101 is RC only for DELONGHI / KITCHENA; for other customers it is NRC packing.
      seg4OnlyForSeg6: { "601101": ["DELONGHI", "KITCHENA"] }
    },
    {
      id: "gildanRC",
      label: "GILDAN Consumables Report",
      message: "Do not post any GILDAN RC invoices for the reporting month! (GILDAN Consumables Report is closed)",
      seg4: ["609007", "607598", "605039"],
      seg6: ["GILDAN"]
    },
    {
      id: "ico",
      label: "ICO Reports (CT customers)",
      message: "Do not post any CT (intercompany) invoices for the reporting month! (ICO Reports are closed)",
      seg6Prefix: "CT"
    }
  ];
  const CLOSING_STORAGE_KEY = "postingRecommender.closingLocks";
  const CLOSING_CENTRAL_URL = "json/ClosingLocks.json";
  const closingLocal = {};
  let closingCentral = {};
  let closingCentralInfo = null;
  try {
    const saved = JSON.parse((global.localStorage && global.localStorage.getItem(CLOSING_STORAGE_KEY)) || "{}");
    CLOSING_LOCKS.forEach(l => { closingLocal[l.id] = saved[l.id] === true; });
  } catch (_) { /* storage blocked — all locks off locally */ }

  function notifyClosingLocks() {
    try { global.dispatchEvent && global.dispatchEvent(new Event("closing-locks-changed")); } catch (_) { }
  }

  // Central file format: { "consumablesRC": true, "gildanRC": false, "ico": true, "period": "2026-11", "updatedBy": "Name" }
  function setCentralClosingLocks(data) {
    closingCentral = {};
    if (data && typeof data === "object") {
      CLOSING_LOCKS.forEach(l => { closingCentral[l.id] = data[l.id] === true; });
      closingCentralInfo = { period: data.period || null, updatedBy: data.updatedBy || null };
    }
    notifyClosingLocks();
  }

  function setClosingLock(id, on) {
    if (!CLOSING_LOCKS.some(l => l.id === id)) return false;
    closingLocal[id] = !!on;
    try { global.localStorage && global.localStorage.setItem(CLOSING_STORAGE_KEY, JSON.stringify(closingLocal)); } catch (_) { }
    notifyClosingLocks();
    return closingLocal[id];
  }

  // [{ id, label, local, central, active }]
  function getClosingLocks() {
    return CLOSING_LOCKS.map(l => ({
      id: l.id, label: l.label,
      local: !!closingLocal[l.id], central: !!closingCentral[l.id],
      active: !!closingLocal[l.id] || !!closingCentral[l.id]
    }));
  }

  function lockMatches(lock, seg) {
    if (!Array.isArray(seg) || seg.length < 6) return false;
    const s4 = str(seg[3]), s6 = upper(seg[5]);
    if (lock.seg4 && !lock.seg4.includes(s4)) return false;
    if (lock.seg4OnlyForSeg6 && lock.seg4OnlyForSeg6[s4] && !lock.seg4OnlyForSeg6[s4].includes(s6)) return false;
    if (lock.seg6 && !lock.seg6.includes(s6)) return false;
    if (lock.seg6Prefix && !s6.startsWith(lock.seg6Prefix)) return false;
    return true;
  }

  // Collects the combinations of a result: recommended (also "for reference"), PO, Travel/Transport lines.
  function resultCombinations(result) {
    const out = [];
    const add = (seg, source) => { if (Array.isArray(seg)) out.push({ seg, source }); };
    if (!result || result.status !== "ok") return out;
    if (result.mode === "PO") {
      (result.groups || []).forEach((g, i) => {
        const tag = (result.groups.length > 1 ? `PO distribution ${i + 1} — ` : "");
        add(g.recommended && g.recommended.combination, tag + "recommended");
        add(g.poCombination, tag + "current PO");
        ((g.rental && g.rental.entries) || []).forEach((e, j) => add(e.combination, `${tag}rental entry ${j + 1} (${e.fleet})`));
      });
    } else if (result.mode === "Transport_NPO") {
      add(result.recommended && result.recommended.combination, "recommended");
    } else if (result.mode === "Travel_NPO") {
      (result.lines || []).forEach(l => add(l.combination, `line ${l.line} (${l.traveller})`));
    }
    return out;
  }

  // [{ lock, sources: [..] }] for every ACTIVE lock that matches the result.
  function checkClosingLocks(result) {
    const combos = resultCombinations(result);
    const hits = [];
    CLOSING_LOCKS.forEach(lock => {
      if (!closingLocal[lock.id] && !closingCentral[lock.id]) return;
      const sources = [...new Set(combos.filter(c => lockMatches(lock, c.seg)).map(c => c.source))];
      if (sources.length) hits.push({ lock, sources, central: !!closingCentral[lock.id] });
    });
    return hits;
  }

  function renderClosingLockBanner(result) {
    const hits = checkClosingLocks(result);
    if (!hits.length) return "";
    return hits.map(h => `<div class="posting-rec-closing-lock" role="alert" style="margin:0 0 8px;padding:8px 10px;border-radius:5px;background:#b00020;color:#fff;font-weight:700;">` +
      `⛔ ${esc(h.lock.message)}` +
      `<div style="font-weight:400;font-size:11px;margin-top:3px;">Matched on: ${esc(h.sources.join("; "))}` +
      `${h.central ? ` · set centrally${closingCentralInfo && closingCentralInfo.period ? " for " + esc(closingCentralInfo.period) : ""}` : " · set in Tools menu"}</div></div>`).join("");
  }

  // Load the shared switch file once (optional — missing file = no central locks).
  try {
    if (typeof global.fetch === "function" && global.location && /^https?:|^file:/.test(global.location.protocol)) {
      global.fetch(CLOSING_CENTRAL_URL, { cache: "no-store" })
        .then(r => (r.ok ? r.json() : null))
        .then(d => { if (d) setCentralClosingLocks(d); })
        .catch(() => { /* no central file */ });
    }
  } catch (_) { }

  function renderPostingRecommendation(result) {
    if (!result || result.status === "disabled") return "";
    if (result.status !== "ok") {
      return `<div class="posting-rec-card posting-rec-muted">🧮 Posting recommendation not available: ${esc(result.reason || result.error || "")}</div>`;
    }
    let html;
    if (result.mode === "Transport_NPO") html = renderTransport(result);
    else if (result.mode === "Travel_NPO") html = renderTravel(result);
    else html = renderPO(result);
    // Closing-lock banner(s) at the very top of the card.
    const banner = renderClosingLockBanner(result);
    return banner ? html.replace(/(<div class="posting-rec-card"[^>]*>)/, `$1${banner}`) : html;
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
    // Month-end closing locks
    getClosingLocks, setClosingLock, setCentralClosingLocks, checkClosingLocks,
    repairMojibake, getPassOnCustomerRule, applyPackingCustomerRule, detectEquipmentCategory,
    isForbiddenDefaultLike, parseWarehouseRefs,
    buildPoolEquipmentIndex, detectCarContext, extractCarFleets, detectRentalContext, detectRentalPeriod, extractFleetsFromText, findFleetsOnInvoice, buildRealEstateIndex, matchWarehouse, resolveApalloc, forbiddenCustomerRule,
    // NPO helpers
    detectTransportClients, recommendTransportNPO, recommendTravelNPO,
    parseTravelLines, findPresEmployee, presClientShares, parseVatSummary, approverSeg6
  };
})(typeof window !== "undefined" ? window : globalThis);
