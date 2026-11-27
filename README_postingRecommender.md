# Posting Recommender — README

Decision-support engine for the **Posting Segments** section of the AP invoice-posting application.
It shows the most supported posting segment combination **above the Manual table**.

| Supplier type | What the engine does |
|---|---|
| `*_PO` | Compares the PO with the **Manual** and **History** tables and recommends the best Seg2–Seg5 block per PO distribution |
| `Transport_NPO` | Fixed RC template + client (Seg6) detected from the invoice and its attachments |
| `Travel_NPO` | Per traveller line: Seg4 from the service, Seg5/Seg6 from PRESfile (split by hours) or the location rule |
| Other `*_NPO` | Not covered yet — a grey note is shown |

> The engine never posts, overwrites, or selects anything. The user always confirms the final combination.

---

## 1. Files

| File | Role |
|---|---|
| `postingRecommender.js` | The engine: configuration, SOP rules, business rules, PO/Transport/Travel logic, rendering, back-test, on/off switch |
| `script.js` | Loads `cons_GroupSupplierSegments_qry.json` at startup; calls the engine before the Manual table is rendered; menu handler. NPO needs the patch in `script.js_patch_postingRecommender_NPO.txt` |
| `index.html` | `<script src="postingRecommender.js" defer>` (before `script.js`); menu item **Tools → Posting recommendation** |
| `style.css` | `.posting-rec-*` styles for the recommendation card |

Data used (folder `json/`): `cons_GroupSupplierSegments_qry.json` (History), `Manual.json`, `PO_group_qry.json`, `Company.json`, `Supplier.json`, `Approver.json`, `PRESfile.json`.
History is exported from Access in Windows-1252; the app reads UTF-8 and Windows-1252. Double-encoded text (e.g. `GEÃƒÂMPREGNEERDE`) is repaired before matching and display.

---

## 2. Turning the engine on / off

| Method | Effect |
|---|---|
| **Tools → Posting recommendation** | Toggles the engine (✔ on / ✖ off). Remembered in the browser (`localStorage` key `postingRecommender.enabled`). Off removes the card immediately; on applies from the next processed invoice. |
| `enabled: false` in `POSTING_RECOMMENDER_CONFIG` | Default for a browser with no saved choice. |
| `transportNPO.enabled` / `travelNPO.enabled` = `false` | Switches off one NPO engine only. |
| Remove the script tag | Full rollback; the rest of the app works as before. |

Reset the saved choice: `localStorage.removeItem("postingRecommender.enabled")` in the browser console.

---

## 3. When it runs

On every **Process invoice**, before the Manual table is written into `#manualSugest`, if the engine is enabled and a company was detected.
Any error inside the engine is caught and never blocks the Manual table or the rest of the workflow.

---

## 4. `_PO` invoices

### 4.1 Grain
One evaluation per **distinct PO Distribution combination** (max 3, those with most PO lines).

### 4.2 Segment roles

| Segment | Rule |
|---|---|
| Seg1 | `Company.CompanyID` |
| **Seg2–Seg5** | **Predicted as one block** from PO + History + Manual evidence, filtered by business and SOP rules |
| Seg6 | PO value (fallback: PO `Customer`). **Maintenance / Full-service: `99999999`** |
| Seg7 | PO value; note if not `999` |
| Seg8 | `Company.CompanyLocation`; PO value kept for BOERENTO, HELIPORT, OOKTN, APALLOC. **Maintenance / Full-service: `BE94010`** |
| Seg9 | PO value. Warning if the fleet number is missing (Maintenance/Full Service, Damage repair, CarRepair_PO) or a project is present |
| Seg10 | PO value; note if not `99999` |

Maintenance / Full-service is detected by a Manual label match (`FULL SERVICE`, `MAINTENANCE & REPAIR`) **or** Seg2 `111` + Seg5 `20200`.
Example: `CLA.111.6121030.603201.20200.99999999.999.BE94010.6501041.99999`.

### 4.3 Evidence
1. **History** — same supplier, `Company = CompanyID`, `SumOfAmount > 0`, GL starting with 6 or 7, Seg2 ≠ 999. Similarity: 1 for identical normalized text, otherwise IDF-weighted token overlap.
2. **Manual** — rows from `getManual()`, excluding `All` / `*exp` types and rows with non-numeric Seg2–Seg5.
3. **PO** — current PO Seg2–Seg5 = one vote. Candidate, not ground truth.

### 4.4 Consumables_PO with Pass On Customer
Applies when `SupplierType` contains `Consumables_PO` and the PO has a **Pass On Customer**. The material type comes from the **PO Seg4**:

| PO Seg4 | Material type | Allowed Seg4 |
|---|---|---|
| `609007` / `601101` | Packing material | `609007`; **`601101`** for DELONGHI / KITCHENA |
| Any other (e.g. `607508`) | Small materials | `607598` |

Other Seg4 candidates are rejected; without History support the candidate is derived from the PO (**Rule-based**). A warning is shown when the PO Seg4 does not follow the rule.

### 4.5 Match confidence
```
votes      = Σ History similarity × weights.history + Σ Manual coverage × weights.manual + weights.po (PO block)
share      = votes / total votes
strength   = min(1, supporting rows / minSupportRows)
confidence = share × strength          (0–100 %, evidence score, not a probability)
```

| Level | Condition |
|---|---|
| High | ≥ 75 % and ≥ 3 supporting rows |
| Medium | ≥ 50 % |
| Low | ≥ 15 % — also when the top two are within 10 points |
| Rule-based | Built from the Pass On Customer rule without History/Manual support |
| Insufficient evidence | otherwise |

---

## 5. Transport_NPO

**Template (RC):** `CompanyID.141.6141030.605039.15001.<Seg6>.999.CompanyLocation.AA99999999.99999` — confirmed by 15 posted invoices (TransportNPOSegments.xlsx).

**Client (Seg6)** — searched in the invoice text including attachments:

| Signal | Level |
|---|---|
| `C/O <client>` in the address or on the lines (e.g. “C/O Gildan”, “KTN C/O NEC”) | High |
| Client name in the text (e.g. “GILDAN Kallo”, “KATOEN NATIE KITCHENAID”, CMR) | Medium |
| Client / debtor number from `Approver.json` (e.g. GLS `0560017647`) | Medium |
| Number equal to the **supplier's own VAT** (e.g. Maersk `NL809563241B01`) | Low + warning |
| Several clients with the same strength | Low + alternatives |
| No client | Insufficient evidence (`CLIENT?`) |

Seg6 = `Approver.Client` without the bracket part, uppercase, max 8 characters (Gildan → `GILDAN`, “VANTIVE (Atmosafe)” → `VANTIVE`).
If `Approver.Segments` holds a full combination (e.g. Polaris, POOL, BUVETEX) it is used as is; `Client: X; Project: Y` overrides Seg6/Seg9.

Notes on the card:
- NRC (605031) and Group Overheads (BUOVH/19012) are applied only after an approver rejection — never predicted.
- Post the whole invoice with separate lines per VAT rate (same segments). When a Peppol VAT summary is found, rates and taxable amounts are listed.
- Credit notes: same segments as the original invoice.

---

## 6. Travel_NPO

Lines are read from the BTS layout: `Description … Reiziger: … Bestemming: … Name: [CODE]`. Fee lines (e.g. `[HTLBF]`) follow their booking.

| Segment | Rule |
|---|---|
| Seg2 / Seg3 | `141` / `6151130` |
| Seg4 | `607002` for hotels (`HTL*`), `607001` for air, car, reissue, refunds, other |
| Seg5 / Seg6 | **Location rule first:** destination Douai or Lille → `20408.NONCOMPA`. Otherwise from **PRESfile** `_Kostenplaats` (CODE/**CLIENT**) of the traveller, latest month, split by hours |
| Seg7 / Seg8 / Seg10 | `999` / `CompanyLocation` / `99999` |
| Seg9 | `AA99999999`. Cost-through (Seg6 starts with `CT`): the operation if certain (e.g. “Start up VANTIVE” → `VANTIVE`), otherwise `COMPANY` |

PRES client → Seg5:

| Client | Seg5 |
|---|---|
| SALES / SOLUTION / BUOVH / COMPANY / SYSTEMS / OFFSHORE / NONCOMPA | 19003 / 19009 / 19012 / 19002 / 19010 / 19014 / 20408 |
| Any operational client | 12001 |

- **Traveller not in PRESfile** → `CT?` (cost-through, intercompany). The user replaces it with the CT entity (e.g. CTBAY, CTPLC, CTSMC); Seg9 = operation if certain, otherwise COMPANY. Level Low.
- **Several travellers on one line** → split equally, then by each traveller's PRES hours.
- **Name matching:** titles (Mr/Mrs/Ms) removed, extra given names allowed, one typo allowed in names of 5+ letters (CRUMP NICHALAS ↔ Crump Nicholas). Falls back to the app's `findPresEmployees()`.
- **Project on the invoice** (e.g. CGI-002207) → Seg9 stays `AA99999999` (note only).
- **Credit notes** → same segments as the original invoice.
- **Trophy** invoices are announced separately and are not handled by the engine.

Levels: High = location rule or one PRES cost centre; Medium = split over several PRES cost centres; Low = not in PRES or ambiguous name.

---

## 7. SOP validation (`SOP_AP_PO_draft.docx`)
Every candidate (PO and NPO) is checked against Seg6 → Seg5, Seg5 → allowed Seg4, BOERENTO/HELIPORT strict checks and Seg5 `20200` → Seg2 `111`.
**NONCOMPA now also allows Seg5 `20408`** (confirmed). Rules live in `SOP_RULES`.

---

## 8. Configuration (`POSTING_RECOMMENDER_CONFIG`)

| Key | Value | Meaning |
|---|---|---|
| `enabled`, `scope` | `true`, `"_PO"` | Default on/off; PO engine scope |
| `weights`, `levels`, `minHistorySimilarity`, `minManualCoverage`, `minSupportRows`, `closeCallMargin` | see §4.5 | PO scoring |
| `historyAccountPrefixes`, `historyExcludedSeg2` | `["6","7"]`, `["999"]` | P&L-only History |
| `maintenanceRule` | Seg6 `99999999`, Seg8 `BE94010` | Maintenance / Full-service |
| `passOnCustomerRule` | §4.4 | Consumables_PO |
| `transportNPO.template` | 141 / 6141030 / 605039 / 15001 | Transport RC template |
| `travelNPO` | §6 | Seg3/Seg4, overhead clients, CT handling, location rules |
| `debug` | `true` | Console group “🧮 Posting recommendation” (no personal data) |

---

## 9. Validation

### 9.1 PO engine — posted invoices (before the Pass On Customer and Maintenance rules)

| Month | Cases | Engine = posted (Seg2–Seg5) | PO = posted | High correct |
|---|---|---|---|---|
| October 2026 | 1,058 | 71 % | 47 % | 93 % |
| November 2026 (1–19) | 271 | 73 % | 55 % | 97 % |

Optimistic: 79–90 % of the tested lines already exist in History. Medium (53–57 %) is below the 75 % target — treat as “check carefully”.

### 9.2 Travel_NPO — 12 BTS invoices vs TravelNPOSegments.xlsx
Run on PDF text with a test PRES table built from the posted results (the real PRESfile was not available to the test):
- **11 of 12** match Seg4/Seg5/Seg6 (CT entity shown as `CT?`), incl. all 4 Douai invoices, the SALES/SOLUTION splits of 1028001 and 1027850, and Seg9 `VANTIVE` for 1027452/1027462.
- **1025411** (Skopje, 3 travellers, flights + hotels) was posted as one `607002.19002.COMPANY` line; the engine gives 607001/607002 per service and the travellers' own cost centres.

### 9.3 Transport_NPO
Client detection was tested on text patterns taken from the 13 invoices (C/O, shipper/sender, attachment routes, debtor number, supplier VAT). The full PDFs were not available to the test.

---

## 10. Known limitations
- Other `_NPO` types are not covered yet.
- The CT entity (CTBAY, CTPLC, CTSMC…) cannot be derived for travellers outside PRESfile — the user selects it.
- Group trips posted to one combination (e.g. 1025411) are not detected as such.
- History is pre-grouped (no dates / transaction IDs): no recency, row counts are not frequencies.
- One recommendation per PO distribution.
- The SOP is a draft; rule changes must be copied into `SOP_RULES`.

---

## 11. Regression checklist
1. Manual table: filters, column resizing, cross-match highlighting.
2. History table below; accented characters correct.
3. Menu toggle off → card disappears; on → returns on next process.
4. `_PO`: Maintenance invoice → Seg6 `99999999`, Seg8 `BE94010` highlighted.
5. Consumables_PO + Pass On Customer: packing → 609007 (601101 for DELONGHI/KITCHENA); small materials → 607598.
6. Transport_NPO: “C/O Gildan” → GILDAN High; GLS debtor 0560017647 → NEWERA Medium; Maersk → NEWERA Low + warning; no client → `CLIENT?`.
7. Travel_NPO: Douai hotel → `607002.20408.NONCOMPA`; traveller in PRES with one cost centre → High; not in PRES → `CT?` Low.
8. Other NPO types → grey “not covered yet” note.
9. Project warning, duplicate check, multi-period check unchanged.

---

## 12. Public API (`window.PostingRecommender`)
`recommendPostingSegments({company, supplier, poRows, history, manualArray, invoiceText, pres, approvers, detectedClients, presMatcher})` → result (`mode`: PO / Transport_NPO / Travel_NPO)
`renderPostingRecommendation(result)` → HTML · `setEnabled(on)` · `backtest(history, companyId)`
Helpers: `detectTransportClients`, `parseTravelLines`, `findPresEmployee`, `presClientShares`, `parseVatSummary`, `approverSeg6`, `validateAgainstSOP`, `getPassOnCustomerRule`, `repairMojibake`, and the PO helpers.

---

## Update v3 — confirmed rules (24/11/2026)

All rules run before ranking; candidates that break a hard rule are listed under "rejected by accounting rules".

| Rule | Condition | Effect |
|---|---|---|
| Packing customer rule (`packingCustomerRule`) | GL 6100000 | Seg4 601101 for DELONGHI / KITCHENA, 609007 otherwise |
| Pass On Customer rule (`passOnCustomerRule`) | Consumables_PO + Pass On Customer | Packing (PO GL 6100000, PO Seg4 609007/601101 or History mostly 6100000) → 6100000 + 609007/601101; small materials → 6121130 or 6151010 + 607598. Not for catering GL 6151160 |
| Overhead client rule (`overheadClientRule`) | PO Seg6 SALES / SOLUTION / BUOVH / SYSTEMS / COMPANY | Seg5 19003 / 19009 / 19012 / 19010; COMPANY keeps the PO Seg5 (e.g. 19002 team events) |
| Inspection (keuring) rule | Description contains KEURING / INSPECTIE and PO Seg4 603106/603602 | GL 6160090 |
| High-worker rental rule | HUUR + HOOG(TE)WERKER / SCHAARLIFT | 6110100.602209.12001 |
| Building cost rule (`buildingCostRule`) | PO Seg2 141, PO Seg4 603106 or 603602, no project, client not overhead/COMPANY/POOL | Seg4 from PO; 603106 → Seg5 11001, 603602 → Seg5 12001 |
| Equipment rules (`equipmentRules`) | Maintenance_PO | Maintenance & Repair 603201, Full Service 603203, Damage Repair 603603 (see above) |

### November 2026 test (v3, 598 cases, PO distribution included, History without the tested posting)

| Level | Cases | Engine correct | PO correct |
|---|---|---|---|
| High | 293 | **90 %** | 57 % |
| Medium | 91 | 58 % | 53 % |
| Low | 86 | 63 % | 66 % |
| Rule-based | 11 | 73 % | 0 % |
| Insufficient evidence | 109 | 61 % | 55 % |
| **Total** | 598 | **75 %** | **55 %** |

PO wrong → engine right: 147 · PO right → engine wrong: 31 · With History as delivered: 86 %.
Details: `Nov2026_PO_posting_check_v3.xlsx`.

Known inconsistency in the data: identical sprinkler / rack inspections (ANPI, STOW) were posted both on 6160090 and on 6121020 in November.
