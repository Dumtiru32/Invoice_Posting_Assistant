
    // ------------------------------
    //  Inline JSON tables
    // ------------------------------
    
    const tva = {
      "0%":{
        country: {
          BE: {
            "SZ":{
              operation:"Provision_NPO, Transport_NPO, Travel_NPO, TrainingPersonnel_PO",
              label: "Service Zero"
                },
            "SS-RC":{
              operation:"",
              label: "Services Standard - reverse charge"
                },
            "NL":{
              operation:"",
              label: "Non Liable"
                }        
              }
        },
        value: 0
      },
      "6%":{
        country: {
          BE: {
            "SL":{
              operation:"Coffee, Consumables_PO, Travel_PO, TeamEevent_PO, TrainingPersonnel_PO",
              label: "Services Low"
                },
            "SL100":{
              operation:"Personnel_party, TeamEevent_PO",
              label: "Services Standard - 100% non deductable"
                },      
              }
          },
          value: 6
          },
      "12%":{
        country: {
          BE: {
            "SM":{
              operation:"Consumables_PO",
              label: "Services Medium"
                },
            "SM100":{
              operation:"Personnel_party, TeamEevent_PO",
              label: "Services Standard - 100% non deductable"
                },    
              }
          },
          value: 12
          },
      "21%":{
        country: {
          BE: {
            "SS":{
              operation:"Bonus_PO, Services_PO, TeamEevent_PO, Transport_PO, Provision_PO, Provision_NPO, Transport_NPO, Software_PO, Travel_NPO, TrainingPersonnel_PO, Software_PO, RentEquipment_PO, Maintenance_PO",
              label: "Services Standard"
                },
            
            "SS100":{
              operation:"Personnel_party, TeamEevent_PO",
              label: "Services Standard - 100% non deductable"
                },       
            "SS-PM":{
              operation:"Goods, Consumables_PO, PalletRent_NPO, SmallMaterials_PO",
              label: "Services Standard - packing material"
                },
            "SS65":{
              operation:"CarRepair_PO",
              label: "Services Standard - 65% non deductable"
                },
            "IS":{
              operation:"Investments",
              label: "Investments Standard"
                },
            "IS-RC":{
              operation:"Investments",
              label: "Investments Standard - reverse charge"
                },
            "IS-RC100":{
              operation:"Investments",
              label: "Investment Standard - 100% non decuctable - reverse charge"
                } ,
            "IS65":{
              operation:"Investments, CarRepair_PO",
              label: "Investments Standard - 65% non decuctable"
                },
            "SS-RC":{
              operation:"Maintenance_PO, Consumables_PO",
              label: "Service Standard - reverse charge"
                }          
              }
          },
          value: 21
          }
    }

    //Tax Category
    const TAX_CATEGORY_MAP = {
      AE: "VAT Reverse Charge",
      E: "Exempt from Tax",
      S: "Standard rate",
      Z: "Zero rated goods",
      G: "Free export item, VAT not charged",
      O: "Service outside scope of tax"
    };

    // ------------------------------
    //  Core logic
    // ------------------------------
    document.getElementById("convertBtn")
    .addEventListener("click", decodeBase64ToPDF);

    document.getElementById("emtyButton")
    .addEventListener("click", emptyTextarea);

    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';
    
    //======= CHATBOT ========
    // ====== DOM elements ======
    
    const chat      = document.getElementById("ap-ai-chat");
    const messages  = document.getElementById("ap-ai-messages");
    const input     = document.getElementById("ap-ai-input");
    const sendBtn   = document.getElementById("ap-ai-send");
    const closeBtn  = document.getElementById("ap-ai-close");
    const minBtn    = document.getElementById("ap-ai-minimize");
    const dragBar   = document.getElementById("ap-ai-chat-drag");

    // ====== Open / Close / Minimize ======
   
    closeBtn.addEventListener("click", () => {
      chat.hidden = true;
    });
    let minimized = false;
    minBtn.addEventListener("click", () => {
      minimized = !minimized;
      chat.querySelector(".ap-ai-chat__messages").style.display = minimized ? "none" : "block";
      chat.querySelector(".ap-ai-chat__composer").style.display = minimized ? "none" : "grid";
    });

    // ====== Draggable (simple) ======
    (function makeDraggable(panel, handle) {
      let startX = 0, startY = 0, startLeft = 0, startTop = 0, dragging = false;
      handle.addEventListener("mousedown", (e) => {
        dragging = true;
        const rect = panel.getBoundingClientRect();
        startLeft = rect.left;
        startTop  = rect.top;
        startX = e.clientX;
        startY = e.clientY;
        document.body.style.userSelect = "none";
      });
      window.addEventListener("mousemove", (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        panel.style.left = Math.max(6, startLeft + dx) + "px";
        panel.style.top  = Math.max(6, startTop  + dy) + "px";
        panel.style.right = "auto";
        panel.style.bottom = "auto";
        panel.style.position = "fixed";
      });
      window.addEventListener("mouseup", () => {
        dragging = false;
        document.body.style.userSelect = "";
      });
    })(document.getElementById("ap-ai-chat"), dragBar);

    // ====== Utilities ======
    function appendUserMsg(text) {
      const el = document.createElement("div");
      el.className = "ap-ai-msg ap-ai-msg--user";
      el.textContent = text.trim();
      messages.appendChild(el);
      messages.scrollTop = messages.scrollHeight;
    }
    function appendBotMsg(html) {
      const el = document.createElement("div");
      el.className = "ap-ai-msg ap-ai-msg--bot";
      el.innerHTML = html;
      messages.appendChild(el);
      messages.scrollTop = messages.scrollHeight;
    }
    function setLoading(loading) {
      sendBtn.disabled = loading;
      input.disabled = loading;
      sendBtn.textContent = loading ? "Working…" : "Send";
    }

    // ====== Build the AI payload from your existing variables in script.js ======
    // This relies on variables you already fill inside script.js (Supplier, Company, Approver, PoData etc.).
    // We'll expose a helper on window from script.js to get the latest context (see Step 4).
    async function callValidate() {
      const ctx = window.buildAiContext ? window.buildAiContext() : null;
      if (!ctx) {
        appendBotMsg("<strong>⚠️ I couldn't gather invoice context.</strong><br>Process a PDF first, then try again.");
        return;
      }

      setLoading(true);
      try {
        const res = await fetch("http://127.0.0.1:5501/ai/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "validate_invoice", context: ctx })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        // Render a friendly summary
        let html = "<h4>AI Findings</h4>";
        if (data.summary?.status) html += `<div class="ap-ai-small"><strong>Status:</strong> ${data.summary.status}</div>`;

        if (Array.isArray(data.discrepancies) && data.discrepancies.length) {
          html += "<ul>";
          for (const d of data.discrepancies) {
            html += `<li><strong>${d.type || "Issue"}:</strong> ${d.message || ""}</li>`;
          }
          html += "</ul>";
        } else {
          html += "<div>No discrepancies reported in this test response.</div>";
        }

        if (data.actions?.primary) {
          html += `<div style="margin-top:8px;"><strong>Suggested action:</strong> ${data.actions.primary}</div>`;
          if (Array.isArray(data.actions.alternatives) && data.actions.alternatives.length) {
            html += `<div class="ap-ai-small">Alternatives: ${data.actions.alternatives.join(" | ")}</div>`;
          }
        }

        appendBotMsg(html);
      } catch (err) {
        appendBotMsg(`<strong>❌ Error:</strong> ${err.message}`);
      } finally {
        setLoading(false);
      }
    }

    // ====== Composer behavior ======
    
    let lastSent = "";

    sendBtn?.addEventListener("click", () => {
        const text = input.value.trim();
        if (!text || text === lastSent) return; // prevents duplicates

        lastSent = text;
        appendUserMsg(text);
        input.value = "";
        input.focus();
    });


      input?.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();

              // Do NOT trigger click() again if already sending
              if (!sendBtn.disabled) {
                  sendBtn.dispatchEvent(new Event("click"));
              }
          }
      });




    
    function emptyTextarea() {
        const textarea = document.getElementById("base64Input");
        textarea.value = "";     // Clear the content
      }

    
    /**
     * Convert Base64 (raw or data URL) to a Blob
     * @param {string} base64 - The Base64 string (may include data URL prefix).
     * @param {string} mimeType - e.g., "application/pdf"
     * @returns {Blob}
     */
    function base64ToBlob(base64, mimeType = "application/pdf") {
      // Strip surrounding whitespace
      let input = (base64 || "").trim();

      // If it's a data URL, strip the prefix: "data:...;base64,"
      const dataUrlPrefix = /^data:.*;base64,/i;
      if (dataUrlPrefix.test(input)) {
        input = input.replace(dataUrlPrefix, "");
      }

      // Remove any whitespace/newlines that may have been pasted
      input = input.replace(/\s+/g, "");

      // Basic validation
      if (!input) {
        throw new Error("No Base64 content found.");
      }

      // Decode Base64 → binary string
      // atob expects valid Base64; will throw if invalid.
      const binaryString = atob(input);

      // Convert binary string → Uint8Array
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }

      return new Blob([bytes], { type: mimeType });
    }

    /**
     * Trigger a download of a Blob in the browser.
     * @param {Blob} blob
     * @param {string} filename
     */
      function downloadBlob(blob, filename = "output.pdf") {
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          // Revoke the object URL shortly after to free memory
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }

        /**
         * Main entry point called by the button.
         * Reads Base64 from #base64Input, decodes to PDF, downloads it.
         */
        
        
        function decodeBase64ToPDF() {
          const textarea = document.getElementById("base64Input");
          const raw = textarea?.value || "";

          console.clear();

          console.log("Raw length:", raw.length);
          console.log("Raw first 100 chars:", raw.slice(0, 100));
          console.log("Raw last 100 chars:", raw.slice(-100));

          const cleaned = cleanBase64Strict(raw);

          console.log("Cleaned length:", cleaned.length);
          console.log("Cleaned first 100 chars:", cleaned.slice(0, 100));
          console.log("Cleaned last 100 chars:", cleaned.slice(-100));

          try {
            // 🔴 THIS LINE IS KEY
            const binary = atob(cleaned);
            console.log("atob SUCCESS ✅, binary length:", binary.length);

            // Verify PDF signature after decode
            console.log(
              "Decoded header:",
              binary.charCodeAt(0),
              binary.charCodeAt(1),
              binary.charCodeAt(2),
              binary.charCodeAt(3)
            );

            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }

            const blob = new Blob([bytes], { type: "application/pdf" });
            
            const url = URL.createObjectURL(blob);
            console.log("Blob URL:", url);

            // Open in new tab (strongest diagnostic)
            window.open(url, "_blank");


          } catch (e) {
            console.error("❌ atob FAILED:", e.message);
            alert("Base64 decode failed. Check console.");
          }
        }



        
        function cleanBase64(base64) {
          return base64
            // remove data URL if present
            .replace(/^data:application\/pdf;base64,/, "")
            // remove escaped characters from JSON
            .replace(/\\+/g, "")
            // remove whitespace and line breaks
            .replace(/\s+/g, "");
        }

        
        function base64ToBlob(base64, contentType = "") {
          const binary = atob(base64);
          const bytes = new Uint8Array(binary.length);

          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
          }

          return new Blob([bytes], { type: contentType });
        }
        
        function cleanBase64Strict(input) {
          return input
            // remove data URI if present
            .replace(/^data:application\/pdf;base64,/, "")
            // FIX JSON escaped Base64 (\+ \/)
            .replace(/\\\//g, "/")
            .replace(/\\\+/g, "+")
            // remove everything NOT Base64
            .replace(/[^A-Za-z0-9+/=]/g, "");
        }
        
        async function sendToOCR(base64) {
          const res = await fetch("http://localhost:5500/api/process-invoice", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ base64 })
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        }

// 1. SET WORKER PATH IMMEDIATELY
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';

document.getElementById("btnOcr").addEventListener("click", async () => {
  const btn = document.getElementById("btnOcr");
  const textarea = document.getElementById("base64Input");

  if (!textarea.value.trim()) {
    alert("Paste a Base64 PDF first.");
    return;
  }

  try {
    // Prevent double-click OCR jobs
    btn.disabled = true;
    btn.innerText = "Running OCR...";

    // Clean Base64 payload
    const cleaned = textarea.value
      .replace(/^data:.*;base64,/, "")
      .replace(/\s+/g, "");

    console.log("Sending Base64 length:", cleaned.length);

    const result = await sendToOCR(cleaned);

    if (result.error) {
      throw new Error(result.error);
    }

    // Download searchable PDF returned by server
    if (result.pdfBase64) {
      const link = document.createElement("a");
      link.href = "data:application/pdf;base64," + result.pdfBase64;
      link.download = "searchable_invoice.pdf";
      link.click();
    }

    if (result.textPreview) {
      document.getElementById("ocrPreview").textContent = result.textPreview;
    }

  } catch (err) {
    console.error("OCR failed:", err);
    alert("OCR failed: " + err.message);
  } finally {
    btn.disabled = false;
    btn.innerText = "Run OCR (server)";
  }
});

// Helper to ensure we get a valid Uint8Array
function getUint8ArrayFromBase64(base64) {
    const raw = base64.replace(/^data:application\/pdf;base64,/, "").trim();
    try {
        const binary = atob(raw);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes;
    } catch (e) {
        throw new Error("INVALID_BASE64_FORMAT");
    }
}
        
        // =========================
        // RUN OCR (SERVER-SIDE)
        // =========================

        /**
         * Main Architectural Entry Point
         * Differentiates between text-based and image-based PDFs.
         */
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';

async function convertAndProcessBase64(base64String) {
    try {
        // 1. Clean and Convert Base64 to Uint8Array
        const cleanedBase64 = base64String.replace(/^data:application\/pdf;base64,/, "").trim();
        const binaryString = atob(cleanedBase64);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }

        // 2. Pre-flight Check (Text Density)
        const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
        let extractedText = "";
        const pagesToAnalyze = Math.min(pdf.numPages, 2);

        for (let i = 1; i <= pagesToAnalyze; i++) {
            const page = await pdf.getPage(i);
            const content = await page.getTextContent();
            extractedText += content.items.map(it => it.str).join(" ");
        }

        const isRaster = extractedText.trim().length < 10;
        const originalUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));

        // 3. Dual-Stream Logic
        if (!isRaster) {
            return { status: "TEXT_BASED", originalFile: originalUrl, confidence: 100 };
        }

        // Triggering the OCR Rendering Stream
        const ocrResult = await performOCR(pdf); // Pass the loaded PDF object directly

        return {
            status: "RASTER_BASED",
            originalFile: originalUrl,
            processedTextFile: ocrResult.textBlobUrl,
            metadata: { confidence: ocrResult.confidence }
        };

    } catch (err) {
        console.error("Architectural Error:", err);
        return { error: err.message };
    }
}

      /**
       * Helper: Converts a PDF Page object into an Image Blob via Canvas
       */
      async function renderPageToImage(page) {
          const viewport = page.getViewport({ scale: 2.0 }); // Scale 2.0 improves OCR accuracy
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          
          canvas.height = viewport.height;
          canvas.width = viewport.width;

          await page.render({
              canvasContext: context,
              viewport: viewport
          }).promise;

          return new Promise((resolve) => {
              canvas.toBlob((blob) => resolve(blob), 'image/png');
          });
      }


        
      function getSupplierTypes(supplier) {
      if (!supplier || !supplier.SupplierType) return [];
      return supplier.SupplierType
        .split(/[;,]/)        // split by comma or semicolon
        .map(t => t.trim().toLowerCase())
        .filter(Boolean);
    }
    // Utility: normalize VAT number (remove BE prefix, dots, spaces, etc.)
    function normalizeVAT(value) {
      if (value == null) return "";
      return String(value)
         .trim()
         .toUpperCase()
         .replace(/^[A-Z]{2}/, "")  // remove country code prefix18    
         .replace(/[ÓÒÔÕÖ]/gi, "0")
         .replace(/[^0-9]/g, "")    // keep digits only20    
         .replace(/^0+/, "");       // remove leading zeros
    }

    function normalizeText(s) {
      return (s || "").toLowerCase().replace(/\b(nv|bv|bvba|sa|sprl|gmbh|ag|ltd|limited|inc)\b/g,"")
      replace(/[^a-z0-9]/g, "")
      .trim();
    }

    function normalizeHyphens(str) {
      return str
        .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, "-"); 
    }
    // Removes non‑breaking spaces and normalizes spacing
    function normalizeSpaces(str) {
      return String(str || "")
        .replace(/\u00A0/g, " ") // NBSP → normal space
        .replace(/\s+/g, " ")    // collapse whitespace
        .trim();
    }

    
    //Normalizes a PO core into safe canonical format (no PO prefix inside)
    function normalizePONumber(s) {
      if (!s) return "";

      return String(s)
        .toUpperCase()
        .replace(/\u00A0/g, " ")        // NBSP -> normal space
        .replace(/[\u2010-\u2015\u2212]/g, "-") // Unicode dashes -> "-"
        .replace(/[^A-Z0-9-]/g, "")     // remove non‑alphanumeric
        .replace(/-+/g, "-")            // collapse multiple dashes
        .replace(/^-|-$/g, "");         // trim leading/trailing dash
    }

    // Normalize "21 %", "21.0 %", "6,00 %" → "21%", "21%", "6%"
    function normalizeVatKey(vis) {
      if (!vis) return "";
      // keep digits + optional decimal/comma before %, then coerce to number (drops trailing .0/ ,00)
      const m = String(vis).match(/(\d+(?:[.,]\d+)?)\s*%/);
      if (!m) return "";
      const n = Number(m[1].replace(',', '.'));
      // Keep integer if .0, otherwise keep one decimal (e.g., 6.5) — adjust if you never expect decimals
      const asKey = Number.isInteger(n) ? `${n}%` : `${n}%`;
      return asKey;
    }

    // ------------------------------------------------------------
    // OVERPRINTED-GLYPH FIX (Peppol visual PDFs: BOMA, Jungheinrich, ...)
    // These PDFs draw the header values twice at the same position.
    // Sorting per-glyph items by x interleaves both copies:
    //   "17/11/2026" -> "1177//1111//22002266", "71543854" -> "7711554433885544".
    // removeOverprintedDuplicates() drops a text item when every character is
    // already present at the same x/y position (works even when the copies are
    // chunked differently, e.g. "EU"+"R" vs "E"+"U"+"R"). Real repeated digits
    // such as "11" or "00" are kept because they are one glyph width apart.
    // ------------------------------------------------------------
    function removeOverprintedDuplicates(entries) {
      const BUCKET = 2;
      const buckets = new Map();
      const kept = [];
      const charWidthOf = entry => entry.width > 0
        ? entry.width / Math.max(Array.from(entry.item.str).length, 1)
        : entry.fontHeight * 0.5;
      const nearbyKept = entry => {
        const b = Math.round(entry.y / BUCKET);
        return [b - 1, b, b + 1].flatMap(key => buckets.get(key) || []);
      };
      const isCharCovered = (char, x, entry, candidates) => candidates.some(previous => {
        if (Math.abs(previous.y - entry.y) > Math.max(1, entry.fontHeight * 0.3)) return false;
        const previousChars = Array.from(previous.item.str);
        const previousCharWidth = charWidthOf(previous);
        const index = Math.round((x - previous.x) / previousCharWidth);
        if (index < 0 || index >= previousChars.length) return false;
        const tolerance = Math.max(0.6, Math.min(previousCharWidth * 0.5, entry.fontHeight * 0.2));
        return previousChars[index] === char &&
          Math.abs(previous.x + index * previousCharWidth - x) <= tolerance;
      });
      for (const entry of entries) {
        const text = entry.item.str;
        const chars = Array.from(text);
        if (!text.trim()) { kept.push(entry); continue; }
        const charWidth = charWidthOf(entry);
        const candidates = nearbyKept(entry);
        const duplicate = candidates.length > 0 && chars.every((char, i) =>
          /\s/.test(char) || isCharCovered(char, entry.x + i * charWidth, entry, candidates)
        );
        if (duplicate) continue;
        const key = Math.round(entry.y / BUCKET);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(entry);
        kept.push(entry);
      }
      return kept;
    }

    // Safety net (text level): if a token is still made of doubled characters
    // ("1177//1111//22002266"), collapse it ONLY when the collapsed value is a
    // valid date or appears elsewhere in the document as a normal token.
    // Tokens shorter than 8 characters are never touched ("1100" stays intact).
    function repairDoubledGlyphTokens(text) {
      const source = String(text || "");
      const DATE_RE = /^(?:\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{2}-\d{2})$/;
      const escapeRe = v => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return source.replace(/[A-Za-z0-9./\-]{8,}/g, token => {
        if (token.length % 2 !== 0 || !/\d/.test(token)) return token;
        let collapsed = "";
        for (let i = 0; i < token.length; i += 2) {
          if (token[i] !== token[i + 1]) return token;
          collapsed += token[i];
        }
        if (DATE_RE.test(collapsed)) return collapsed;
        const elsewhere = new RegExp(`(^|[^A-Za-z0-9])${escapeRe(collapsed)}(?![A-Za-z0-9])`);
        return elsewhere.test(source) ? collapsed : token;
      });
    }

    // Reconstruct text from positioned PDF.js items. Some invoices encode
    // every glyph as a separate item; blindly joining items with a space turns
    // "Supplier" into "S u p p l i e r".
    function reconstructPdfPageText(items) {
      const rawEntries = (items || [])
        .filter(item => item && typeof item.str === "string" && item.str.length)
        .map((item, sourceIndex) => {
          const transform = Array.isArray(item.transform) ? item.transform : [];
          return {
            item,
            sourceIndex,
            x: Number(transform[4]) || 0,
            y: Number(transform[5]) || 0,
            width: Math.max(Number(item.width) || 0, 0),
            fontHeight: Math.max(Math.abs(Number(transform[3]) || 0), Math.abs(Number(item.height) || 0), 1)
          };
        });

      // Drop overprinted duplicate glyphs before line reconstruction.
      const entries = removeOverprintedDuplicates(rawEntries);
      if (!entries.length) return "";
      entries.sort((a, b) => (b.y - a.y) || (a.x - b.x) || (a.sourceIndex - b.sourceIndex));

      const lines = [];
      for (const entry of entries) {
        const tolerance = Math.max(1.5, entry.fontHeight * 0.35);
        let line = lines.find(candidate =>
          Math.abs(candidate.y - entry.y) <= Math.max(candidate.tolerance, tolerance)
        );
        if (!line) {
          line = { y: entry.y, tolerance, items: [] };
          lines.push(line);
        }
        line.items.push(entry);
        line.y = line.items.reduce((sum, current) => sum + current.y, 0) / line.items.length;
        line.tolerance = Math.max(line.tolerance, tolerance);
      }

      lines.sort((a, b) => b.y - a.y);
      return lines.map(line => {
        line.items.sort((a, b) => (a.x - b.x) || (a.sourceIndex - b.sourceIndex));
        let output = "";
        let previous = null;

        for (const current of line.items) {
          const value = current.item.str.replace(/\u00A0/g, " ");
          if (!value) continue;

          if (previous) {
            const previousText = previous.item.str || "";
            const gap = current.x - (previous.x + previous.width);
            const previousCharWidth = previous.width > 0
              ? previous.width / Math.max(Array.from(previousText).length, 1)
              : previous.fontHeight * 0.5;
            const currentCharWidth = current.width > 0
              ? current.width / Math.max(Array.from(value).length, 1)
              : current.fontHeight * 0.5;
            const averageCharWidth = Math.max(1, (previousCharWidth + currentCharWidth) / 2);
            const alreadySeparated = /\s$/.test(output) || /^\s/.test(value);
            const punctuation = /^[,.;:%!?\)\]}]/.test(value);

            if (!alreadySeparated && !punctuation && gap > averageCharWidth * 0.45) {
              output += " ";
            }
          }

          output += value;
          previous = current;
        }
        return output.replace(/[ \t]+/g, " ").trim();
      }).filter(Boolean).join("\n");
    }

    async function extractTextFromPDF(file) {
      const buf = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
      const pages = [];

      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent({
          normalizeWhitespace: false,
          disableCombineTextItems: false
        });
        const pageText = reconstructPdfPageText(content.items);
        if (pageText) pages.push(pageText);
      }

      // Keep line/page boundaries. Existing downstream label patterns use \s,
      // so they continue to match without flattening the entire document.
      return pages
        .join("\n\f\n")
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+/g, " ")
        .replace(/ *\n */g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .replace(/^[\s\S]*$/, all => repairDoubledGlyphTokens(all))
        .trim();
    }

    /**
     * Extract CUSTOMER VAT from the SECOND "Party Identification:".
     *
     * Supports:
     *   Party Identification: BE0430119477
     *   Party Identification: 0430119477
     *   Party Identification: NL123456789B01
     */
    function extractPartyIdentificationVAT(text) {

        if (!text || typeof text !== "string") {
            return null;
        }

        const matches = [];

        const regex =
            /Party\s*Identification\s*:\s*([A-Z]{0,2}\d{8,14}(?:[A-Z0-9]{0,4})?)/gi;

        let match;

        while ((match = regex.exec(text)) !== null) {
            matches.push(match[1].trim());
        }

        // First = supplier
        // Second = customer/company
        return matches.length >= 2
            ? matches[1]
            : null;
    }
    /**
     * Extract the CUSTOMER / company name located between:
     *
     *   References Customer
     *   <customer name>
     *   VAT ID Number:
     *
     * Example:
     *   References Customer Katoen Natie ... VAT ID Number: BE...
     *
     * @param {string} text - Full extracted PDF text
     * @returns {string|null}
     */
    function extractCustomerOfficialName(text) {
        if (!text || typeof text !== "string") {
            return null;
        }

        // PDF text is already mostly flattened, so normalize spacing.
        const normalized = normalizeSpaces(text);

        const match = normalized.match(
            /\s+Customer\s*:?\s*([\s\S]*?)\s+VAT\s+ID\s+Number\s*:/i
        );

        if (!match || !match[1]) {
            return null;
        }

        const extractedName = normalizeSpaces(match[1]);

        return extractedName || null;
    }


      /**
       * Normalize a company name for comparison.
       *
       * Removes:
       * - case differences
       * - spaces
       * - punctuation
       * - common legal suffixes
       *
       * Examples:
       * "KATOEN NATIE N.V."
       * "Katoen Natie NV"
       *
       * become comparable.
       */
      function normalizeCompanyOfficialName(value) {
          if (!value) return "";

          return String(value)
              .toLowerCase()
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "")
              .replace(/\b(nv|n\.v\.|bv|b\.v\.|bvba|sa|sprl|gmbh|ag|ltd|limited|inc)\b/gi, "")
              .replace(/[^a-z0-9]/g, "")
              .trim();
      }

        /**
     * Validate:
     * 1. Recipient VAT against Company.CompanyBTW
     * 2. Customer name against Company.CompanyOfficialName
     *
     * Name validation is performed only after VAT validation succeeds.
     */
    function validateCompanyVAT(invoiceText, company) {

        // --------------------------------------------------
        // 1. COMPANY VAT MUST EXIST
        // --------------------------------------------------
        if (!company?.CompanyBTW) {
            return {
                valid: false,
                vatValid: false,
                nameValid: false,
                status: "MISSING_COMPANY_VAT",
                message: "Company VAT is missing in database."
            };
        }

        // --------------------------------------------------
        // 2. EXTRACT RECIPIENT VAT
        // --------------------------------------------------
        const extractedVAT = extractPartyIdentificationVAT(invoiceText);

        if (!extractedVAT) {
            return {
                valid: false,
                vatValid: false,
                nameValid: false,
                status: "VAT_NOT_FOUND",
                message: 'No VAT found after "Party Identification:".'
            };
        }

        const invoiceVAT = normalizeVAT(extractedVAT);
        const companyVAT = normalizeVAT(company.CompanyBTW);

        if (!invoiceVAT) {
            return {
                valid: false,
                vatValid: false,
                nameValid: false,
                status: "EMPTY_VAT",
                message:
                    'VAT value after "Party Identification:" could not be parsed.'
            };
        }

        // --------------------------------------------------
        // 3. VALIDATE VAT
        // --------------------------------------------------
        if (invoiceVAT !== companyVAT) {
            return {
                valid: false,
                vatValid: false,
                nameValid: false,
                status: "VAT_MISMATCH",
                extractedVAT,
                expectedVAT: company.CompanyBTW,
                message:
                    `VAT mismatch. Invoice VAT (${extractedVAT}) ` +
                    `does not match Company.CompanyBTW (${company.CompanyBTW}).`
            };
        }

        // --------------------------------------------------
        // VAT IS VALIDATED
        // NOW VALIDATE CompanyOfficialName
        // --------------------------------------------------
        if (!company?.CompanyOfficialName?.trim()) {
            return {
                valid: false,
                vatValid: true,
                nameValid: false,
                status: "MISSING_COMPANY_OFFICIAL_NAME",
                extractedVAT,
                expectedVAT: company.CompanyBTW,
                message:
                    "Recipient VAT is correct, but Company.CompanyOfficialName " +
                    "is missing in Company.json."
            };
        }

        // --------------------------------------------------
        // 4. EXTRACT CUSTOMER NAME
        // --------------------------------------------------
        const extractedCompanyName =
            extractCustomerOfficialName(invoiceText);

        if (!extractedCompanyName) {
            return {
                valid: false,
                vatValid: true,
                nameValid: false,
                status: "COMPANY_NAME_NOT_FOUND",
                extractedVAT,
                expectedVAT: company.CompanyBTW,
                expectedCompanyName: company.CompanyOfficialName,
                message:
                    'Recipient VAT is correct, but no customer name was found ' +
                    'between "Customer" and "VAT ID Number:".'
            };
        }

        // --------------------------------------------------
        // 5. NORMALIZE NAMES
        // --------------------------------------------------
        const invoiceCompanyName =
            normalizeCompanyOfficialName(extractedCompanyName);

        const expectedCompanyName =
            normalizeCompanyOfficialName(
                company.CompanyOfficialName
            );

        // --------------------------------------------------
        // 6. COMPARE NAMES
        // --------------------------------------------------
        if (invoiceCompanyName !== expectedCompanyName) {
            return {
                valid: false,
                vatValid: true,
                nameValid: false,
                status: "COMPANY_NAME_MISMATCH",

                extractedVAT,
                expectedVAT: company.CompanyBTW,

                extractedCompanyName,
                expectedCompanyName:
                    company.CompanyOfficialName,

                message:
                    `Customer name mismatch. Invoice customer name ` +
                    `(${extractedCompanyName}) does not match ` +
                    `Company.CompanyOfficialName ` +
                    `(${company.CompanyOfficialName}).`
            };
        }

        // --------------------------------------------------
        // BOTH VALIDATIONS PASSED
        // --------------------------------------------------
        return {
            valid: true,
            vatValid: true,
            nameValid: true,
            status: "VAT_AND_NAME_MATCH",

            extractedVAT,
            expectedVAT: company.CompanyBTW,

            extractedCompanyName,
            expectedCompanyName:
                company.CompanyOfficialName
        };
    }

    /**
     * Determines the preferred lookup value for a company.
     *
     * Priority:
     * 1. CompanyOfficialName
     * 2. CompanyBTW
     *
     * Returns:
     * {
     *   type: "name" | "vat",
     *   value: string
     * }
     * OR null if neither value exists.
     */
    function getCompanyLookupValue(companyRow) {
      if (!companyRow) {
        console.warn("Company object is missing.");
        return null;
      }

      const officialName = companyRow?.CompanyOfficialName?.trim();

      if (officialName) {
        return {
          type: "name",
          value: officialName
        };
      }

      const companyVAT = companyRow?.CompanyBTW?.trim();

      if (companyVAT) {
        return {
          type: "vat",
          value: companyVAT
        };
      }

      console.warn(
        "Company lookup skipped: neither CompanyOfficialName nor CompanyBTW is available."
      );

      return null;
    }

    function getManual(companyId, supplierTypeRaw) {

      const types = supplierTypeRaw
          ? supplierTypeRaw.split(/[;,]/).map(t => t.trim().toLowerCase())
          : [];

      const matchingManuals = Manual.filter(m => {
        const opType = (m.OperationType || "").toLowerCase().trim();
        return m.ManualEntity === companyId &&
          (opType === "all" || types.includes(opType));
      });

      return matchingManuals.length > 0 ? matchingManuals : null;
    }
    

    function getException(companyId, supplierTypeRaw, supplierVAT) {

      const types = supplierTypeRaw
          ? supplierTypeRaw.split(/[;,]/).map(t => t.trim().toUpperCase())
          : [];

      return Exception.filter(e =>
        e.ExceptionID === companyId &&
        types.includes(e.ExceptionType.toLowerCase().trim()) &&
        e.ExceptionBTW === supplierVAT
      );
    }
    function detectTaxRatePeppol(text) {
    //if (!supplier || !supplier["InvoiceN_label"]) return null;
    
    const label1 = "Tax CatId";
    //const label = "Document Currency Code:";
    const patternRight1 = new RegExp(`${label1}\\s*[:\\-]?\\s*([A-Za-z0-9\\-/]+)`, "i");
    //const patternRight = new RegExp(`${label}\\s*[:\\-]?\\s*([A-Za-z0-9\\-/]+)`, "i");
    //const patternBelow = new RegExp(`${label}[^\\n\\r]{0,30}[\\n\\r\\s]+([A-Za-z0-9\\-/]+)`, "i");

    let match = text.match(patternRight1);
    //if (match && match[1].toLowerCase() === "issue") {match = text.match(patternRight)};
    //if (!match) match = text.match(patternBelow);

    return match ? match[1].trim() : null;
  }

    //Find "reverse charge" 
    function detectReverseCharge(text) {
      const keyword = "verlegging";
      const taxCatId = detectTaxRatePeppol(text);

      // --- 1. Existing keyword-based logic (KEEP) ---
      if (text && text.toLowerCase().includes(keyword)) {
        return `❗ Reverse Charge detected: "Verlegging van heffing."`;
      }

      // --- 2. NEW: Tax Category ID logic ---
      if (taxCatId && TAX_CATEGORY_MAP[taxCatId]) {
        return `❗ Tax rate is <strong>${taxCatId}: ${TAX_CATEGORY_MAP[taxCatId]}</strong>`;
      }
      // --- 3. TAX CATEGORY detection fallback ---
      if (!TAX_CATEGORY_MAP[taxCatId]) {

        const detectedCategories = Object.keys(TAX_CATEGORY_MAP)
          .filter(key => new RegExp(`\\b${key}\\b`).test(text));

        if (detectedCategories.length > 0) {
          return detectedCategories
            .map(key => `❗ Tax rate is <strong>${key}: ${TAX_CATEGORY_MAP[key]}</strong>`)
            .join("\n");
        }
      }


      // --- 4. Fallback ---
      return `✅ Reverse Charge not detected.`;
    }
    // ------------------------------------------------------------
    // PO customer resolution (used to fill Seg6 when ManualClient is empty)
    // A valid value is non-null, not the literal "null" and not blank — the
    // same test the original PO "Customer" collection used.
    // ------------------------------------------------------------
    function isValidPoCustomerValue(value) {
      if (value === null || value === undefined) return false;
      const text = String(value).trim();
      return text !== "" && text !== "null";
    }

    // Returns Segment 6 of every 10-segment distribution string in a
    // DistributionDetails cell, e.g.
    // 'CLA.141.6121130.607508.12001.EQUIPMEN.999.BE12000.AA99999999.99999' -> ["EQUIPMEN"]
    // Position 6 = the client segment, as in the join order of makeSegments().
    // Strings that do not have exactly 10 non-empty segments are ignored.
    function extractSeg6FromDistributionDetails(distributionDetails) {
      if (!isValidPoCustomerValue(distributionDetails)) return [];
      const SEGMENT_STRING = /(?:^|[\s'";,|])([^\s.'";,|]+(?:\.[^\s.'";,|]+){9})(?=$|[\s'";,|])/g;
      const values = [];
      let m;
      while ((m = SEGMENT_STRING.exec(String(distributionDetails))) !== null) {
        const seg6 = m[1].split(".")[5];
        if (isValidPoCustomerValue(seg6)) values.push(seg6.trim());
      }
      return values;
    }

    // Customer(s) for ONE PO row. Priority:
    // 1) PO "Customer" (existing behaviour, unchanged)
    // 2) Seg6 from the same row's DistributionDetails, only if Customer is empty
    function resolvePoRowCustomers(poRow) {
      if (!poRow) return [];
      const poCustomerValue = poRow["Customer"] ?? null;
      if (isValidPoCustomerValue(poCustomerValue)) return [String(poCustomerValue).trim()];
      return extractSeg6FromDistributionDetails(poRow["DistributionDetails"]);
    }
    // ------------------------------------------------------------
    // makeSegments() with refined exception logic
    // ------------------------------------------------------------
    function makeSegments(company, manualArray, exceptionArray, approver, supplierVAT, debug = false, supplier = null, npoDetectedClients = null) {
    let debugInfo = debug ? "" : "";
    const outputSegments = [];

    // Preserve approver info as)
    if (approver?.Segments?.trim()) {
      if (debug) debugInfo += "📦 Predefined approver posting segment(s) detected; showing Manual table for override.\n";
      // Show them as info above the table instead of gating rendering
      debugInfo += `<div class="ap-hint">Predefined segments: <code>${approver.Segments}</code></div>`;
    }

    // Exception notes (do not return early)
    const supplierTypeRaw = supplier?.SupplierType ?? "";
    if (supplierTypeRaw.endsWith("NPO") && !approver) {
      const applied = (exceptionArray || []).filter(
        e => supplierVAT && normalizeVAT(e.ExceptionBTW) === normalizeVAT(supplierVAT)
      );
      if (applied.length > 0) {
        debugInfo += `⚙ Exception applied → ${applied
          .map(e => `${e.SegmentException} (VAT: ${e.ExceptionBTW})`)
          .join("<br>")}\n`;
      } else {
        debugInfo += `<span class="app-warning">⚠️ No approver detected and no exception found.</span>\n`;
      }
    }

    // Build manual table for ALL supplier types whenever manual rules exist
    const clientValue = (approver?.Client && approver.Client.trim()) ? approver.Client : "No Approver Assigned";
    if (Array.isArray(manualArray) && manualArray.length) {
      

      manualArray.forEach((manual) => {
        // 1) Priority: Manual value if present & non-empty
        // 2) Else: take Company.json default if the field exists in Company
        // 3) Else: safe literal fallback

        const LOB = (manual?.ManualLOB && manual.ManualLOB.trim() !== "")
          ? manual.ManualLOB
          : (company?.CompanyLineOfBusiness ?? "LOB"); // <-- real key from Company.json

        const ACCOUNT = (manual?.ManualAccount && manual.ManualAccount.trim() !== "")
          ? manual.ManualAccount
          : "ACC"; // Company.json has no CompanyAccount → safe fallback

        const RL = (manual?.ManualRL && manual.ManualRL.trim() !== "")
          ? manual.ManualRL
          : "RL"; // Company.json has no CompanyRL → safe fallback

        const CENTER = (manual?.ManualCenter && manual.ManualCenter.trim() !== "")
          ? manual.ManualCenter
          : "CTR"; // Company.json has no CompanyCenter → safe fallback

        // --- NEW CUSTOMER FALLBACK LOGIC ---
        // 1) Collect all customers from the matched PO rows
        let poCustomers = [];

        // poNumbers & PoData are already available in processBtn() scope,
        // but makeSegments() receives no PoData by default.
        // So we pull it from window.__lastPoRows (already created in processBtn)
        
        // --- BUILD UNIQUE PO CUSTOMER LIST (IF ANY) ---
        let uniquePOCustomers = [];

        if (Array.isArray(window.__poCustomers)) {
            uniquePOCustomers = [...new Set(
                window.__poCustomers
                    .filter(v => v && v.trim() !== "")
                    .map(v => v.trim())
            )];
        }

        // Manual client value
        const manualClientValue =
            manual?.ManualClient && manual.ManualClient.trim() !== ""
                ? manual.ManualClient.trim()
                : null;

        // Transport_NPO: clients detected in STEP 3 (Approver.json "Client").
        // approver itself stays null (no auto-assign); only Seg6 is filled.
        const npoClientList = Array.isArray(npoDetectedClients)
            ? npoDetectedClients.filter(v => typeof v === "string" && v.trim() !== "").map(v => v.trim())
            : [];

        // FINAL PRIORITY LOGIC
        const clientValue =
            (approver?.Client && approver.Client.trim() !== "") ? approver.Client.trim() :
            manualClientValue ? manualClientValue :
            (uniquePOCustomers.length > 0 ? uniquePOCustomers.join("; ") :
            (npoClientList.length > 0 ? npoClientList.join("; ") : "No Approver Assigned"));

        

        const INTERCOMPANY = (company?.CompanyIntercompany && String(company.CompanyIntercompany).trim() !== "")
          ? company.CompanyIntercompany
          : "IC";

        // NOTE: typo in some data: ManualLocatiion (double 'i'); keep both to be safe
        const LOCATION = (manual?.ManualLocatiion && manual.ManualLocatiion.trim() !== "")
          ? manual.ManualLocatiion
          : ((manual?.ManualLocation && manual.ManualLocation.trim() !== "")
              ? manual.ManualLocation
              : (company?.CompanyLocation ?? "LOC"));

        const PROJECT = (manual?.ManualProject && manual.ManualProject.trim() !== "")
          ? manual.ManualProject
          : (company?.CompanyProject ?? "PRJ");

        const SPARE = (company?.CompanySpare && String(company.CompanySpare).trim() !== "")
          ? company.CompanySpare
          : "SPARE";

        const seg = [
          company?.CompanyID ?? "CO",
          LOB,
          ACCOUNT,
          RL,
          CENTER,
          clientValue,
          INTERCOMPANY,
          LOCATION,   // keep location before project to match the latest usage pattern
          PROJECT,
          SPARE
        ].join(".");

        const lineLabel = manual?.["ManualRC/NRC"] ?? "RC/NRC";
        outputSegments.push(`${lineLabel} - ${seg}`);
      });

      // Cache the raw segment strings so the AI validation context can
      // reference what the app already computed deterministically.
      window.__lastComputedSegments = outputSegments.slice();

      // Subtle UI + console note when approver missing
      if (!approver) {
        console.info("Approver data missing; displaying manual override table.");
        debugInfo += `<div class="ap-hint" style="margin:6px 0;color:#555;">Approver data missing; displaying manual override table.</div>`;
      }
      return debugInfo + buildSegmentsTable(outputSegments);
    }

    // If we have no manual rules, inform clearly but don't crash
    if (debug) debugInfo += `<span class="app-warning">⚠️ No Manual mapping found for ${company?.CompanyID ?? "?"}/${supplier?.SupplierType ?? "?"}.</span>\n`;
    return debugInfo + `<p><span class="app-warning">⚠️ No manual rules available for this supplier/company.</span></p>`;
  }


    // Build Segments Table
      function buildSegmentsTable(segments) {
        if (!segments || !segments.length) {
      return '<p><span class="app-warning">⚠️ No segments available to display.</span></p>';
    }

    // Split label and segment for sorting
    const parsed = segments.map(line => {
      const [label, segment] = line.split(" - ");
      return { label: (label || "").trim(), segment: (segment || "").trim() };
    });

    // Sort ascending by label (alphabetically, case-insensitive)
    parsed.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));

    // Calculate table width dynamically based on longest segment
    const maxLength = Math.max(...parsed.map(p => p.segment.length));
    const approxCharWidth = 8; // px per character
    const tableWidth = Math.min(1200, maxLength * approxCharWidth);

    // Build HTML table. The wrapper and colgroup allow the Manual table
    // to use the same Excel-style filters and resize behavior as History.
    let html = `
      <div class="supplier-history-table-wrap manual-segments-table-wrap"
           tabindex="0" aria-label="Scrollable Manual posting segments table">
      <table id="segmentsLabelTable" border="1" cellpadding="5" cellspacing="0"
            style="border-collapse:collapse; margin-top:10px; width:${tableWidth}px; table-layout:fixed;">
        <colgroup><col><col></colgroup>
        <thead style="background:#eef;">
          <tr>
            <th style="text-align:left; padding:6px;">Label</th>
            <th style="text-align:left; padding:6px;">Segment</th>
          </tr>
        </thead>
        <tbody>
    `;

    for (const { label, segment } of parsed) {
      html += `
        <tr>
          <td style="padding:6px;">${label}</td>
          <td style="padding:6px; font-family:monospace;">${segment}</td>
        </tr>`;
    }

    html += `
        </tbody>
      </table>
      </div>
    `;

    return html;
    }

    // Detect Document Type
  // ------------------------------
function detectDocumentType(text) {
  const normalized = String(text || "").toLowerCase();

  const invoiceKeywords  = ["invoice", "factuur", "fattura", "factura", "rechnung", "facture"];
  const creditKeywords   = ["creditnota", "krediet nota", "credit nota", "credit memo", "credit note"];
  const proformaKeywords = ["proforma", "proforma factuur"];

  if (proformaKeywords.some(k => normalized.includes(k))) return "Proforma";
  if (creditKeywords.some(k => normalized.includes(k)))   return "Credit Note";
  if (invoiceKeywords.some(k => normalized.includes(k)))  return "Invoice";
  return "Other";
  }

  // ------------------------------
  // Detect Invoice Number
  // ------------------------------
// ------------------------------------------------------------
  // LABEL HELPERS (forward + reverse labels, multi-label support)
  //   "Invoice No"            -> value AFTER the label
  //   "[Page]"                -> value BEFORE the label (reverse label)
  //   "[Page] | Invoice No"   -> several labels, tried in order, first hit wins
  // ------------------------------------------------------------
  function splitLabels(raw) {
    return String(raw ?? "").split("|").map(s => s.trim()).filter(Boolean);
  }

  function parseLabelSpec(raw) {
    const s = String(raw ?? "").trim();
    const m = s.match(/^\[\s*([\s\S]+?)\s*\]$/);
    return m ? { reverse: true, label: m[1] } : { reverse: false, label: s };
  }

  function labelToRegexSource(label) {
    return label.trim().split(/\s+/)
      .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s*");
  }

  const TOKEN_SRC = "[A-Za-z0-9][A-Za-z0-9\\-/_.]*";
  const DATE_SRC = "(?:\\d{1,2}[./]\\d{1,2}[./]\\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}-(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)-\\d{4})";

  // Single label: value immediately before (reverse) or after (forward) the label
  function extractValueBySingleLabel(text, rawLabel, valueSrc = TOKEN_SRC) {
    if (!text || !rawLabel) return null;
    const { reverse, label } = parseLabelSpec(rawLabel);
    if (!label) return null;
    const lab = labelToRegexSource(label);
    const clean = v => v.replace(/[.\-/_]+$/, "").trim();

    if (reverse) {
      const re = new RegExp(
        `(?<![A-Za-z0-9\\-/_.])(${valueSrc})\\s*[:\\-]?\\s*${lab}(?![A-Za-z0-9])`, "gi");
      const m = re.exec(text);
      return m ? clean(m[1]) : null;
    }
    const re = new RegExp(`${lab}\\s*[:\\-]?\\s*(${valueSrc})`, "i");
    const m = text.match(re);
    return m ? clean(m[1]) : null;
  }

  // Single label for dates: forward = first date after label, reverse = last date before label
  function extractDateBySingleLabel(text, rawLabel) {
    if (!text || !rawLabel) return null;
    const { reverse, label } = parseLabelSpec(rawLabel);
    if (!label) return null;
    const m = new RegExp(labelToRegexSource(label), "i").exec(text);
    if (!m) return null;
    if (reverse) {
      const all = text.slice(0, m.index).match(new RegExp(DATE_SRC, "gi"));
      return all ? all[all.length - 1] : null;
    }
    const d = text.slice(m.index + m[0].length).match(new RegExp(DATE_SRC, "i"));
    return d ? d[0] : null;
  }

  // Multi-label versions: return { value, label } for the first label that matches
  function extractValueByLabelDetailed(text, rawLabels, valueSrc = TOKEN_SRC) {
    for (const lbl of splitLabels(rawLabels)) {
      const v = extractValueBySingleLabel(text, lbl, valueSrc);
      if (v) return { value: v, label: lbl };
    }
    return null;
  }

  function extractDateByLabelDetailed(text, rawLabels) {
    for (const lbl of splitLabels(rawLabels)) {
      const d = extractDateBySingleLabel(text, lbl);
      if (d) return { value: d, label: lbl };
    }
    return null;
  }

  // Simple wrappers (value only)
  function extractValueByLabel(text, rawLabels, valueSrc = TOKEN_SRC) {
    return extractValueByLabelDetailed(text, rawLabels, valueSrc)?.value ?? null;
  }
  function extractDateByLabel(text, rawLabels) {
    return extractDateByLabelDetailed(text, rawLabels)?.value ?? null;
  }

  function detectInvoiceNumberDetailed(text, supplier) {
    if (!supplier?.InvoiceN_label) return null;
    return extractValueByLabelDetailed(normalizeSpaces(text), supplier.InvoiceN_label);
  }

  function detectInvoiceNumber(text, supplier) {
    return detectInvoiceNumberDetailed(text, supplier)?.value ?? null;
  }
    function detectInvoiceNumberPeppol(text, supplier) {
    if (!supplier || !supplier["InvoiceN_label"]) return null;
    const docTypes = detectDocumentType(text);
    const label1 = docTypes === "Invoice" ? "INVOICE Number: " 
             : docTypes === "Credit Note" ? "CREDIT MEMO Number: " 
             : docTypes === "Proforma" ? "Proforma invoice Number: " 
             : "Default Number: ";
    const label = "Document Currency Code:";
    // "INVOICE" and "Number:" are printed on separate rows, so the extracted
    // text has a line break between them: allow any whitespace there.
    const label1Source = label1.trim().split(/\s+/).join("\\s+");
    const patternRight1 = new RegExp(`${label1Source}\\s*[:\\-]?\\s*([A-Za-z0-9\\-/]+)`, "i");
    const patternRight = new RegExp(`${label}\\s*[:\\-]?\\s*([A-Za-z0-9\\-/]+)`, "i");
    const patternBelow = new RegExp(`${label}[^\\n\\r]{0,30}[\\n\\r\\s]+([A-Za-z0-9\\-/]+)`, "i");

    let match = text.match(patternRight1);
    if (match && match[1].toLowerCase() === "issue") {match = text.match(patternRight)};
    //if (!match) match = text.match(patternBelow);

    return match ? match[1].trim() : null;
  }
  
    /**
     * Extract all VAT rates that appear AFTER the first "Tax Rate" label,
     * normalize them visually, and return a unique list.
     *
     * @param {string} text - full PDF text
     * @returns {string[]} e.g., ["0 %", "6 %", "21 %"]
     */
      const TAX_RATE_LABEL = /tax\s*rate\s*[:\-]?\s*/i;
      const VAT_RATE_TOKEN = /\b(\d{1,2}(?:[.,]\d{1,2})?)\s*%/gi
    function getUniqueVatRatesAfterTaxRateLabel(text) {
      if (!text || typeof text !== 'string') return [];

      // 1) Find the "Tax Rate" label and slice from there
      const labelMatch = text.match(TAX_RATE_LABEL);
      if (!labelMatch) return []; // no label present

      const startIdx = labelMatch.index + labelMatch[0].length;
      const tail = text.slice(startIdx);

      // 2) Collect all percentage tokens after the label
      const uniques = new Set();
      let m;

      while ((m = VAT_RATE_TOKEN.exec(tail)) !== null) {
        // m[1] is the numeric part (e.g., "0", "21.0", "6,5", "12,00")

        // 3) Normalize numeric part:
        //    - convert comma to dot
        //    - trim trailing ".0" or ",0" where appropriate
        //    - but keep real decimals like 6.5
        let raw = m[1].replace(',', '.');
        // trim leading zeros while keeping "0" intact (e.g., "00" -> "0")
        if (/^\d+(\.\d+)?$/.test(raw)) {
          // convert to number to normalize, then back to string
          const n = Number(raw);
          // Keep at most one decimal if it's non-zero, else integer
          raw = Number.isInteger(n) ? String(n) : String(n).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
        } else {
          // in a rare case of weird token, keep as-is
          raw = m[1].replace(',', '.');
        }

        // 4) Final visual normalization: "X %" (single space before %)
        const pretty = `${raw} %`;

        uniques.add(pretty);
      }

      return [...uniques];
    }


  // ------------------------------
  // VAT Extraction and Classification Logic
  // ------------------------------
    function extractTaxClassifications(text, supplier, company, approver, tva) {
      const linesDiv = document.getElementById("dbg");
      linesDiv.innerHTML = ""; // reset previous table

      if (!supplier || !company) {
        linesDiv.innerHTML = "<p>⚠️ Missing supplier or company info for VAT extraction.</p>";
        return;
      }

      const supplierCountry = supplier.VAT?.slice(0, 2).toUpperCase() || "??";
      const ourCountry = company.CompanyBTW?.slice(0, 2).toUpperCase() || "??";
      const supplierType = supplier.SupplierType || "Unknown";

      // Parse tax lines (e.g., "21% - 1200 EUR", "0% - 100 EUR", etc.)

      const vatLinePattern = /(\d{1,2}(?:[.,]\d{1,2})?)%\s*[-:]?\s*([\d.,]+)\s*(?:EUR|€)/gi;
      const vatLines = [...text.matchAll(vatLinePattern)];

      // Table setup
      let html = `
      <table border="1" cellpadding="5" cellspacing="0" style="border-collapse:collapse;margin-top:10px;">
        <tr style="background:#eef;">
          <th>Amount (EUR)</th>
          <th>Distribution Set</th>
          <th>Description</th>
          <th>Tax Classification</th>
        </tr>`;

      // 🚛 Transport exception logic
      const transportException =
        supplierType.toLowerCase().includes("transport") && supplierCountry !== ourCountry;
      const vatRates = getUniqueVatRatesAfterTaxRateLabel(text);  
      if (vatRates.length === 0) {
        html += `<span class="app-warning">⚠️ No Tax Rates found after "Tax Rate" label.</span>\n`;

      } else {
        // Keep only VAT rates that exist in the tva table keys
        const allowedKeys = new Set(Object.keys(tva));           // e.g., "0%", "6%", "12%", "21%"
        const filteredVatRates = vatRates
          .map(r => ({ raw: r, key: normalizeVatKey(r) }))       // normalize to key form
          .filter(x => x.key && allowedKeys.has(x.key));         // keep only known keys

        if (filteredVatRates.length === 0) {
          html += `🔢 Tax Rates detected: <strong>—</strong>\n`;
        } else {
          // Show them in their original visual form, but de-duped by key
          const seen = new Set();
          const pretty = [];
          for (const { raw, key } of filteredVatRates) {
            if (!seen.has(key)) {
              seen.add(key);
              // Optionally reformat to your preferred display: "21 %" from "21%"
              const display = key.replace('%', ' %');
              pretty.push(display);
            }
          }
          html += `🔢 Tax Rates detected: <strong>${pretty.join(', ')}</strong>\n`;
        }
      }
      

      // --- IMPROVED FALLBACK LOGIC (multi SupplierType aware) ---
      const possibleMatches = [];
      const seen = new Set(); // avoid duplicates

      // Normalize SupplierType into array
      const supplierTypes = supplierType
        .split(/[;,]/)
        .map(t => t.trim().toLowerCase())
        .filter(Boolean);

      for (const [rateKey, rateObj] of Object.entries(tva)) {
        const countryData = rateObj.country?.[ourCountry];
        if (!countryData) continue;

        for (const [taxCode, taxInfo] of Object.entries(countryData)) {
          if (!taxInfo.operation) continue;

          const operations = taxInfo.operation
            .split(',')
            .map(op => op.trim().toLowerCase());

          // Match EACH supplier type against EACH operation
          supplierTypes.forEach(st => {
            if (operations.includes(st)) {
              const dedupeKey = `${rateKey}|${taxCode}|${st}`;

              if (!seen.has(dedupeKey)) {
                seen.add(dedupeKey);
                possibleMatches.push({
                  supplierType: st.toUpperCase(),
                  rate: rateKey,
                  taxCode,
                  label: taxInfo.label
                });
              }
            }
          });
        }
      }


        
        if (!possibleMatches.length) {
          html += `
            <tr>
              <td colspan="4">❌ No TVA entries found for SupplierType(s): ${supplierTypes.join(', ')}</td>
            </tr>`;
        } else {
          for (const m of possibleMatches) {
            html += `
              <tr>
                <td>—</td>
                <td>${company.CompanyID}_DEFAULT</td>
                <td>${m.supplierType}</td>
                <td>${m.taxCode} (${m.rate}) – ${m.label}</td>
              </tr>`;
          }
        }


        html += `</table>`;
        linesDiv.innerHTML = html;
        return; // ✅ Stop further processing

      // --- Normal VAT detection logic (when PDF has tax lines) ---
      for (const match of vatLines) {
        const rate = match[1].split(/[.,]/)[0]; // extract only value before comma/dot
        const amount = match[2].replace(",", ".");
        let taxCode = "Unknown";
        let taxLabel = "Unknown Classification";
        const supplierTypes = getSupplierTypes(supplier);

        if (transportException) {
          taxCode = "SS";
          taxLabel = "Services Standard";
        } else if (tva[`${rate}%`]) {
          const tvaCountry = tva[`${rate}%`].country[ourCountry];
          if (tvaCountry) {
            for (const [key, value] of Object.entries(tvaCountry)) {
              if (supplierTypes.some(st => value.operation.toLowerCase().includes(st))) {
                taxCode = key;
                taxLabel = value.label;
                break;
              }
            }
          }
        }

        const distributionSet = `${company.CompanyID}_TRANSPORT RC`;
        const description = supplierType.toLowerCase().includes("transport")
          ? `Transport ${approver?.Client || "UnknownClient"}`
          : `${supplierType} ${approver?.Client || "UnknownClient"}`;

        html += `
          <tr>
            <td>${amount}</td>
            <td>${distributionSet}</td>
            <td>${description}</td>
            <td>${taxCode}: ${taxLabel}</td>
          </tr>`;
      }

      html += `</table>`;
      linesDiv.innerHTML = html;
    }
    // Detect Purchase Order Number (exactly 8 digits after PO-<COMP>-)
    // ----------------------------------------------------------------
    function detectPoNumbers(text, company) {
      if (!text) return null;

      // 1) Normalize common PDF/Unicode quirks you already handle elsewhere
      const norm = normalizeSpaces(normalizeHyphens(text)); // NBSP, unicode dashes → ASCII, collapse spaces

      // Clean CompanyID like "CLA"
      const compId = company?.CompanyID
        ? company.CompanyID.replace(/[^A-Z0-9]/gi, "").toUpperCase()
        : null;

      // Helper: build canonical "PO-<COMP>-<8digits>" if possible; otherwise return null
      function buildPO(prefix, comp, rawDigits) {
        const digits = String(rawDigits || "").replace(/\D+/g, ""); // keep digits only
        if (digits.length < 8) return null;                          // not enough digits → reject
        const eight = digits.slice(0, 8);                            // enforce exactly 8
        const pfx = (prefix || "PO").toUpperCase().replace(/\./g, "").trim(); // normalize P.O. → PO
        const c = (comp || compId || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (!c) return null; // must have a company chunk
        return `${pfx}-${c}-${eight}`.toUpperCase();
      }

      const found = new Set();

      // ---------------------------
      // 2) LABEL-BASED extraction
      //    e.g., "Purchase Order: PO-CLA-001 13157"
      // ---------------------------
      // Groups:
      //  1: optional "PO" token ("PO", "P.O.", "P O") before the company
      //  2: company block (letters/numbers, ≥2)
      //  3: first digits (≥1 digit)
      //  4: optional trailing digits (can contain spaces/dashes/NBSP)
      const RX_LABEL_AFTER = new RegExp(
        String.raw`(?:buyer\s*reference\s*[:\-]?\s*)?` +
        String.raw`(?:purchase\s*order|p\.?\s*o\.?\s*order|order\s*(?:no|number|#)|po|p\.?\s*o\.?)\s*[:\-]?\s*` +
        String.raw`(?:(p\.?\s*o\.?)\s*[-:\s]*)?` +            // (1) "PO" prefix (optional here)
        String.raw`([A-Z0-9]{2,})\s*[-_–—‑]?\s*` +            // (2) company
        String.raw`([0-9]{1,})` +                             // (3) first digit block
        String.raw`(?:[ \t\u00A0\-_–—‑]*([0-9][0-9 \t\u00A0\-_–—‑]{0,20}))?`, // (4) tail
        "gi"
      );

      let m;
      while ((m = RX_LABEL_AFTER.exec(norm)) !== null) {
        const poPrefix = m[1] || "PO";
        const comp = m[2] || compId;
        const firstDigits = m[3] || "";
        const tailDigits = m[4] || "";
        const po = buildPO(poPrefix, comp, `${firstDigits}${tailDigits}`);
        if (po) found.add(po);
      }

      // ------------------------------------------
      // 3) COMPANY-ID + digits (no explicit "PO")
      //     e.g., "CLA-001 13157" or "CLA 001-13157"
      // ------------------------------------------
      if (compId) {
        const RX_COMP_ONLY = new RegExp(
          String.raw`\b${compId}[ \t\u00A0\-_–—‑]*` +         // company
          String.raw`([0-9]{1,})` +                          // first digits
          String.raw`(?:[ \t\u00A0\-_–—‑]*([0-9][0-9 \t\u00A0\-_–—‑]{0,20}))?\b`,
          "gi"
        );
        let c;
        while ((c = RX_COMP_ONLY.exec(norm)) !== null) {
          const first = c[1] || "";
          const tail = c[2] || "";
          const po = buildPO("PO", compId, `${first}${tail}`);
          if (po) found.add(po);
        }
      }

      // ------------------------------------------
      // 4) PO‑prefix legacy formats (tolerant)
      //    e.g., "P.O. - CLA - 001 13157"
      // ------------------------------------------
      const RX_PO_PREFIX = new RegExp(
        String.raw`(p\.?\s*o\.?)\s*[-:\s]*` +                // (1) "PO"
        String.raw`([A-Z0-9]{2,})\s*[-_–—‑]?\s*` +           // (2) company
        String.raw`([0-9]{1,})` +                            // (3) first digits
        String.raw`(?:[ \t\u00A0\-_–—‑]*([0-9][0-9 \t\u00A0\-_–—‑]{0,20}))?`,
        "gi"
      );
      let p;
      while ((p = RX_PO_PREFIX.exec(norm)) !== null) {
        const poPrefix = p[1] || "PO";
        const comp = p[2] || compId;
        const first = p[3] || "";
        const tail = p[4] || "";
        const po = buildPO(poPrefix, comp, `${first}${tail}`);
        if (po) found.add(po);
      }

      // NOTE: No separate “repair” step needed now; we strictly cut to 8 digits in buildPO()

      return found.size ? Array.from(found) : null;
    }

      
      // Expanded Detection & Template Mapping
      function handleProvisionExcelTemplate(supplier) {
          if (!supplier) return;

          const rawType = supplier.SupplierType?.trim() || "";
          if (!rawType) return;


      // Split on commas, semicolons, or slashes, trim, lowercase
          const supplierTypes = rawType
              .split(/[,\;/]/)
              .map(t => t.trim().toLowerCase())
              .filter(Boolean);


      // Map of normalized supplier types → template base filename
          const templateMap = {
              "provision_po": "provision_temp",
              "bonus_po": "bonus_temp"
          };

          
      // Find the first matching known type
          const matchedType = supplierTypes.find(t => templateMap[t]);
          if (!matchedType) return; // No recognized type → no button

          const templateBase = templateMap[matchedType];


          // Construct full file name
          // Extension handled here to avoid ambiguity
          const fileName = `${templateBase}.xlsm`;

          // Template file path (same folder as index.html)
          const excelPath = `templates/${fileName}`;

          const container = document.getElementById("otherResult");
          container.innerHTML += `
              <div style="margin-top:15px; padding:10px; border:1px solid #ccc; background:#f4f4f4;">
                <h3>Provision/Bonus Supplier Detected</h3>
                <p>The supplier type begins with <strong>"Provision_ or Bonus_PO"</strong>.</p>
                <p>You can now open the Excel template specifically for this supplier:</p>
                <p><strong>Template:</strong> ${fileName}</p>
                <button onclick="window.open('${excelPath}', '_blank')">
                    Open Excel Template
                </button>
                <p style="margin-top:10px;">
                    <strong>Follow the instructions from the working file.</strong>
                </p>
            </div>

          `;
      }


     
     
      
// ------------------------------------------------------------
// ISSUE / DUE DATE DETECTION (uses the label helpers above)
// Priority: literal "Issue Date"/"Due Date" -> Supplier.InvoiceDate_label / DueDate_label
// Supports: dd/mm/yyyy, dd.mm.yyyy, yyyy-mm-dd, dd-MON-yyyy
// Labels support "[reverse]" and "a | b | c" (see label helpers)
// ------------------------------------------------------------
      function detectIssueAndDueDates(text, supplier = null) {
        if (!text) {
          return { issueDate: null, dueDate: null, issueLabel: null, dueLabel: null };
        }
        const t = text.replace(/\s+/g, " ");

        const issue = extractDateByLabelDetailed(t, "Issue Date")
                   || extractDateByLabelDetailed(t, supplier?.InvoiceDate_label);
        const due   = extractDateByLabelDetailed(t, "Due Date")
                   || extractDateByLabelDetailed(t, supplier?.DueDate_label);

        return {
          issueDate: issue?.value ?? null, issueLabel: issue?.label ?? null,
          dueDate:   due?.value   ?? null, dueLabel:   due?.label   ?? null
        };
      }

      function normalizeInvoiceDate(dateStr) {
        if (!dateStr) return null;
        const d = String(dateStr).trim();

        // yyyy-mm-dd -> dd/mm/yyyy
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
          const [y, m, dd] = d.split("-");
          return `${dd}/${m}/${y}`;
        }
        // dd/mm/yyyy or dd.mm.yyyy -> dd/mm/yyyy
        if (/^\d{1,2}[./]\d{1,2}[./]\d{4}$/.test(d)) {
          const [dd, m, y] = d.split(/[./]/);
          return `${dd.padStart(2, "0")}/${m.padStart(2, "0")}/${y}`;
        }
        // dd-MON-yyyy -> dd/mm/yyyy
        const months = {
          JAN: "01", FEB: "02", MAR: "03", APR: "04",
          MAY: "05", JUN: "06", JUL: "07", AUG: "08",
          SEP: "09", OCT: "10", NOV: "11", DEC: "12"
        };
        const [dd, mon, yyyy] = d.toUpperCase().split("-");
        return months[mon] ? `${dd.padStart(2, "0")}/${months[mon]}/${yyyy}` : d;
      }

      /**
       * Extracts Travel_NPO data.
       *
       * Keeps existing primary-block logic:
       *   Description -> Reiziger -> Bestemming -> Name
       *
       * Adds secondary-block logic:
       *   second Description: -> Trip Purpose / Project
       *
       * Defensive behavior:
       *   - If the second Description block is missing, TripPurpose and Project remain null.
       *   - Existing multi-person handling remains unchanged because Individual is still returned
       *     exactly as before and splitIndividuals() continues to handle comma-separated names.
       */
      function extractTravelNPOData(text, supplierType) {
          // Logic gate
          if (supplierType !== "Travel_NPO") return null;

          // Fallback for bad inputs
          if (typeof text !== "string" || !text.trim()) return [];

          // Normalize CRLF to LF; keep stream behavior compatible with existing parser
          const normalized = text.replace(/\r\n/g, "\n");

          // ------------------------------------------------------------
          // Small local helpers - scoped to Travel_NPO only
          // ------------------------------------------------------------
          function cleanTravelValue(value) {
              return String(value || "")
                  .replace(/\s+/g, " ")
                  .trim();
          }

          function escapeRegex(value) {
              return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          }

          /**
           * Returns the block after the SECOND "Description:" label.
           * Example supported:
           *   2 Description: Trip Purpose: Trip project SUNSTAR Name: [CARF] ...
           */
          function getSecondDescriptionBlock(fullText) {
              const descRegex = /Description\s*:/gi;
              const matches = [];
              let match;

              while ((match = descRegex.exec(fullText)) !== null) {
                  matches.push({
                      index: match.index,
                      end: match.index + match[0].length
                  });
              }

              // Need at least two Description labels
              if (matches.length < 2) return "";

              const secondDesc = matches[1];
              const tail = fullText.slice(secondDesc.end);

              // Stop at the next strong boundary.
              // Name: is intentionally included because the BTS sample has:
              // Description: Trip Purpose: Trip project SUNSTAR Name: [CARF] ...
              const boundaryRegex =
                  /\b(Name|Payment ID|Method|VAT Summary|Customer|Invoice Reference|Products and Services|Quantity|DESCRIPTION)\s*:?/i;

              const boundaryMatch = tail.match(boundaryRegex);

              return cleanTravelValue(
                  boundaryMatch ? tail.slice(0, boundaryMatch.index) : tail
              );
          }

          /**
           * Extracts a value from a local block, stopping before known next labels.
           */
          function extractValueFromBlock(block, label, stopLabels = []) {
              if (!block) return null;

              const stops = stopLabels
                  .filter(Boolean)
                  .map(escapeRegex)
                  .join("|");

              const pattern = stops
                  ? new RegExp(
                      `${escapeRegex(label)}\\s*:\\s*([\\s\\S]*?)(?=\\s+(?:${stops})\\s*:|$)`,
                      "i"
                    )
                  : new RegExp(
                      `${escapeRegex(label)}\\s*:\\s*([\\s\\S]*?)$`,
                      "i"
                    );

              const match = block.match(pattern);
              const value = match ? cleanTravelValue(match[1]) : null;

              return value || null;
          }

          function normalizeExtractedPdfText(text) {
            return String(text || "")
              // Peppol/document labels that may be visually split across PDF rows
              .replace(/\b(INVOICE|CREDIT MEMO|Proforma invoice)\s*\n\s*(Number\s*:)/gi, "$1 $2")
              .replace(/\b(Issue)\s*\n\s*(Date\s*:)/gi, "$1 $2")
              .replace(/\b(Due)\s*\n\s*(Date\s*:)/gi, "$1 $2")
              .replace(/\b(Document Currency)\s*\n\s*(Code\s*:)/gi, "$1 $2");
          }

          /**
           * Optional extraction from existing description text.
           * Keeps original Description unchanged, only adds TripDate as a separate property.
           *
           * Supports examples like:
           *   Van 2026-06-18 Naar 2026-06-18
           */
          function extractTripDateFromDescription(description) {
              if (!description) return null;

              const dateMatch = description.match(
                  /\bVan\s+(\d{4}-\d{2}-\d{2})\s+Naar\s+(\d{4}-\d{2}-\d{2})/i
              );

              if (!dateMatch) return null;

              const fromDate = dateMatch[1];
              const toDate = dateMatch[2];

              return fromDate === toDate ? fromDate : `${fromDate} → ${toDate}`;
          }

          // ------------------------------------------------------------
          // NEW: Secondary block extraction
          // ------------------------------------------------------------
          const secondDescriptionBlock = getSecondDescriptionBlock(normalized);

          let tripPurpose = extractValueFromBlock(
              secondDescriptionBlock,
              "Trip Purpose",
              ["Project", "Name", "Payment ID", "Method", "VAT Summary", "Customer"]
          );

          let project = extractValueFromBlock(
              secondDescriptionBlock,
              "Project",
              ["Name", "Payment ID", "Method", "VAT Summary", "Customer"]
          );

          /*
          * BTS sample fallback:
          *   Trip Purpose: Trip project SUNSTAR
          *
          * If no explicit "Project:" label exists, split "... project XYZ"
          * into:
          *   TripPurpose = "Trip"
          *   Project     = "SUNSTAR"
          *
          * This fallback is intentionally conservative and only runs when:
          *   - Project was not explicitly found
          *   - Trip Purpose contains the word "project"
          */
          if (!project && tripPurpose) {
              const embeddedProjectMatch = tripPurpose.match(/^(.+?)\s+project\s+(.+)$/i);

              if (embeddedProjectMatch) {
                  tripPurpose = cleanTravelValue(embeddedProjectMatch[1]);
                  project = cleanTravelValue(embeddedProjectMatch[2]);
              }
          }

          // ------------------------------------------------------------
          // Existing primary-block extraction logic - preserved
          // ------------------------------------------------------------

          // We scan for label boundaries, enforcing exact order:
          // Description/Omschrijving -> Reiziger -> Bestemming -> Name
          const LABELS_RE = /(Description:|Omschrijving:|Reiziger:|Bestemming:|Name:)/g;

          function findNextLabel(startIdx) {
              LABELS_RE.lastIndex = startIdx;
              const m = LABELS_RE.exec(normalized);

              if (!m) return null;

              return {
                  label: m[1],
                  index: m.index,
                  end: m.index + m[0].length
              };
          }

          const results = [];
          let cursor = 0;

          while (true) {
              const desc = findNextLabel(cursor);
              if (!desc) break;

              // Only start a primary travel block at Description or Omschrijving
              if (desc.label !== "Description:" && desc.label !== "Omschrijving:") {
                  cursor = desc.end;
                  continue;
              }

              // The next label must be Reiziger:
              const nextAfterDesc = findNextLabel(desc.end);
              if (!nextAfterDesc) break;

              if (nextAfterDesc.label !== "Reiziger:") {
                  // Example: second Description followed by Trip Purpose / Name
                  // This is not a primary traveler block, so skip safely.
                  cursor = desc.index + 1;
                  continue;
              }

              // The next label after Reiziger must be Bestemming:
              const nextAfterReiziger = findNextLabel(nextAfterDesc.end);
              if (!nextAfterReiziger) break;

              if (nextAfterReiziger.label !== "Bestemming:") {
                  cursor = nextAfterDesc.index + 1;
                  continue;
              }

              // The next label after Bestemming must be Name:
              const nextAfterBestemming = findNextLabel(nextAfterReiziger.end);
              if (!nextAfterBestemming) break;

              if (nextAfterBestemming.label !== "Name:") {
                  cursor = nextAfterReiziger.index + 1;
                  continue;
              }

              // Extract original fields exactly between labels
              const description = cleanTravelValue(
                  normalized.slice(desc.end, nextAfterDesc.index)
              ) || "Not Found";

              const individual = cleanTravelValue(
                  normalized.slice(nextAfterDesc.end, nextAfterReiziger.index)
              ) || "Not Found";

              const destination = cleanTravelValue(
                  normalized.slice(nextAfterReiziger.end, nextAfterBestemming.index)
              ) || "Not Found";

              results.push({
                  Description: description,
                  Individual: individual,
                  Destination: destination,

                  // Existing-compatible optional addition
                  TripDate: extractTripDateFromDescription(description),

                  // NEW fields from second Description block
                  TripPurpose: tripPurpose || null,
                  Project: project || null
              });

              // Continue scanning after Name:
              cursor = nextAfterBestemming.end;
          }

          return results;
      }

    
    // ------------------------------------------------------------
    // PRES Lookup Helper: Match "Individual" to "Werknemer Naam + Voornaam"
    // ------------------------------------------------------------
    
    
    function findPresEmployees(individual, Pres) {
        if (!individual || !Array.isArray(Pres)) return [];

        const target = normalizePersonName(individual);

        // First: strict normalized matches
        let hits = Pres.filter(emp =>
            emp["Werknemer Naam + Voornaam"] &&
            normalizePersonName(emp["Werknemer Naam + Voornaam"]) === target
        );

        if (hits.length > 0) return hits;

        // Second: token-subset fuzzy fallback
        const tTokens = new Set(target.split(" ").filter(Boolean));

        hits = Pres.filter(emp => {
            const eNorm = normalizePersonName(emp["Werknemer Naam + Voornaam"]);
            const eTokens = new Set(eNorm.split(" ").filter(Boolean));

            // require that tokens substantially overlap
            const overlap = [...tTokens].filter(tok => eTokens.has(tok)).length;
            return overlap >= Math.min(tTokens.size, eTokens.size);
        });

        return hits;
    }


      // Person Name Normalization (remove honorifics, normalize case/spaces)
      // ------------------------------------------------------------
      function normalizePersonName(raw) {
          if (!raw) return "";
          let s = String(raw)
              .replace(/\u00A0/g, " ")           // NBSP -> space
              .replace(/[.,]/g, " ")             // drop dots/commas that sometimes slip in
              .replace(/\s+/g, " ")              // collapse spaces
              .trim();

          // Remove common honorifics (Dutch/EN variants seen on travel PDFs)
          // Examples: Mr, Mevr, Dhr, Mevrouw, Mvr, Mw, Mrs, Ms (with/without dot)
          s = s.replace(/\b(mr|mrs|ms|mevr|mevrouw|dhr|mvr|mw)\b\.?/gi, "").replace(/\s+/g, " ").trim();

          // We keep original ordering "LAST LAST FIRST" as it
          // appears consistently on these BTS slips; PRES uses "De Dieu Jan" which matches token order.
          // Make a canonical lowercase for comparisons.
          return s.toLowerCase();
      }

      
          // ------------------------------------------------------------
          // Split multiple individuals listed on one invoice line
         
          // ------------------------------------------------------------
          function splitIndividuals(individualRaw) {
              if (!individualRaw) return [];

              return individualRaw
                  .split(",")                 // split by comma
                  .map(s => s.trim())
                  .filter(Boolean);
          }


                          
    // ------------------------------------------------------------
    // Main Processing Logic
    // ------------------------------------------------------------
    let Approver = [];
    let Company = [];
    let Manual = [];
    let Supplier = [];
    let Exception = [];
    let PoData = [];
    let Pres = [];
    let APAnalysis = [];
    let SupplierHistory = [];   // cons_GroupSupplierSegments_qry.json (loaded once at startup)
    let SupplierTaxRates = null; // VATSupplierTaxRates_tb.json (null = not loaded / failed to load)
    let SupplierIBANGroup = null; // rep18SuppIBANGroup_qry.json (null = not loaded / failed to load)
    let PoolEquipment = [];     // PoolEquipment_qry.json (rental rule in postingRecommender.js)

    (async () => {
      const data = await loadJSONData();
      Approver = data.Approver;
      Company = data.Company;
      Manual = data.Manual;
      Supplier = data.Supplier;
      Exception = data.Exception;
      PoData = data.PoData;
      Pres = data.Pres;
      APAnalysis = data.APAnalysis;
      SupplierHistory = data.SupplierHistory || [];
      SupplierTaxRates = Array.isArray(data.SupplierTaxRates) ? data.SupplierTaxRates : null;
      SupplierIBANGroup = data.SupplierIBANGroup ?? null; // structure is validated by ibanValidation.js
      PoolEquipment = Array.isArray(data.PoolEquipment) ? data.PoolEquipment : [];
    })();

    // ------------------------------------------------------------
    // Used VAT code(s) — reference lookup in VATSupplierTaxRates_tb.json
    // Displays the "Used VAT code" field (previously "Tax Rate").
    // Link: Supplier.json "Supplier Name" (supplier already detected by VAT in STEP 1)
    //       ↔ VATSupplierTaxRates_tb.json "Supplier/Customer".
    // Same key normalization as loadAndDisplaySupplierSegments(): trim + lowercase.
    // No fuzzy matching. Values are shown exactly as stored; null/blank is never
    // converted to 0%. This is reference data only — it is NOT the invoice's
    // detected VAT rate.
    // ------------------------------------------------------------
    function getSupplierTaxRates(supplier, taxRateTable) {
      if (!Array.isArray(taxRateTable)) return { status: "TABLE_NOT_LOADED", rates: [], blankCount: 0 };
      const supplierName = String(supplier?.["Supplier Name"] ?? "").trim().toLowerCase();
      if (!supplierName) return { status: "SUPPLIER_NOT_IDENTIFIED", rates: [], blankCount: 0 };

      const matches = taxRateTable.filter(row =>
        String(row?.["Supplier/Customer"] ?? "").trim().toLowerCase() === supplierName
      );
      if (!matches.length) return { status: "NOT_FOUND", rates: [], blankCount: 0 };

      const rates = [];
      let blankCount = 0;
      for (const row of matches) {
        const value = row?.["Used VAT code"];
        const text = value == null ? "" : String(value).trim();
        if (!text) { blankCount += 1; continue; }
        if (!rates.includes(text)) rates.push(text); // drop only genuinely identical values
      }
      return { status: rates.length ? "FOUND" : "BLANK", rates, blankCount, matchCount: matches.length };
    }

    function renderSupplierTaxRates(result) {
      const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
      })[c]);
      const label = "🏷️ Used VAT code(s):";
      let body;
      switch (result?.status) {
        case "FOUND":
          body = `<strong>${result.rates.map(esc).join(" | ")}</strong>` +
            (result.blankCount
              ? ` <span style="color:#666;">(${result.blankCount} matching record(s) with blank Used VAT code ignored)</span>`
              : "");
          break;
        case "BLANK":
          body = `<span class="app-warning">Not available (Used VAT code is blank in supplier tax table)</span>`;
          break;
        case "NOT_FOUND":
          body = `Not found in supplier tax table`;
          break;
        case "SUPPLIER_NOT_IDENTIFIED":
          body = `Supplier not identified`;
          break;
        default:
          body = `<span class="app-warning">⚠️ Supplier tax table (VATSupplierTaxRates_tb.json) not loaded</span>`;
      }
      return `<div id="supplierTaxRatesInfo" style="margin-bottom:8px;">${label} ${body}` +
        ` <span style="color:#666;">(reference: VATSupplierTaxRates_tb.json)</span></div>`;
    }

    // ------------------------------------------------------------
    // Early Initiated Status check
    // Matches an invoice number against APanalysis_EarlyInitiatedStatusGrouped_qry.json,
    // restricted to rows whose Business Unit ends with the current CompanyID
    // (the same invoice number can exist for different business units).
    // ------------------------------------------------------------
    function detectEarlyInitiatedInvoice(invoiceNumber, company, apAnalysisArray) {
      if (!invoiceNumber || !company?.CompanyID || !Array.isArray(apAnalysisArray)) return [];

      const invNorm = String(invoiceNumber).trim().toLowerCase();
      const compId = company.CompanyID.trim().toUpperCase();

      return apAnalysisArray.filter(row => {
        const rowInv = String(row["Invoice Number"] || "").trim().toLowerCase();
        const bu = String(row["Business Unit"] || "").trim().toUpperCase();
        const buSuffix = bu.slice(-3); // last three letters of Business Unit → CompanyID
        return rowInv === invNorm && buSuffix === compId;
      });
    }

    // Renders the whole matched row as plain text (no highlighting)
    function renderEarlyInitiatedLine(row) {
      if (!row) return "";
      const fields = Object.entries(row)
        .map(([key, val]) => `${key}: ${val ?? ""}`)
        .join(" | ");
      return `<span class="app-warning">⚠️ Invoice already found in Early Initiated Status report → ${fields}</span>`;
    }

    document.getElementById("processBtn").addEventListener("click", async () => {

      // 🧹 Clear all output areas before new processing
      document.getElementById("result").innerHTML = "";
      document.getElementById("dbg").innerHTML = "";
      document.getElementById("manualSugest").innerHTML = "";
      document.getElementById("lines").innerHTML = "";
      document.getElementById("otherResult").innerHTML = "";
      document.getElementById("base64Input").value = "";
      window.__poCustomers = [];       // reset collected PO customers
      window.__lastPoRows = [];        // reset cached PO rows
      window.__lastApprover = null;    // reset approver from previous invoice
      window.__lastInvoice = null;     // reset invoice object
      window.__lastIbanCheck = null;   // reset IBAN check result (masked values only)
      window.__ibanCheckRunId = (window.__ibanCheckRunId || 0) + 1; // invalidates a still-running OCR check

      
      const aiMsgs = document.getElementById("ap-ai-messages");
          if (aiMsgs) aiMsgs.innerHTML = "";

      
      const file = document.getElementById("pdfFile").files[0];
      const res = document.getElementById("result");
      const ins = document.getElementById("lines");
      if (!file) return res.textContent = "⚠️ Please select a PDF first.";

      res.innerHTML = "⏳ Reading PDF...";
      try {
        const text = await extractTextFromPDF(file);
        console.log("🔍 FULL PDF TEXT:\n", text);
        if (!text) throw new Error("No readable text found in PDF.");
        
        let output = "";

       // STEP 1 — Enhanced Supplier VAT validation
        let supplier = null;
        let supplierVAT = null;

        for (const s of Supplier) {
          // Normalize both the supplier VAT and the text content to digits only
          const vatNorm = normalizeVAT(s.VAT);        // e.g. "BE0475653257" → "0475653257"
          const textNorm = normalizeVAT(text);        // removes all letters, spaces, dots

          // Create two variants to check in PDF:
          // 1️⃣ Full VAT (with prefix like "BE0475653257")
          // 2️⃣ Numeric-only VAT ("0475653257")
          const fullVAT = s.VAT.replace(/[^A-Z0-9]/g, ""); // clean supplier VAT string
          const numericVAT = vatNorm;                       // just the digits part

          // Normalize text for both versions
          const textUpper = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
          const textDigits = text.replace(/[^0-9]/g, "");

          // ✅ Match either the full VAT or numeric-only VAT
          if (textUpper.includes(fullVAT) || textDigits.includes(numericVAT)) {
            supplier = s;
            supplierVAT = s.VAT;
            output += `✅ Supplier VAT found (matched ${
              textUpper.includes(fullVAT) ? "full" : "numeric-only"
            }): ${s.VAT} (<strong>${s["Supplier Name"]}</strong>)\n`;
            break;
          }
        }
          if (supplier) {
            handleProvisionExcelTemplate(supplier);
        }

        // If no supplier found
        if (!supplier) {
          output += `❌ No Supplier VAT match found in PDF.\n`;
        }
        

        // STEP 2 — Company detection
    let ourCompanyVAT = null;
    let company = null;
    let companyMatchMethod = null;

    const normalizedPdfText = normalizeText(text);

    for (const c of Company) {

        // PRIORITY 1: CompanyOfficialName
        const visibleCompanyMatch =
            c?.CompanyOfficialName &&
            normalizedPdfText.includes(
                normalizeText(c.CompanyOfficialName)
            );

        if (visibleCompanyMatch) {
            company = c;
            ourCompanyVAT = c.CompanyBTW;
            companyMatchMethod = "NAME";

            console.group("COMPANY MATCH");

            console.log("Company:", c.CompanyName);
            console.log("OfficialName:", c.CompanyOfficialName);

            const searchValue = normalizeText(c.CompanyOfficialName);
            const idx = normalizedPdfText.indexOf(searchValue);

            console.log("Normalized Search:", searchValue);
            console.log("Found At Position:", idx);

            if (idx >= 0) {
                console.log(
                    "Context:",
                    normalizedPdfText.substring(
                        Math.max(0, idx - 50),
                        idx + searchValue.length + 50
                    )
                );
            }

            console.groupEnd();

            break;
        }

        // PRIORITY 2: VAT fallback
        const vatNorm = normalizeVAT(c.CompanyBTW);

        if (
            vatNorm &&
            normalizeVAT(text).includes(vatNorm)
        ) {
            company = c;
            ourCompanyVAT = c.CompanyBTW;
            companyMatchMethod = "VAT";

            console.warn(
                `<span class="app-warning">⚠️ Company matched by VAT fallback: ${c.CompanyBTW}</span>`
            );

            break;
        }
    }



        if (company) {

        output += `✅ Company detected: <strong>${company.CompanyName} | ${company.CompanyOfficialName}</strong>\n`;

        if (companyMatchMethod === "NAME") {

            output += `✅ Matched by Official Company Name\n`;

            output += `🏦 Company VAT: <strong>${company.CompanyBTW}</strong>\n`;

        } else if (companyMatchMethod === "VAT") {

            output += `
            <div><span class="app-warning">
                ⚠️ Company matched ONLY by VAT number.
                The VAT may come from hidden PDF text.
                Please verify manually.
            </span></div>`;

            output += `🏦 VAT detected: <strong>${company.CompanyBTW}</strong>\n`;
        }

    } else {

        output += `<span class="app-warning">⚠️ <strong>No company detected.</strong></span>\n`;

    }
    // --------------------------------------------------
    // STRICT VAT VALIDATION
    // --------------------------------------------------

    // --------------------------------------------------
    // STRICT VAT + COMPANY NAME VALIDATION
    // --------------------------------------------------
    const vatValidation = validateCompanyVAT(text, company);

    if (vatValidation.vatValid) {

        output += `
    ✅ Recipient VAT validated:
    <strong>${vatValidation.extractedVAT}</strong>
    matches Company.CompanyBTW
    (<strong>${company.CompanyBTW}</strong>)
    \n`;

    } else {

        output += `<span class="app-warning">
    <div>
    ⚠️ COMPANY VAT VALIDATION FAILED
    </div>
    </span>`;

        output += `${vatValidation.message}\n`;

        if (vatValidation.extractedVAT) {
            output += `
    📄 Invoice VAT:
    <strong>${vatValidation.extractedVAT}</strong>\n`;
        }

        output += `
    🏦 Expected VAT:
    <strong>${company?.CompanyBTW ?? "N/A"}</strong>\n`;
    }


    // --------------------------------------------------
    // COMPANY OFFICIAL NAME VALIDATION
    // Run/display only when VAT passed
    // --------------------------------------------------
    if (vatValidation.vatValid) {

        if (vatValidation.nameValid) {

            output += `
    ✅ Recipient name validated:
    <strong>${vatValidation.extractedCompanyName}</strong>
    matches Company.CompanyOfficialName
    (<strong>${company.CompanyOfficialName}</strong>)
    \n`;

        } else {

            output += `<span class="app-warning">
    <div>
    ⚠️ COMPANY NAME VALIDATION FAILED
    </div>
    </span>`;

            output += `${vatValidation.message}\n`;

            if (vatValidation.extractedCompanyName) {
                output += `
    📄 Invoice customer:
    <strong>${vatValidation.extractedCompanyName}</strong>\n`;
            }

            output += `
    🏦 Expected customer:
    <strong>${company?.CompanyOfficialName ?? "N/A"}</strong>\n`;
        }
    }
            

        // --------------------------------------------------
        // IBAN VALIDATION — rep18SuppIBANGroup_qry (ibanValidation.js)
        // Shown before the PO / NPO line. Isolated so it can never block processing.
        // Text check runs now; an OCR fallback (if needed) runs after the results are shown.
        // --------------------------------------------------
        let ibanOcrPending = null;
        const ibanRunId = window.__ibanCheckRunId;
        try {
          if (window.IbanValidation) {
            const ibanCheck = window.IbanValidation.checkTextPhase({
              table: SupplierIBANGroup,
              supplierVAT,
              text
            });
            window.__lastIbanCheck = ibanCheck.result;
            ibanOcrPending = ibanCheck.pendingOcr;
            output += window.IbanValidation.renderIbanCheck(ibanCheck.result);
          } else {
            output += `<div id="ibanCheckStatus" class="app-warning" role="status">⚠️ IBAN check could not run [ERROR]<br>ibanValidation.js is not loaded.<br>🔎 <strong>Verify the IBAN manually on the invoice.</strong></div>`;
          }
        } catch (ibanErr) {
          console.warn("IBAN check failed:", ibanErr?.name || "Error");
          output += `<div id="ibanCheckStatus" class="app-warning" role="status">⚠️ IBAN check could not run [ERROR]<br>Technical error during the IBAN check.<br>🔎 <strong>Verify the IBAN manually on the invoice.</strong></div>`;
        }

        //Check if SullplierType ends with PO or NPO
        
        const supplierTypeRaw = supplier?.SupplierType || "";
        if (supplierTypeRaw.substring(supplierTypeRaw.length - 3) == "_PO") {
            output += "✅ Supplier requires a Purchase Order.\n";
            // Existing PO-checking logic remains unchanged
        } else if (supplierTypeRaw.substring(supplierTypeRaw.length - 3) == "NPO") {
            output += "ℹ️ PO is not mandatory.\n";
        }


        
        


// STEP 3 — Detect ALL Clients + Approvers + Segments + Client Numbers (NO BLACKLIST, NO AUTO-ASSIGN)
let approver = null;
let detectedClientNames = [];
let detectedClientNumbers = [];

if (supplierTypeRaw.endsWith("NPO")) {

    const pdfTextNorm = normalizeText(text);

    // ----------------------------------------------------
    // 1) DETECT ALL CLIENT NAMES + APPROVER + SEGMENTS
    // ----------------------------------------------------
    for (const a of Approver) {
        const clientNorm = normalizeText(a.Client);

        if (clientNorm && pdfTextNorm.includes(clientNorm)) {
            detectedClientNames.push({
                client: a.Client.trim(),
                approver: a.Approver.trim(),
                segments: a.Segments?.trim() || null,
                from: "Client Name"
            });
        }
    }

    // Deduplicate by normalized client
    detectedClientNames = detectedClientNames.filter(
        (v, i, arr) =>
            arr.findIndex(o => normalizeText(o.client) === normalizeText(v.client)) === i
    );

    // ----------------------------------------------------
    // 2) DETECT ALL CLIENT NUMBERS
    // ----------------------------------------------------
    for (const a of Approver) {
        if (a["Client Number"]) {
            const codes = a["Client Number"]
                .toString()
                .split(/[;,:)(]/)
                .map(c => c.trim())
                .filter(Boolean);

            const foundCode = codes.find(code => text.includes(code));

            if (foundCode) {
                detectedClientNumbers.push({
                    client: a.Client.trim(),
                    approver: a.Approver.trim(),
                    segments: a.Segments?.trim() || null,
                    from: "Client Number",
                    foundCode
                });
            }
        }
    }

    // Deduplicate client numbers
    detectedClientNumbers = detectedClientNumbers.filter(
        (v, i, arr) =>
            arr.findIndex(o => normalizeText(o.client) === normalizeText(v.client)) === i
    );

    // ----------------------------------------------------
    // 3) MERGE CLIENT NAME MATCHES + CLIENT NUMBER MATCHES
    // ----------------------------------------------------
    const merged = [...detectedClientNames];

    detectedClientNumbers.forEach(num => {
        const exists = merged.find(
            x => normalizeText(x.client) === normalizeText(num.client)
        );
        if (!exists) merged.push(num);
    });

    // ----------------------------------------------------
    // 4) DISPLAY OUTPUT
    // ----------------------------------------------------
    if (merged.length > 0) {
        output += `<strong>🔎 Detected Clients & Approvers:</strong><br><br>`;

        merged.forEach(c => {
            let line = `• <span class="detected-client">${c.client}</span> → Approver: <strong>${c.approver}</strong>`;

            if (c.from === "Client Number") {
                line += ` <span style="color:#666;">(matched by Client Number: ${c.foundCode})</span>`;
            } else {
                line += ` <span style="color:#666;">(matched by name)</span>`;
            }

            // ✔ Show Segments if not empty
            if (c.segments) {
                line += `<br>&nbsp;&nbsp;&nbsp;&nbsp;📦 Segments: <code>${c.segments}</code>`;
            }

            output += line + "<br>";
        });

        output += `<br><span class="app-warning">⚠️ Multiple possible clients — please choose manually.</span><br><br>`;
    } 
    else {
        output += `❌ <strong>No Client Names or Client Numbers detected.</strong><br><br>`;
    }

    // IMPORTANT: Do NOT auto-assign approver
    approver = null;
}






        // --- Detect document type ---
        const docType = detectDocumentType(text);
        if (docType === 'Invoice'){
          output += `🧾 Document Type: <strong>${docType}</strong>\n`;
        }
        else {
          output += `🧾 Document Type: <div style="background-color:red; color:white; font-weight:bold; padding:1px 1px;">
                      ${docType}
                      </div>\n`
        }
        

        // --- Detect invoice number ---
        const invoiceNumberInfo = detectInvoiceNumberDetailed(text, supplier);
        const invoiceNumber = invoiceNumberInfo?.value ?? null;
        const invoiceNumberPeppol = detectInvoiceNumberPeppol(text, supplier);
        const via = s => `<span style="color:#666;">(via ${s})</span>`;
        if (invoiceNumberPeppol) {
          output += `🔢 Invoice Number detected: <strong>${invoiceNumberPeppol}</strong> ${via("Peppol")}\n`;
        }
        else if(invoiceNumber) {
          output += `🔢 Invoice Number detected: <strong>${invoiceNumber}</strong> ${via(invoiceNumberInfo.label)}\n`;
        }
        else {
        output += '<span class="app-warning">⚠️ <strong>The Invoice Number is not detected, check it manually!</strong></span>\n';
        }

        // --- Check invoice number against Early Initiated Status report (per CompanyID) ---
        const finalInvoiceNumber = invoiceNumberPeppol || invoiceNumber || null;
        if (finalInvoiceNumber && company) {
          const earlyMatches = detectEarlyInitiatedInvoice(finalInvoiceNumber, company, APAnalysis);
          if (earlyMatches.length > 0) {
            earlyMatches.forEach(row => {
              output += renderEarlyInitiatedLine(row) + "\n";
            });
          } else {
            output += `✅ Invoice Number not found in Early Initiated Status report for ${company.CompanyID}.\n`;
          }
        }

        // --- Reverse charge detection ---
        const reverseChargeMessage = detectReverseCharge(text);
        if (reverseChargeMessage) {
            output += reverseChargeMessage + "\n";
        }

        
        // 🔎 Detect Issue Date & Due Date (dd/mm/yyyy after "Issue Date:")
        let { issueDate, dueDate, issueLabel, dueLabel } = detectIssueAndDueDates(text, supplier);
        
        issueDate = normalizeInvoiceDate(issueDate);
        dueDate   = normalizeInvoiceDate(dueDate);

        if (issueDate) {
          
          output += `📅 Issue Date: <strong>${issueDate}</strong> ${via(issueLabel)}\n`;
        } else {
          output += `<span class="app-warning">⚠️ Issue Date not found.</span>\n`;
        }
        if (dueDate) {
          
          output += `⏳ Due Date: <strong>${dueDate}</strong> ${via(dueLabel)}\n`;
        } else {
          output += `<span class="app-warning">⚠️ Due Date not found.</span>\n`;
        }
        //Display Currency Symbol
        
        const currencyMatch = text.match(/\b(EUR|USD|GBP|RON|CHF|JPY|€)\b/i);
        const currency = currencyMatch ? currencyMatch[1].toUpperCase() : "Unknown";
        output += `💱 Currency detected: <strong>${currency}</strong>\n`;
        // Currency validation (alert only) — reuses the `currency` value detected above.
        // EUR (any case) and the € symbol are treated as EUR. "Unknown" (not detected)
        // keeps the existing behavior: no currency alert is added.
        const normalizedCurrency = String(currency ?? "").trim().toUpperCase();
        if (normalizedCurrency && normalizedCurrency !== "UNKNOWN" &&
            normalizedCurrency !== "EUR" && normalizedCurrency !== "€") {
          output += `<span class="app-warning">⚠️ <strong>Invoice currency is not EUR. Detected currency: ${normalizedCurrency}.</strong></span>\n`;
        }
              
        
        // 🔑 Special Keyword Detection (Manual "All" rows) — checks PDF text + matched PO fields
          try {
            const allManualRows = Manual.filter(m => (m.OperationType || "").toString().trim().toLowerCase() === "all");
            const keywordList = allManualRows
              .map(m => {
                const raw = (m["ManualRC/NRC"] || "").toString().trim();
                const idx = raw.indexOf(":");
                const keyword = (idx > -1 ? raw.slice(0, idx) : raw).trim();
                const comment = (idx > -1 ? raw.slice(idx + 1) : "").trim();
                return { keyword, comment };
              })
              .filter(k => k.keyword);

            if (keywordList.length) {
              const foundKeywords = new Map(); // keyword -> comment
              const textUpper = text.toUpperCase();

              // 1) Match against full PDF text
              keywordList.forEach(({ keyword, comment }) => {
                if (textUpper.includes(keyword.toUpperCase())) foundKeywords.set(keyword, comment);
              });

              // 2) Match against detected PO rows (Header Description, Distribution Details, Project)
              const poNumbersForKeywords = detectPoNumbers(text, company);
              if (poNumbersForKeywords && poNumbersForKeywords.length) {
                const fieldsToCheck = ["PO Header Description", "DistributionDetails", "PROJECT"];
                poNumbersForKeywords.forEach(po => {
                  const rows = PoData.filter(r => String(r["PO Number"]) === String(po));
                  rows.forEach(row => {
                    fieldsToCheck.forEach(field => {
                      const val = (row[field] ?? "").toString().toUpperCase();
                      if (!val) return;
                      keywordList.forEach(({ keyword, comment }) => {
                        if (val.includes(keyword.toUpperCase())) foundKeywords.set(keyword, comment);
                      });
                    });
                  });
                });
              }

              if (foundKeywords.size > 0) {
                const display = [...foundKeywords.entries()]
                  .map(([kw, c]) => c ? `${kw} (${c})` : kw)
                  .join(", ");
                output += `<span class="app-warning"><div style="background-color:red; color:white; font-weight:bold; padding:4px 6px; display:inline-block; margin-top:4px;">
                            ⚠️ Special keyword(s) detected: ${display}
                          </div></span>\n`;
              }
            }
          } catch (e) {
            console.error("Keyword detection failed:", e);
          }

  // --------------------------------------------------------------------
  // NEW: Exception/Supplier relational check after "Currency detected"
  

  try {
    // Guard rails: ensure the expected objects exist in scope
    // If your architecture changes later (e.g., modularization), you may need to pass these in.
    if (!Array.isArray(Exception)) {
      // Placeholder/comment per instructions: data source reference needed if not in scope
      console.warn("Exception table is not in scope here. Ensure Exception JSON is loaded and accessible.");
    } else if (!company?.CompanyID) {
      console.warn("CompanyID is missing; cannot compare Exception.ExceptionID === CompanyID.");
    } else if (!supplier?.VAT) {
      console.warn("Supplier VAT is missing; cannot compare Exception.ExceptionBTW === Supplier.VAT.");
    } else {
      // STRICT (===) comparisons as required
      // Find ALL Exception rows for this company + supplier VAT.
      // filter() is required because the same supplier can have multiple comments.
      const matchedExceptions = Exception.filter(e =>
        e?.ExceptionID === company.CompanyID &&
        e?.ExceptionBTW === supplier.VAT
      );

      // Display every non-empty SegmentException, one comment per line.
      const segmentExceptions = matchedExceptions
        .map(e => e?.SegmentException)
        .filter(segEx => typeof segEx === "string" && segEx.trim() !== "")
        .map(segEx => segEx.trim());

      segmentExceptions.forEach(segEx => {
        output += `<div style="background-color:red; color:white; font-weight:bold; padding:4px 6px; display:inline-block; margin-bottom:2px;">
                    ${segEx}
                  </div><br>\n`;
      });

    }
  } catch (e) {
    console.error("Exception comparison/appending failed:", e);
  }


        // 🔍 Detect Purchase Order Number(s) right after invoice number
        const poNumbers = detectPoNumbers(text, company);

         // ------------------------------------------------------------
        // MULTI-PERIOD / HIGH-AMOUNT CHECK
        // Three independent sources:
        //   1. PO Header Description
        //   2. Period indications in the invoice PDF text
        //   3. Invoice amount in the PDF text
        // ------------------------------------------------------------
        const escapeMultiPeriodHtml = value =>
          String(value ?? "").replace(/[&<>"']/g, character => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;",
            '"': "&quot;", "'": "&#39;"
          })[character]);

        // SOURCE 1: PO Header Description only.
        const poHeaderDetections = [];
        if (poNumbers?.length && typeof window.checkMultiPeriodInvoice === "function") {
          poNumbers.forEach(po => {
            PoData
              .filter(row => String(row["PO Number"]) === String(po))
              .forEach(row => {
                const description = String(row["PO Header Description"] ?? "").trim();
                if (!description) return;

                const detected = window.checkMultiPeriodInvoice(description);
                if (detected) {
                  poHeaderDetections.push({
                    poNumber: String(po),
                    detected: String(detected)
                  });
                }
              });
          });
        }

        const uniquePoHeaderDetections = Array.from(
          new Map(
            poHeaderDetections.map(item => [
              `${item.poNumber}|${item.detected}`,
              item
            ])
          ).values()
        );

        // SOURCE 2: Invoice PDF text only.
        const invoicePeriodResult =
          typeof window.checkMultiPeriodInvoice === "function"
            ? window.checkMultiPeriodInvoice(text)
            : null;

        // SOURCE 3: Invoice PDF amount only.
        // detectMultiPeriod.js first checks Net Payable -> Exemption;
        // only if that extraction fails does it use Supplier.Amount_label.
        const highAmountResult =
          typeof window.checkHighInvoiceAmountWithSupplier === "function"
            ? window.checkHighInvoiceAmountWithSupplier(text, supplier)
            : null;

        const multiPeriodSourceRows = [];

        uniquePoHeaderDetections.forEach(item => {
          multiPeriodSourceRows.push(`
            <div class="multi-period-source-row">
              <strong>PO Header Description (${escapeMultiPeriodHtml(item.poNumber)}):</strong>
              ${escapeMultiPeriodHtml(item.detected)}
            </div>
          `);
        });

        if (invoicePeriodResult) {
          multiPeriodSourceRows.push(`
            <div class="multi-period-source-row">
              <strong>Invoice period:</strong>
              ${escapeMultiPeriodHtml(invoicePeriodResult)}
            </div>
          `);
        }

        if (highAmountResult?.normalized) {
          const amountMethod = highAmountResult.method
            ? ` (${escapeMultiPeriodHtml(highAmountResult.method)})`
            : "";

          multiPeriodSourceRows.push(`
            <div class="multi-period-source-row">
              <strong>Invoice amount${amountMethod}:</strong>
              ${escapeMultiPeriodHtml(highAmountResult.normalized)}
            </div>
          `);
        }

        if (multiPeriodSourceRows.length) {
          output += `
            <div id="multiPeriodInvoiceStatus"
                 class="multi-period-status multi-period-status--warning"
                 role="status" aria-live="polite">
              <div><strong>⚠️ Multi-period cost indication found</strong></div>
              ${multiPeriodSourceRows.join("")}
            </div>
          
`;
        } else {
          output += `
            <div id="multiPeriodInvoiceStatus"
                 class="multi-period-status multi-period-status--success"
                 role="status" aria-live="polite">
              ✅ Multiperiod indication not found
            </div>
          
`;
        }

        let tableHTML = `
        <table id="poItemsTable" border="1" style="border-collapse: collapse; width: 100%;">
            <thead>
                <tr style="background:#f2f2f2;">
                    <th>Business Unit</th>
                    <th>PO Number</th>
                    <th>PO Header Description</th>
                    <th>Ship To Location</th>
                    <th>Buyer</th>
                    <th>Item Description</th>
                    <th>PO Status</th>
                    <th>PO Total Amount</th>
                    <th>Supplier</th>
                    <th>Distribution Details</th>
                    <th>PROJECT</th>
                    <th>Customer</th>
                    <th>Pass On Customer</th>
                    <th>Cost Center</th>
                    <th>Current Account Linking User</th>
                </tr>
            </thead>
            <tbody>
        `;

        
        if (supplierTypeRaw.substring(supplierTypeRaw.length - 3) === "_PO") {
            if (poNumbers && poNumbers.length) {

                output += `📦 Purchase Order(s) detected:\n`;

                poNumbers.forEach((po, poIndex) => {
                    const rowBg = (poIndex % 2 === 0) ? "#ffffff" : "#e9e9e9"; // 1st, 3rd, 5th PO → white | 2nd, 4th, 6th PO → light grey
                    const matches = PoData.filter(row =>
                        String(row["PO Number"]) === String(po)
                    );

                    if (matches.length > 0) {
                        matches.forEach(match => {

                            // ───────────────────────────────────────────────
                            // NORMALIZED VALUES
                            // ───────────────────────────────────────────────
                            const statusValue = (match["PO Status"] ?? "").toString().trim().toUpperCase();
                            const supplierPDF = (supplier["Supplier Name"] ?? "").toString().trim().toLowerCase();
                            const supplierPO = (match["Supplier"] ?? "").toString().trim().toLowerCase();
                            const passOnValue = match["Pass On Customer"];

                            // ───────────────────────────────────────────────
                            // BAD (RED) STATUSES stay unchanged
                            // ───────────────────────────────────────────────
                            const isBadStatus = ["CANCELED", "CLOSED", "REJECTED", "PENDING APPROVAL"].includes(statusValue);

                            const statusStyle = isBadStatus
                                ? "background-color:red; color:white; font-weight:bold;"
                                : "";

                            // ───────────────────────────────────────────────
                            // SUPPLIER MATCH CHECK (GREEN)
                            // Case-insensitive, trimmed, partial allowed
                            // ───────────────────────────────────────────────
                            const isSupplierMatch =
                                supplierPDF.length > 0 &&
                                supplierPO.length > 0 &&
                                (
                                    supplierPDF === supplierPO ||            // exact match
                                    supplierPO.includes(supplierPDF) ||      // PDF-name inside PO-name
                                    supplierPDF.includes(supplierPO)         // PO-name inside PDF-name
                                );

                            const supplierStyle = isSupplierMatch
                                ? "background-color:green; color:white; font-weight:bold;"
                                : "background-color:red; color:white; font-weight:bold;";

                            // ───────────────────────────────────────────────
                            // PASS ON CUSTOMER VALIDATION (GREEN)
                            // Must NOT be literal "null" string and NOT actual null
                            // ───────────────────────────────────────────────
                            const isPassOnCustomerValid =
                                passOnValue !== null &&
                                passOnValue !== "null" &&
                                passOnValue !== "" &&
                                passOnValue !== "NO" &&
                                typeof passOnValue !== "undefined";

                            const passToStyle = isPassOnCustomerValid
                                ? "background-color:green; color:white; font-weight:bold;"
                                : "";

                            // ───────────────────────────────────────────────
                            
                            // --- NEW: COLLECT PO CUSTOMERS FOR CLIENT FALLBACK LOGIC ---
                            // Per PO row: PO "Customer" first (existing rule), then
                            // Segment 6 of this row's DistributionDetails when Customer is empty.
                            if (!window.__poCustomers) window.__poCustomers = [];
                            window.__poCustomers.push(...resolvePoRowCustomers(match));

                            
                            
                            // ROW RENDERING
                            // ───────────────────────────────────────────────
                            tableHTML += `
                <tr style="background-color:${rowBg};">
                    <td>${match["Business Unit"]}</td>
                    <td>${match["PO Number"]}</td>
                    <td>${match["PO Header Description"]}</td>
                    <td>${match["Ship To Location"]}</td>
                    <td>${match["Buyer"]}</td>
                    <td>${match["Item Description"]}</td>
                    <td style="${statusStyle}">${match["PO Status"]}</td>
                    <td>${match["PO Total Amount"]}</td>
                    <td style="${supplierStyle}">${match["Supplier"]}</td>
                    <td>${match["DistributionDetails"]}</td>
                    <td>${match["PROJECT"]}</td>
                    <td>${match["Customer"]}</td>
                    <td style="${passToStyle}">${match["Pass On Customer"]}</td>
                    <td>${match["Cost Center"]}</td>
                    <td>${match["Current Account Linking User"]}</td>
                </tr>
                `;
                        });

                    } else {
                        // NOT FOUND placeholder row
                        tableHTML += `
                <tr style="background-color:${rowBg};">
                    <td>N/A</td>
                    <td>${po}</td>
                    <td>N/A</td>
                    <td>N/A</td>
                    <td>N/A</td>
                    <td>N/A</td>
                    <td>Not Found</td>
                    <td>N/A</td>
                    <td>N/A</td>
                    <td>N/A</td>
                    <td>N/A</td>
                    <td>N/A</td>
                    <td>N/A</td>
                    <td>N/A</td>
                    <td>N/A</td>
                </tr>
                `;
                    }
                });

                tableHTML += "</tbody></table>";
                output += tableHTML;

            } else {
                output += `<span class="app-warning">⚠️ No Purchase Order number detected for company ID ${company?.CompanyID || "N/A"}.</span>\n`;
            }
        }


         //else {
          //output2.innerHTML += '<form id="invoiceForm" style="margin-top:8px;"><label for="invNum">Insert the Invoice Number:</label><br><input type="text" id="invNum" name="invNum" style="width:200px; margin-top:4px;"><br><br><button type="button" id="checkInvBtn">Check in PDF</button></form>';
        //}
        

        
        // Wait for input check button click
        setTimeout(() => {
          const btn = document.getElementById("checkInvBtn");
          if (btn) {
            btn.addEventListener("click", () => {
              const inv = document.getElementById("invNum")?.value?.trim();
              if (!inv) {
                alert("⚠️ Please enter an invoice number first.");
                return;
              }

              const found = text.toLowerCase().includes(inv.toLowerCase());
              const resultBox = document.getElementById("result");
              if (found) {
                resultBox.innerHTML += `<br>✅ Manual Invoice Number "${inv}" found in PDF.`;
              } else {
                resultBox.innerHTML += `<br>❌ Manual Invoice Number "${inv}" not found in PDF.`;
              }
            });
          }
        }, 0);

        // Fallback by Client Number (supports comma/semicolon)
        //if (supplierTypeRaw.substring(supplierTypeRaw.length - 3) == "NPO"){
          //if (!approver) {
            //for (const a of Approver) {
              //if (a["Client Number"]) {
                //const codes = a["Client Number"].toString().split(/[;,:)(]/).map(c => c.trim()).filter(Boolean);
                //const foundCode = codes.find(code => text.includes(code));
                //if (foundCode) {
                  //approver = a;
                  //output += `✅ Client Number "<strong>${foundCode}</strong>" detected → Approver: <strong>${a.Approver}</strong>\n`;
                  //break;
                //}
              //}
            //}
          //}

          //if (!approver) output += `⚠️ No Approver or Client detected in PDF.\n`;
        //}
        //Insert Lines
        //Detect Tax Classification on the PDF
        //let ourCountry = ourCompanyVAT ? ourCompanyVAT.slice(0, 2) : "??"; //Country acronym
         //ins.innerHTML += `Test:<strong>${tva["0%"].country.hasOwnProperty(ourCountry)}</strong>`;
        

        // STEP 4 — Build Segment
        const manualArray = company ? getManual(company.CompanyID, supplier?.SupplierType) : null;
        const exceptionArray = company && !approver ? getException(company.CompanyID, supplier.SupplierType, supplierVAT) : null;
        // Transport_NPO: pass the clients detected in STEP 3 (names first, then
        // client numbers, de-duplicated like the STEP 3 merge) for Seg6.
        const isTransportNPO = getSupplierTypes(supplier).includes("transport_npo");
        const npoDetectedClients = isTransportNPO
            ? [...detectedClientNames, ...detectedClientNumbers]
                .map(c => c?.client)
                .filter((c, i, arr) => c && arr.findIndex(o => normalizeText(o) === normalizeText(c)) === i)
            : null;
        const seg = makeSegments(company, manualArray, exceptionArray, approver, supplierVAT, true, supplier, npoDetectedClients);
        
        // 🧩 SupplierType info MUST appear right before Posting Segment(s)
        if (supplier?.SupplierType) {
            output += `🧩 SupplierType = ${supplier.SupplierType}
        <strong><a href="manuals.html" target="_blank"><u>Check the </u>Manuals</a></strong>\n`;
        }
        
        // Identify Travel information
        if (supplierTypeRaw === "Travel_NPO") {
            const travelBlocks = extractTravelNPOData(text, supplierTypeRaw);

            if (travelBlocks && travelBlocks.length > 0) {
                output += `\n✈️ <strong>Validated Travel Information:</strong>\n`;

                travelBlocks.forEach((block, i) => {
                    const tripDateHtml = block.TripDate
                        ? ` | <strong>Trip date:</strong> ${block.TripDate}`
                        : "";

                    const tripPurposeHtml = block.TripPurpose
                        ? ` | <strong>Trip Purpose:</strong> ${block.TripPurpose}`
                        : "";

                    const projectHtml = block.Project
                        ? ` | <strong>Project:</strong> ${block.Project}`
                        : "";

                    output +=
                        `  • <strong>Traveler ${i + 1}:</strong> ` +
                        `(${block.Description}) ` +
                        `| <strong>Individual:</strong> ${block.Individual} ` +
                        `| <strong>To:</strong> ${block.Destination}` +
                        `${tripDateHtml}` +
                        `${tripPurposeHtml}` +
                        `${projectHtml}\n`;
                });
            }
        }
        // ------------------------------------------------------------
        // Travel Employees → PRES Cost Center Table
        // ------------------------------------------------------------
        
        if (supplierTypeRaw === "Travel_NPO") {
            const travelBlocks = extractTravelNPOData(text, supplierTypeRaw);

            // Remove any previous rendering (ghost data) - we build within output string
            // so we don't need to remove DOM nodes here; we ensure we rebuild fresh each run.

            if (travelBlocks && travelBlocks.length > 0) {
                let tableHtml = `
                    <div id="travelCostCenterTable" style="margin-top:12px;">
                      <h4>👤 Traveler Cost Center Mapping</h4>
                      <table class="standard-table">
                        <thead>
                          <tr>
                            <th>Werknemer Naam + Voornaam</th>
                            <th>_Kostenplaats</th>
                          </tr>
                        </thead>
                        <tbody>
                `;

                   
              

travelBlocks.forEach(block => {

    // ✅ NEW: split combined names into individual persons
    const individuals = splitIndividuals(block.Individual);

    individuals.forEach(invoiceName => {

        const matches = findPresEmployees(invoiceName, Pres);

        let presNames = "Not found";
        let kostenplaatsen = "Not found";

        if (matches.length > 0) {

            // Unique PRES names
            presNames = [
                ...new Set(
                    matches
                        .map(m => m["Werknemer Naam + Voornaam"])
                        .filter(Boolean)
                )
            ].join(" | ");

            // Unique Cost Centers
            kostenplaatsen = [
                ...new Set(
                    matches
                        .map(m => m["_Kostenplaats"])
                        .filter(Boolean)
                )
            ].join(", ");
        }

        // ✅ One row PER PERSON
        tableHtml += `
            <tr>
                <td>
                    <strong>Invoice:</strong> ${invoiceName}<br>
                    <strong>PRES:</strong> ${presNames}
                </td>
                <td>${kostenplaatsen}</td>
            </tr>
        `;
    });
});





                // Append the table right after the validated travel lines
                output += tableHtml;
            }
        }




        output += `\n📊 Posting Segment(s): See table below.\n`;

        
        // Table goes into #manualSugest
        const manualDiv = document.getElementById("manualSugest");

        // Posting recommendation (decision support only) — rendered above the Manual table.
        // Isolated in its own try/catch so it can never block the existing Manual output.
        let postingRecHtml = "";
        try {
          if (window.PostingRecommender && window.POSTING_RECOMMENDER_CONFIG?.enabled) {
            const recPoRows = (poNumbers && poNumbers.length)
              ? PoData.filter(r => poNumbers.some(po => String(r["PO Number"]) === String(po)))
              : [];
            const recResult = window.PostingRecommender.recommendPostingSegments({
                company,
                supplier,
                poRows: recPoRows,
                history: SupplierHistory,
                manualArray,
                poolEquipment: PoolEquipment,   // rental rule (PoolEquipment_qry.json)
                // NPO engines (Transport_NPO / Travel_NPO)
                invoiceText: text,
                pres: Pres,
                approvers: Approver,
                detectedClients: [
                  ...(Array.isArray(detectedClientNames) ? detectedClientNames : []),
                  ...(Array.isArray(detectedClientNumbers) ? detectedClientNumbers : [])
                ],
                presMatcher: (typeof findPresEmployees === "function") ? findPresEmployees : null
              });

            window.__lastPostingRecommendation = recResult;
            postingRecHtml = window.PostingRecommender.renderPostingRecommendation(recResult);
          }
        } catch (recErr) {
          console.error("Posting recommendation failed:", recErr);
          postingRecHtml = `<p><span class="app-warning">⚠️ Posting recommendation unavailable: ${recErr.message}</span></p>`;
        }

          try {
            manualDiv.innerHTML = postingRecHtml + (seg || `<p><span class="app-warning">⚠️ Manual table returned no content.</span></p>`);

            // Same Excel-style filter/sort and column resizing as History.
            const manualTable = document.getElementById("segmentsLabelTable");
            if (manualTable) {
              initExcelFilters(manualTable);
              initResizableColumns(manualTable);
            }
          } catch (err) {
            console.error("Manual table rendering failed:", err);
            manualDiv.innerHTML = `<p>❌ Manual table rendering failed: ${err.message}</p>`;
          }


        // STEP 5 — VAT Extraction and Classification Table
        extractTaxClassifications(text, supplier, company, approver, tva);
        // STEP 5b — Supplier Tax Rate(s) reference info at the TOP of "VAT & Diagnostic Details" (#dbg).
        // Runs after STEP 5 because extractTaxClassifications() resets #dbg. Isolated so it can never block processing.
        try {
          document.getElementById("dbg")?.insertAdjacentHTML(
            "afterbegin",
            renderSupplierTaxRates(getSupplierTaxRates(supplier, SupplierTaxRates))
          );
        } catch (taxRateErr) {
          console.error("Supplier Tax Rate lookup failed:", taxRateErr);
        }
        // STEP 6 — Load supplier-specific segment lines from JSON
        if (supplier) await loadAndDisplaySupplierSegments(supplier);
          // Add a server call that will send a compac payload for validation;
            const aiPayload = {
              mode: "validate_invoice",              // or "draft_email_supplier", etc.
              context: {
                supplier: {
                  name: supplier?.["Supplier Name"] || null,
                  vat: supplierVAT || null,
                  type: supplier?.SupplierType || null
                },
                company: {
                  id: company?.CompanyID || null,
                  name: company?.CompanyName || null,
                  vat: company?.CompanyBTW || null
                },
                approver: approver ? {
                  name: approver.Approver,
                  client: approver.Client,
                  predefinedSegments: approver.Segments || null
                } : null,
                invoice: {
                  documentType: docType,
                  invoiceNumber: invoiceNumberPeppol || invoiceNumber || null,
                  issueDate: issueDate || null,
                  dueDate: dueDate || null,
                  currency,
                  reverseChargeNote: reverseChargeMessage || null
                },
                poCandidates: (function(){
                  // Optional: pass only the matched PO rows you rendered in the table
                  // If you kept them in a temp array, include here. Otherwise, you can re-query quickly:
                  try {
                    const pos = [];
                    if (poNumbers && poNumbers.length) {
                      poNumbers.forEach(po => {
                        const rows = PoData.filter(r => String(r["PO Number"]) === String(po));
                        rows.forEach(r => pos.push({
                          poNumber: r["PO Number"],
                          status: r["PO Status"],
                          supplier: r["Supplier"],
                          total: r["PO Total Amount"],
                          buyer: r["Buyer"],
                          project: r["PROJECT"],
                          customer: r["Customer"],
                          passOnCustomer: r["Pass On Customer"],
                          headerDesc: r["PO Header Description"],
                          itemDesc: r["Item Description"],
                          shipTo: r["Ship To Location"],
                          distribution: r["DistributionDetails"],
                          costCenter: r["Cost Center"],
                          currentAccountLinkedUser: r["Current Account Linking User"]
                        }));
                      });
                    }
                    return pos;
                  } catch { return []; }
                })(),
                tax: {
                  vatRatesAfterLabel: getUniqueVatRatesAfterTaxRateLabel(text), // already defined
                  // You can add any other tax cues you collect
                },
                // Optional: add your tolerance policy if you have it on the client,
                // otherwise server can inject defaults
                policy: {
                  priceTolerancePct: null,      // set server-side if unknown
                  qtyTolerancePct: null,
                  roundingRule: "standard"      // an example
                }
              }
            };

        

        res.innerHTML = output;

        // IBAN OCR fallback — runs only when the IBAN was not found in the PDF text.
        // Updates #ibanCheckStatus in place; ignored if another invoice was processed meanwhile.
        if (ibanOcrPending && window.IbanValidation) {
          window.IbanValidation.runOcrPhase(ibanOcrPending, { file, pdfjsLib, renderPageToImage })
            .then(finalIbanResult => {
              if (window.__ibanCheckRunId !== ibanRunId) return;
              window.__lastIbanCheck = finalIbanResult;
              const ibanEl = document.getElementById("ibanCheckStatus");
              if (ibanEl) ibanEl.outerHTML = window.IbanValidation.renderIbanCheck(finalIbanResult);
            })
            .catch(ocrErr => console.warn("IBAN OCR check failed:", ocrErr?.name || "Error"));
        }
        // Example placements inside your existing processBtn success branch:
          window.__lastSupplier = supplier || null;
          window.__lastCompany  = company || null;
          window.__lastApprover = approver || null;
          window.__lastPdfText  = text || null;

          // Build a compact invoice object:
          window.__lastInvoice = {
            documentType: docType,
            invoiceNumber: invoiceNumberPeppol || invoiceNumber || null,
            issueDate: issueDate || null,
            dueDate: dueDate || null,
            currency: currency || null,
            reverseChargeNote: reverseChargeMessage || null
          };
          

          // Collect the matched PO rows you rendered (if you have them):
          const collected = [];
          if (poNumbers && poNumbers.length) {
            poNumbers.forEach(po => {
              const matches = PoData.filter(r => String(r["PO Number"]) === String(po));
              matches.forEach(r => {
                collected.push({
                  poNumber: r["PO Number"],
                  status: r["PO Status"],
                  supplier: r["Supplier"],
                  total: r["PO Total Amount"],
                  buyer: r["Buyer"],
                  project: r["PROJECT"],
                  customer: r["Customer"],
                  passOnCustomer: r["Pass On Customer"],
                  headerDesc: r["PO Header Description"],
                  itemDesc: r["Item Description"],
                  shipTo: r["Ship To Location"],
                  distribution: r["DistributionDetails"],
                  costCenter: r["Cost Center"],
                  currentAccountLinkedUser: r["Current Account Linking User"]
                });
              });
            });
          }
          window.__lastPoRows = collected;

          // Cross-reference "Item Description" words against the Label and
          // Description columns so matching keywords are highlighted for the user.
          highlightCrossDescriptionMatches();


      } catch (err) {
        res.innerHTML = "❌ Error reading PDF: " + err.message;
        console.error(err);
      }
    });

    // ---- AI Context Builder ----
    // Call this AFTER you've processed a PDF at least once.
    // It reuses variables available in your script's scope (supplier, company, approver, etc.).
    window.buildAiContext = function () {
      try {
        // These variables exist inside your processBtn scope; if you declared them with 'let' inside,
        // you can hoist them to file scope or store the latest values on window after processing.
        // If needed, store last-known objects during processing:
        //   window.__lastSupplier = supplier; window.__lastCompany = company; etc.
        const supplier = window.__lastSupplier || null;
        const company  = window.__lastCompany  || null;
        const approver = window.__lastApprover || null;
        const poRows   = window.__lastPoRows   || [];
        const invoice  = window.__lastInvoice  || null;
        const pdfText  = window.__lastPdfText  || null;
        const existingComputedSegment = window.__lastComputedSegments || null;

        if (!supplier && !company && !invoice) return null;

        return {
          supplier: supplier ? {
            name: supplier["Supplier Name"] || null,
            vat: supplier.VAT || null,
            type: supplier.SupplierType || null
          } : null,
          company: company ? {
            id: company.CompanyID || null,
            name: company.CompanyName || null,
            vat: company.CompanyBTW || null
          } : null,
          approver: approver ? {
            name: approver.Approver,
            client: approver.Client,
            predefinedSegments: approver.Segments || null
          } : null,
          invoice: invoice || null,
          poCandidates: poRows,
          pdfText: pdfText,
          existingComputedSegment: existingComputedSegment
        };
      } catch (_) {
        return null;
      }
    };

    // ------------------------------------------------------------
    // Load and Display Supplier Lines from cons_GroupSupplierSegments_qry.json
    // ------------------------------------------------------------

    async function loadAndDisplaySupplierSegments(supplier) {
      try {
        // Reuse the table loaded at startup; fetch only if it is not available yet.
        let data = SupplierHistory;
        if (!Array.isArray(data) || !data.length) {
          data = await fetchJsonAnyEncoding("json/cons_GroupSupplierSegments_qry.json");
          SupplierHistory = data;
        }

        const supplierName = supplier?.["Supplier Name"]?.trim().toLowerCase();
        const matchingLines = data.filter(
          (item) => item["Source Contact Name"]?.trim().toLowerCase() === supplierName
        );

        const container = document.getElementById("otherResult");
        if (!matchingLines.length) {
          container.innerHTML += `<p><span class="app-warning">⚠️ No lines found in cons_GroupSupplierSegments_qry.json for supplier <strong>${supplier?.["Supplier Name"] || "Unknown"}</strong>.</span></p>`;
          return;
        }

    // Build result table
      let html = `
        <h3>📦 Supplier Lines from History</h3>
        <div class="supplier-history-table-wrap" tabindex="0" aria-label="Scrollable supplier history table">
          <table id="supplierHistoryTable" border="1" cellpadding="5" cellspacing="0">
            <colgroup>${Object.keys(matchingLines[0]).map(() => `<col>`).join("")}</colgroup>
          <thead>
          <tr style="background:#eef;">
            ${Object.keys(matchingLines[0])
              .map((key) => `<th scope="col">${key}</th>`)
              .join("")}
          </tr>
          </thead>
          <tbody>`;

      for (const row of matchingLines) {
        html += `<tr>${Object.values(row)
          .map((val) => `<td>${val ?? ""}</td>`)
          .join("")}</tr>`;
      }

      html += "</tbody></table></div>";
      container.innerHTML += html;

      // Enable filtering first, then add non-destructive column resize handles.
      const historyTable = document.getElementById("supplierHistoryTable");
      initExcelFilters(historyTable);
      initResizableColumns(historyTable);
    } catch (err) {
      console.error("Error loading supplier segment data:", err);
      document.getElementById("otherResult").innerHTML += `<p>❌ Error loading supplier segment data: ${err.message}</p>`;
    }
  }
  // ------------------------------------------------------------
  // Excel-like column filter/sort for any <table> with a
  // <thead>/<tbody> structure (used by "Supplier Lines from History").
  // ------------------------------------------------------------

  function injectExcelFilterStyles() {
    if (document.getElementById("excel-filter-styles")) return;
    const style = document.createElement("style");
    style.id = "excel-filter-styles";
    style.textContent = `
      .excel-filter-btn {
        border: none;
        background: transparent;
        cursor: pointer;
        margin-left: 6px;
        font-size: 11px;
        padding: 0 3px;
        border-radius: 3px;
        vertical-align: middle;
      }
      .excel-filter-btn:hover { background: rgba(0,0,0,0.08); }
      .excel-filter-btn.active { color: #0a66ff; font-weight: bold; }
      .excel-filter-dropdown {
        position: absolute;
        z-index: 10000;
        background: #fff;
        border: 1px solid #c7d0da;
        border-radius: 6px;
        box-shadow: 0 8px 24px rgba(0,0,0,.18);
        padding: 8px;
        width: 220px;
        font-size: 13px;
        font-family: Arial, sans-serif;
        color: #111;
      }
      .excel-filter-search {
        width: 100%;
        box-sizing: border-box;
        padding: 4px 6px;
        margin-bottom: 6px;
        border: 1px solid #ccc;
        border-radius: 4px;
      }
      .excel-filter-sort {
        display: flex;
        gap: 4px;
        margin-bottom: 6px;
      }
      .excel-filter-sort button {
        flex: 1;
        font-size: 11px;
        padding: 3px 4px;
        border: 1px solid #ddd;
        background: #f7f7f7;
        border-radius: 4px;
        cursor: pointer;
      }
      .excel-filter-sort button:hover { background: #eef; }
      .excel-filter-list {
        max-height: 180px;
        overflow-y: auto;
        border-top: 1px solid #eee;
        border-bottom: 1px solid #eee;
        padding: 4px 0;
        margin-bottom: 6px;
      }
      .excel-filter-item {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 2px 2px;
        cursor: pointer;
      }
      .excel-filter-item:hover { background: #f5f8ff; }
      .excel-filter-selectall {
        font-weight: 600;
        border-bottom: 1px solid #eee;
        margin-bottom: 4px;
        padding-bottom: 4px;
      }
      .excel-filter-footer {
        display: flex;
        gap: 6px;
      }
      .excel-filter-footer button {
        flex: 1;
        padding: 4px 6px;
        border-radius: 4px;
        border: 1px solid #ccc;
        cursor: pointer;
        font-size: 12px;
      }
      .excel-filter-ok { background: #0a66ff; color: #fff; border-color: #0a66ff; }
      .excel-filter-ok:hover { filter: brightness(1.05); }
      .excel-filter-clear:hover { background: #f2f2f2; }
    `;
    document.head.appendChild(style);
  }

  function closeAllExcelFilterDropdowns() {
    document.querySelectorAll(".excel-filter-dropdown").forEach((d) => d.remove());
  }

  function initExcelFilters(table) {
    if (!table) return;
    injectExcelFilterStyles();

    const thead = table.tHead;
    const tbody = table.tBodies[0];
    if (!thead || !tbody) return;

    const headerCells = Array.from(thead.rows[0].cells);
    // null = no restriction on this column; otherwise a Set of allowed values
    const activeFilters = headerCells.map(() => null);

    function getBodyRows() {
      return Array.from(tbody.rows);
    }

    function getColumnValues(colIndex) {
      const set = new Set();
      getBodyRows().forEach((row) => {
        set.add((row.cells[colIndex]?.textContent ?? "").trim());
      });
      return Array.from(set).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
      );
    }

    function applyFilters() {
          getBodyRows().forEach((row) => {
            // Existing Excel-style column-filter result.
            const excelFilterVisible = headerCells.every((_, colIndex) => {
              const filterSet = activeFilters[colIndex];

              if (!filterSet) return true;

              const cellVal =
                (row.cells[colIndex]?.textContent ?? "").trim();

              return filterSet.has(cellVal);
            });

            // Cross-match History filter.
            //
            // When the filter is active, only History rows marked with
            // data-cross-match="true" are displayed.
            //
            // When it is inactive, all rows allowed by the normal
            // Excel-style filters are displayed.
            const crossMatchFilterVisible =
              table.dataset.crossMatchFilter !== "active" ||
              row.dataset.crossMatch === "true";

            row.style.display =
              excelFilterVisible && crossMatchFilterVisible
                ? ""
                : "none";
          });
        }

        // Allow the cross-match filter controls to reapply the existing
        // Excel-style filters without duplicating row-visibility logic.
        table.__applySupplierHistoryFilters = applyFilters;

    function updateHeaderIcon(colIndex) {
      const btn = headerCells[colIndex].querySelector(".excel-filter-btn");
      if (btn) btn.classList.toggle("active", !!activeFilters[colIndex]);
    }

    function buildDropdown(colIndex, anchorBtn) {
      closeAllExcelFilterDropdowns();

      const values = getColumnValues(colIndex);
      const currentFilter = activeFilters[colIndex];

      const dropdown = document.createElement("div");
      dropdown.className = "excel-filter-dropdown";

      const searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.placeholder = "Search…";
      searchInput.className = "excel-filter-search";
      dropdown.appendChild(searchInput);

      const sortDiv = document.createElement("div");
      sortDiv.className = "excel-filter-sort";
      sortDiv.innerHTML = `
        <button type="button" data-dir="asc">⬆ Sort A–Z</button>
        <button type="button" data-dir="desc">⬇ Sort Z–A</button>
      `;
      dropdown.appendChild(sortDiv);

      const listWrap = document.createElement("div");
      listWrap.className = "excel-filter-list";

      const selectAllLabel = document.createElement("label");
      selectAllLabel.className = "excel-filter-item excel-filter-selectall";
      const selectAllCb = document.createElement("input");
      selectAllCb.type = "checkbox";
      selectAllCb.checked = !currentFilter;
      selectAllLabel.appendChild(selectAllCb);
      selectAllLabel.appendChild(document.createTextNode(" (Select All)"));
      listWrap.appendChild(selectAllLabel);

      const checkboxes = [];
      values.forEach((val) => {
        const label = document.createElement("label");
        label.className = "excel-filter-item";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = val;
        cb.checked = currentFilter ? currentFilter.has(val) : true;
        label.appendChild(cb);
        label.appendChild(document.createTextNode(val === "" ? "(Blanks)" : val));
        listWrap.appendChild(label);
        checkboxes.push({ cb, label, val });
      });
      dropdown.appendChild(listWrap);

      const footer = document.createElement("div");
      footer.className = "excel-filter-footer";
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.textContent = "Clear";
      clearBtn.className = "excel-filter-clear";
      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.textContent = "OK";
      okBtn.className = "excel-filter-ok";
      footer.appendChild(clearBtn);
      footer.appendChild(okBtn);
      dropdown.appendChild(footer);

      searchInput.addEventListener("input", () => {
        const q = searchInput.value.toLowerCase();
        checkboxes.forEach(({ label, val }) => {
          label.style.display = val.toLowerCase().includes(q) ? "" : "none";
        });
      });

      selectAllCb.addEventListener("change", () => {
        checkboxes.forEach(({ cb, label }) => {
          if (label.style.display !== "none") cb.checked = selectAllCb.checked;
        });
      });

      sortDiv.querySelectorAll("button").forEach((btn) => {
        btn.addEventListener("click", () => {
          const dir = btn.dataset.dir;
          const rowsArr = getBodyRows();
          rowsArr.sort((a, b) => {
            const av = (a.cells[colIndex]?.textContent ?? "").trim();
            const bv = (b.cells[colIndex]?.textContent ?? "").trim();
            return dir === "asc"
              ? av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" })
              : bv.localeCompare(av, undefined, { numeric: true, sensitivity: "base" });
          });
          rowsArr.forEach((r) => tbody.appendChild(r));
          closeAllExcelFilterDropdowns();
        });
      });

      clearBtn.addEventListener("click", () => {
        activeFilters[colIndex] = null;
        updateHeaderIcon(colIndex);
        applyFilters();
        closeAllExcelFilterDropdowns();
      });

      okBtn.addEventListener("click", () => {
        const checked = checkboxes.filter((c) => c.cb.checked).map((c) => c.val);
        activeFilters[colIndex] = checked.length === values.length ? null : new Set(checked);
        updateHeaderIcon(colIndex);
        applyFilters();
        closeAllExcelFilterDropdowns();
      });

      dropdown.addEventListener("click", (e) => e.stopPropagation());
      document.body.appendChild(dropdown);

      const rect = anchorBtn.getBoundingClientRect();
      dropdown.style.top = `${window.scrollY + rect.bottom + 2}px`;
      dropdown.style.left = `${window.scrollX + rect.left}px`;
    }

    headerCells.forEach((th, colIndex) => {
      const label = th.textContent;
      th.innerHTML = "";
      th.style.whiteSpace = "nowrap";

      const headerContent = document.createElement("div");
      headerContent.className = "supplier-history-header-content";

      const span = document.createElement("span");
      span.className = "supplier-history-header-label";
      span.textContent = label;
      headerContent.appendChild(span);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "excel-filter-btn";
      btn.textContent = "▾";
      btn.title = "Filter / Sort";
      headerContent.appendChild(btn);

      const handle = document.createElement("div");
      handle.className = "resize-handle";
      handle.setAttribute("role", "separator");
      handle.setAttribute("aria-orientation", "vertical");
      handle.setAttribute("aria-label", `Resize ${label} column`);
      handle.title = "Drag to resize column";
      headerContent.appendChild(handle);
      th.appendChild(headerContent);

      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        buildDropdown(colIndex, btn);
      });
    });

    document.addEventListener("click", closeAllExcelFilterDropdowns);
  }

  // ------------------------------------------------------------
  // Pointer-based column resizing for Supplier Lines from History.
  // Widths are applied to <col> elements so dynamic rows remain untouched.
  // ------------------------------------------------------------
  function initResizableColumns(table) {
    if (!table || table.dataset.resizableInitialized === "true") return;
    const headerRow = table.tHead?.rows?.[0];
    const wrapper = table.closest(".supplier-history-table-wrap");
    if (!headerRow || !wrapper) return;
    table.dataset.resizableInitialized = "true";
    const headers = Array.from(headerRow.cells);
    const cols = Array.from(table.querySelectorAll(":scope > colgroup > col"));
    if (cols.length !== headers.length) return;
    const MIN_WIDTH = 50;
    const DEFAULT_WIDTH = 160;
    const storageKey = `supplierHistoryTable.columnWidths.v1:${headers.map((th) => th.querySelector(".supplier-history-header-label")?.textContent.trim() || "").join("|")}`;
    let savedWidths = null;
    try {
      const parsed = JSON.parse(localStorage.getItem(storageKey));
      if (Array.isArray(parsed) && parsed.length === headers.length) savedWidths = parsed;
    } catch (error) { console.warn("Could not restore supplier history column widths:", error); }
    headers.forEach((th, index) => {
      const saved = Number(savedWidths?.[index]);
      const label = th.querySelector(".supplier-history-header-label")?.textContent || "";
      const width = Number.isFinite(saved) && saved >= MIN_WIDTH ? saved : Math.max(DEFAULT_WIDTH, Math.min(320, 44 + label.length * 8));
      cols[index].style.width = `${width}px`;
    });
    const applyTableWidth = () => {
      const total = cols.reduce((sum, col) => sum + (parseFloat(col.style.width) || DEFAULT_WIDTH), 0);
      table.style.width = `${Math.max(total, wrapper.clientWidth)}px`;
    };
    const persistWidths = () => {
      try { localStorage.setItem(storageKey, JSON.stringify(cols.map((col) => Math.round(parseFloat(col.style.width) || DEFAULT_WIDTH)))); }
      catch (error) { console.warn("Could not save supplier history column widths:", error); }
    };
    applyTableWidth();
    headers.forEach((th, columnIndex) => {
      const handle = th.querySelector(".resize-handle");
      if (!handle) return;
      handle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 && event.pointerType !== "touch") return;
        event.preventDefault();
        event.stopPropagation();
        const startX = event.pageX;
        const startWidth = th.offsetWidth;
        const pointerId = event.pointerId;
        handle.classList.add("is-resizing");
        table.classList.add("is-resizing");
        document.body.classList.add("column-resize-active");
        handle.setPointerCapture?.(pointerId);
        const onPointerMove = (moveEvent) => {
          if (moveEvent.pointerId !== pointerId) return;
          moveEvent.preventDefault();
          const deltaX = moveEvent.pageX - startX;
          cols[columnIndex].style.width = `${Math.max(MIN_WIDTH, Math.round(startWidth + deltaX))}px`;
          applyTableWidth();
        };
        const stopResize = (endEvent) => {
          if (endEvent.pointerId !== pointerId) return;
          window.removeEventListener("pointermove", onPointerMove);
          window.removeEventListener("pointerup", stopResize);
          window.removeEventListener("pointercancel", stopResize);
          handle.classList.remove("is-resizing");
          table.classList.remove("is-resizing");
          document.body.classList.remove("column-resize-active");
          if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
          persistWidths();
        };
        window.addEventListener("pointermove", onPointerMove, { passive: false });
        window.addEventListener("pointerup", stopResize);
        window.addEventListener("pointercancel", stopResize);
      });
    });
    if (typeof ResizeObserver === "function") new ResizeObserver(applyTableWidth).observe(wrapper);
    else window.addEventListener("resize", applyTableWidth);
  }

  // ------------------------------------------------------------
  // Cross-reference "Item Description" (PO table) words against the
  // "Label" column (Posting Segments table) and the "Description"
  // column (Supplier Lines from History table). Any word appearing
  // in all three gets highlighted everywhere it shows up, so users
  // can spot the right line/segment/history entry at a glance.
  // ------------------------------------------------------------

  // Tune these as needed: words shorter than MIN_WORD_LEN, or in the
  // stoplist, are ignored so common filler words don't create noise.
  const CROSS_MATCH_MIN_WORD_LEN = 3;
  const CROSS_MATCH_STOPWORDS = new Set([
    "the", "and", "for", "of", "to", "on", "at", "with", "per", "een", "het",
    "van", "voor", "met", "aan", "op", "in", "of", "is", "en", "de", "des",
    "la", "le", "du", "un", "une", "et", "pour", "avec"
  ]);

  function setupManualCrossMatchFilter(manualTable, labelCells, matchedWords) {
    if (!manualTable || !manualTable.tBodies[0]) return;

    const manualRows = Array.from(manualTable.tBodies[0].rows);
    document.getElementById("crossMatchManualFilter")?.remove();

    manualRows.forEach((row) => {
      delete row.dataset.crossMatch;
      row.classList.remove("cross-match-row");
    });

    if (!matchedWords || matchedWords.size === 0) {
      manualTable.dataset.crossMatchFilter = "inactive";
      if (typeof manualTable.__applySupplierHistoryFilters === "function") {
        manualTable.__applySupplierHistoryFilters();
      } else {
        manualRows.forEach((row) => { row.style.display = ""; });
      }
      return;
    }

    let matchingRowCount = 0;
    labelCells.forEach((cell) => {
      const row = cell?.closest("tr");
      if (!row) return;
      const labelText = (cell.textContent ?? "").toLowerCase();
      const rowMatches = Array.from(matchedWords).some((word) =>
        labelText.includes(word.toLowerCase())
      );
      row.dataset.crossMatch = rowMatches ? "true" : "false";
      row.classList.toggle("cross-match-row", rowMatches);
      if (rowMatches) matchingRowCount += 1;
    });

    manualRows.forEach((row) => {
      if (!row.dataset.crossMatch) row.dataset.crossMatch = "false";
    });
    manualTable.dataset.crossMatchFilter = "active";

    const filterBar = document.createElement("div");
    filterBar.id = "crossMatchManualFilter";
    filterBar.className = "cross-match-filter-bar";
    filterBar.setAttribute("role", "region");
    filterBar.setAttribute("aria-label", "Manual table cross-match filter");

    const statusText = document.createElement("span");
    statusText.className = "cross-match-filter-status";
    const countText = document.createElement("span");
    countText.className = "cross-match-filter-count";
    countText.textContent = `${matchingRowCount} matching line(s) of ${manualRows.length} Manual line(s)`;
    const toggleButton = document.createElement("button");
    toggleButton.type = "button";
    toggleButton.className = "cross-match-filter-toggle active";

    function updateControl() {
      const active = manualTable.dataset.crossMatchFilter === "active";
      toggleButton.classList.toggle("active", active);
      toggleButton.setAttribute("aria-pressed", String(active));
      statusText.textContent = active ? "✓ Matching lines only" : "Showing all Manual lines";
      toggleButton.textContent = active ? "Show all Manual lines" : "Matching lines only";
    }

    function applyFilters() {
      if (typeof manualTable.__applySupplierHistoryFilters === "function") {
        manualTable.__applySupplierHistoryFilters();
      } else {
        manualRows.forEach((row) => {
          const visible = manualTable.dataset.crossMatchFilter !== "active" || row.dataset.crossMatch === "true";
          row.style.display = visible ? "" : "none";
        });
      }
    }

    toggleButton.addEventListener("click", () => {
      manualTable.dataset.crossMatchFilter =
        manualTable.dataset.crossMatchFilter === "active" ? "inactive" : "active";
      updateControl();
      applyFilters();
    });

    filterBar.append(statusText, countText, toggleButton);
    const wrapper = manualTable.closest(".manual-segments-table-wrap") || manualTable.closest(".supplier-history-table-wrap");
    if (wrapper) wrapper.parentNode.insertBefore(filterBar, wrapper);
    else manualTable.parentNode.insertBefore(filterBar, manualTable);

    updateControl();
    applyFilters();
  }

  function setupHistoryCrossMatchFilter(
        historyTable,
        descriptionCells,
        matchedWords
      ) {
        if (!historyTable || !historyTable.tBodies[0]) return;

        const tbody = historyTable.tBodies[0];
        const historyRows = Array.from(tbody.rows);

        // Remove a previously rendered filter bar, if present.
        const oldFilterBar =
          document.getElementById("crossMatchHistoryFilter");

        if (oldFilterBar) {
          oldFilterBar.remove();
        }

        // Reset row state before recalculating the matches.
        historyRows.forEach((row) => {
          delete row.dataset.crossMatch;
          row.classList.remove("cross-match-row");
        });

        // If no common keywords were found, keep all History rows visible.
        // The user should still be able to inspect the complete History table.
        if (!matchedWords || matchedWords.size === 0) {
          historyTable.dataset.crossMatchFilter = "inactive";

          if (
            typeof historyTable.__applySupplierHistoryFilters === "function"
          ) {
            historyTable.__applySupplierHistoryFilters();
          } else {
            historyRows.forEach((row) => {
              row.style.display = "";
            });
          }

          return;
        }

        let matchingRowCount = 0;

        // Mark each History row according to whether its Description cell
        // contains at least one of the matched PO Item Description keywords.
        descriptionCells.forEach((cell) => {
          if (!cell) return;

          const row = cell.closest("tr");

          if (!row) return;

          const descriptionText =
            (cell.textContent ?? "").toLowerCase();

          const rowMatches = Array.from(matchedWords).some((word) =>
            descriptionText.includes(word.toLowerCase())
          );

          row.dataset.crossMatch = rowMatches ? "true" : "false";
          row.classList.toggle("cross-match-row", rowMatches);

          if (rowMatches) {
            matchingRowCount += 1;
          }
        });

        // Rows that were not represented in descriptionCells are treated as
        // non-matching so they are hidden when the filter is active.
        historyRows.forEach((row) => {
          if (!row.dataset.crossMatch) {
            row.dataset.crossMatch = "false";
            row.classList.remove("cross-match-row");
          }
        });

        // Activate matching rows only by default.
        historyTable.dataset.crossMatchFilter = "active";

        const filterBar = document.createElement("div");
        filterBar.id = "crossMatchHistoryFilter";
        filterBar.className = "cross-match-filter-bar";
        filterBar.setAttribute(
          "role",
          "region"
        );
        filterBar.setAttribute(
          "aria-label",
          "Supplier History cross-match filter"
        );

        const toggleButton = document.createElement("button");
        toggleButton.type = "button";
        toggleButton.className =
          "cross-match-filter-toggle active";
        toggleButton.setAttribute("aria-pressed", "true");

        const statusText = document.createElement("span");
        statusText.className = "cross-match-filter-status";

        const countText = document.createElement("span");
        countText.className = "cross-match-filter-count";
        countText.textContent =
          `${matchingRowCount} matching line(s) of ` +
          `${historyRows.length} History line(s)`;

        function updateFilterControl() {
          const isActive =
            historyTable.dataset.crossMatchFilter === "active";

          toggleButton.classList.toggle("active", isActive);
          toggleButton.setAttribute(
            "aria-pressed",
            String(isActive)
          );

          if (isActive) {
            toggleButton.textContent = "Show all History lines";
            statusText.textContent = "✓ Matching lines only";
          } else {
            toggleButton.textContent = "Matching lines only";
            statusText.textContent = "Showing all History lines";
          }
        }

        function applyCombinedHistoryFilters() {
          if (
            typeof historyTable.__applySupplierHistoryFilters === "function"
          ) {
            historyTable.__applySupplierHistoryFilters();
            return;
          }

          // Defensive fallback if the Excel filter was not initialized.
          historyRows.forEach((row) => {
            const crossMatchVisible =
              historyTable.dataset.crossMatchFilter !== "active" ||
              row.dataset.crossMatch === "true";

            row.style.display =
              crossMatchVisible ? "" : "none";
          });
        }

        toggleButton.addEventListener("click", () => {
          const currentlyActive =
            historyTable.dataset.crossMatchFilter === "active";

          historyTable.dataset.crossMatchFilter =
            currentlyActive ? "inactive" : "active";

          updateFilterControl();
          applyCombinedHistoryFilters();
        });

        filterBar.appendChild(statusText);
        filterBar.appendChild(countText);
        filterBar.appendChild(toggleButton);

        const historyWrapper =
          historyTable.closest(".supplier-history-table-wrap");

        if (historyWrapper) {
          historyWrapper.parentNode.insertBefore(
            filterBar,
            historyWrapper
          );
        } else {
          historyTable.parentNode.insertBefore(
            filterBar,
            historyTable
          );
        }

        updateFilterControl();
        applyCombinedHistoryFilters();
      }  

  function injectCrossMatchStyles() {
        if (document.getElementById("cross-match-styles")) return;

        const style = document.createElement("style");
        style.id = "cross-match-styles";

        style.textContent = `
          .cross-match-highlight {
            background: #90caf9;
            font-weight: 700;
            padding: 0 2px;
            border-radius: 2px;
          }

          #crossMatchSummary {
            margin-top: 10px;
            padding: 8px 10px;
            border: 1px solid #ffe082;
            background: #fffbe6;
            border-radius: 6px;
            font-size: 13px;
          }

          #crossMatchSummary strong {
            color: #7a5c00;
          }

          .cross-match-filter-bar {
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 8px;
            margin: 8px 0 4px;
            padding: 7px 9px;
            border: 1px solid #8cb3ff;
            border-radius: 5px;
            background: var(--surface-blue-light, #f0f6ff);
            font-size: 12px;
            white-space: normal;
          }

          .cross-match-filter-toggle {
            min-height: 30px;
            padding: 5px 10px;
            border: 1px solid var(--brand-blue, #0a66ff);
            border-radius: 4px;
            background: var(--surface, #ffffff);
            color: var(--brand-blue, #0a66ff);
            font-weight: 700;
            cursor: pointer;
          }

          .cross-match-filter-toggle:hover {
            background: var(--brand-blue-soft, #e0ecff);
          }

          .cross-match-filter-toggle.active {
            background: var(--brand-blue, #0a66ff);
            color: var(--surface, #ffffff);
          }

          .cross-match-filter-count {
            color: var(--text-muted, #6b7280);
          }

          .cross-match-filter-status {
            font-weight: 700;
            color: var(--brand-navy, #003366);
          }

          #supplierHistoryTable tr.cross-match-row td {
            background-color: #f4f9ff;
          }

          #supplierHistoryTable tr.cross-match-row:hover td {
            background-color: var(--surface-blue-light, #f0f6ff);
          }
        `;

        document.head.appendChild(style);
      }

  function tokenizeToWordSet(text) {
    const matches = (text || "").toString().toLowerCase().match(/[a-z0-9]+/gi) || [];
    return new Set(
      matches.filter((w) => w.length >= CROSS_MATCH_MIN_WORD_LEN && !CROSS_MATCH_STOPWORDS.has(w))
    );
  }

  function getColumnTextByHeader(table, headerText) {
    if (!table || !table.tHead || !table.tBodies[0]) return { cells: [], headerFound: null, availableHeaders: [] };
    const headerCells = Array.from(table.tHead.rows[0].cells);
    const headers = headerCells.map((th) => th.textContent.trim());
    const target = headerText.trim().toLowerCase();

    // 1) exact match (case-insensitive)
    let colIndex = headers.findIndex((h) => h.toLowerCase() === target);
    // 2) fallback: fuzzy/partial match, in case the real column is named slightly differently
    if (colIndex === -1) {
      colIndex = headers.findIndex(
        (h) => h.toLowerCase().includes(target) || target.includes(h.toLowerCase())
      );
    }
    if (colIndex === -1) return { cells: [], headerFound: null, availableHeaders: headers };

    const cells = Array.from(table.tBodies[0].rows).map((row) => row.cells[colIndex]);
    return { cells, headerFound: headers[colIndex], availableHeaders: headers };
  }

  function highlightWordsInCell(cell, wordsToHighlight) {
    if (!cell || !wordsToHighlight.size) return;
    const original = cell.textContent;
    if (!original) return;
    // Substring match (no \b boundaries) so e.g. "pallet" highlights inside "palletten" too.
    const pattern = new RegExp(
      `(${Array.from(wordsToHighlight).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
      "gi"
    );
    cell.innerHTML = original.replace(pattern, '<span class="cross-match-highlight">$1</span>');
  }

  function renderCrossMatchSummary(html) {
    const container = document.getElementById("otherResult");
    if (!container) return;
    const summary = document.createElement("div");
    summary.id = "crossMatchSummary";
    summary.innerHTML = html;
    container.appendChild(summary);
  }

  function highlightCrossDescriptionMatches() {
    injectCrossMatchStyles();

    // Remove any previous summary before recomputing
    const oldSummary = document.getElementById("crossMatchSummary");
    if (oldSummary) oldSummary.remove();

    const poTable = document.getElementById("poItemsTable");
    const labelTable = document.getElementById("segmentsLabelTable");
    const historyTable = document.getElementById("supplierHistoryTable");

    const missingTables = [];
    if (!poTable) missingTables.push("PO Item Details table");
    if (!labelTable) missingTables.push("Posting Segments (Label) table");
    if (!historyTable) missingTables.push("Supplier Lines from History table");

    if (missingTables.length) {
      // Give visible feedback instead of silently doing nothing — this usually
      // means this invoice type has no PO table, no matched manual segments,
      // or no supplier history lines, so there's nothing to cross-reference yet.
      renderCrossMatchSummary(
        `ℹ️ Keyword cross-check skipped — missing: <strong>${missingTables.join(", ")}</strong>.`
      );
      return;
    }

    const itemDesc = getColumnTextByHeader(poTable, "Item Description");
    const label = getColumnTextByHeader(labelTable, "Label");
    const description = getColumnTextByHeader(historyTable, "Description");

    console.log("🔗 Cross-match columns:", {
      itemDescription: itemDesc.headerFound,
      label: label.headerFound,
      description: description.headerFound,
      historyTableHeaders: description.availableHeaders
    });

    const missingColumns = [];
    if (!itemDesc.cells.length) missingColumns.push(`"Item Description" (PO table headers: ${itemDesc.availableHeaders.join(", ")})`);
    if (!label.cells.length) missingColumns.push(`"Label" (Segments table headers: ${label.availableHeaders.join(", ")})`);
    if (!description.cells.length) missingColumns.push(`"Description" (History table headers: ${description.availableHeaders.join(", ")})`);

    if (missingColumns.length) {
      renderCrossMatchSummary(
        `ℹ️ Keyword cross-check skipped — couldn't find column: ${missingColumns.join(" | ")}.`
      );
      return;
    }

    const itemDescWords = new Set();
    itemDesc.cells.forEach((cell) => tokenizeToWordSet(cell.textContent).forEach((w) => itemDescWords.add(w)));

    // Substring matching: a word from Item Description counts as a match if it
    // appears ANYWHERE inside the Label / Description text — not just as a whole word.
    const labelFullText = label.cells.map((cell) => cell.textContent.toLowerCase()).join(" \u241f ");
    const descriptionFullText = description.cells.map((cell) => cell.textContent.toLowerCase()).join(" \u241f ");

    // Manual rows match PO Item Description words directly.
    const manualMatchedWords = new Set(
      [...itemDescWords].filter((word) => labelFullText.includes(word))
    );

    // History keeps the existing three-table relationship.
    const historyMatchedWords = new Set(
      [...manualMatchedWords].filter((word) => descriptionFullText.includes(word))
    );

    setupManualCrossMatchFilter(labelTable, label.cells, manualMatchedWords);
    setupHistoryCrossMatchFilter(historyTable, description.cells, historyMatchedWords);

    itemDesc.cells.forEach((cell) => highlightWordsInCell(cell, manualMatchedWords));
    label.cells.forEach((cell) => highlightWordsInCell(cell, manualMatchedWords));
    description.cells.forEach((cell) => highlightWordsInCell(cell, historyMatchedWords));

    renderCrossMatchSummary(
      manualMatchedWords.size
        ? `🔗 <strong>Manual keyword(s) from PO Item Description:</strong> ${Array.from(manualMatchedWords)
            .map((w) => `<span class="cross-match-highlight">${w}</span>`)
            .join(", ")}` +
          (historyMatchedWords.size
            ? `<br>🔗 <strong>History keyword(s):</strong> ${Array.from(historyMatchedWords)
                .map((w) => `<span class="cross-match-highlight">${w}</span>`)
                .join(", ")}`
            : `<br>ℹ️ No Manual-matched keyword was found in the History Description column.`)
        : `ℹ️ No keyword from PO Item Description was found in the Manual Label column.`
    );
  }

  // Reads a JSON file saved either as UTF-8 or as Windows-1252 (Access export).
  async function fetchJsonAnyEncoding(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Failed to load ${url}: ${response.status}`);
    const buffer = await response.arrayBuffer();
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch (_) {
      text = new TextDecoder("windows-1252").decode(buffer);
    }
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  }

  // Load and Display Approver, Company, Manual, Supplier and Exception Lines from json tables
  async function loadJSONData() {
  try {
    const [
      approverRes,
      companyRes,
      manualRes,
      supplierRes,
      exception,
      poData,
      pres,
      apAnalysis
    ] = await Promise.all([
      fetch("json/Approver.json"),
      fetch("json/Company.json"),
      fetch("json/Manual.json"),
      fetch("json/Supplier.json"),
      fetch("json/Exception.json"),
      fetch("json/PO_group_qry.json"),
      fetch("json/PRESfile.json"),
      fetch("json/APanalysis_EarlyInitiatedStatusGrouped_qry.json")
    ]);

    const [
      Approver,
      Company,
      Manual,
      Supplier,
      Exception,
      PoData,
      Pres,
      APAnalysis
    ] = await Promise.all([
      approverRes.json(),
      companyRes.json(),
      manualRes.json(),
      supplierRes.json(),
      exception.json(),
      poData.json(),
      pres.json(),
      apAnalysis.json()
    ]);

    // Supplier History is loaded separately so a problem with it never blocks the other tables.
    let SupplierHistory = [];
    try {
      SupplierHistory = await fetchJsonAnyEncoding("json/cons_GroupSupplierSegments_qry.json");
    } catch (histErr) {
      console.error("❌ Error loading cons_GroupSupplierSegments_qry.json:", histErr);
    }

    // Supplier Tax Rates table is loaded separately (same pattern as Supplier History).
    // The file is Windows-1252 encoded, so fetchJsonAnyEncoding() is reused.
    let SupplierTaxRates = null;
    try {
      SupplierTaxRates = await fetchJsonAnyEncoding("json/VATSupplierTaxRates_tb.json");
    } catch (taxErr) {
      console.error("❌ Error loading VATSupplierTaxRates_tb.json:", taxErr);
    }

    // Supplier IBAN table (rep18SuppIBANGroup_qry) is loaded separately so a problem
    // with it never blocks the other tables. Only the error name is logged (no data).
    let SupplierIBANGroup = null;
    try {
      SupplierIBANGroup = window.IbanValidation?.loadIbanTable
        ? await window.IbanValidation.loadIbanTable("json/rep18SuppIBANGroup_qry.json")
        : await fetchJsonAnyEncoding("json/rep18SuppIBANGroup_qry.json");
    } catch (ibanErr) {
      console.error("❌ Error loading rep18SuppIBANGroup_qry.json:", ibanErr?.name || "Error");
    }

    // PoolEquipment table (rental rule of the posting recommendation) — loaded separately,
    // a problem with it never blocks the other tables.
    let PoolEquipment = [];
    try {
      PoolEquipment = await fetchJsonAnyEncoding("json/PoolEquipment_qry.json");
    } catch (poolErr) {
      console.error("❌ Error loading PoolEquipment_qry.json:", poolErr);
    }

    console.log("✅ All JSON tables loaded successfully");
    return { Approver, Company, Manual, Supplier, Exception, PoData, Pres, APAnalysis, SupplierHistory, SupplierTaxRates, SupplierIBANGroup, PoolEquipment };

  } catch (err) {
    console.error("❌ Error loading JSON data:", err);
    return { Approver: [], Company: [], Manual: [], Supplier: [], Exception: [], PoData: [], Pres:[], APAnalysis: [], SupplierHistory: [], SupplierTaxRates: null, SupplierIBANGroup: null, PoolEquipment: [] };
  }
}
  
// ------------------------------------------------------------
// Desktop application shell interactions
// UI-only enhancement: existing invoice logic and DOM hooks remain unchanged.
// ------------------------------------------------------------
(function initDesktopShell() {
  function ready(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
    else fn();
  }

  ready(() => {
    const shell = document.querySelector(".desktop-shell");
    const status = document.getElementById("appStatus");
    const workspaceState = document.getElementById("workspaceState");
    const clock = document.getElementById("appClock");
    const fileInput = document.getElementById("pdfFile");
    const fileName = document.getElementById("selectedFileName");
    const sidebarFileState = document.getElementById("sidebarFileState");

    const setDesktopStatus = (message) => {
      if (status) status.textContent = message;
      if (workspaceState) workspaceState.textContent = message;
    };

    // Reflects the Posting recommendation on/off state in the Tools menu.
    const updatePostingRecommenderMenu = () => {
      const item = document.getElementById("menuPostingRecommender");
      if (!item) return;
      if (!window.PostingRecommender) {
        item.disabled = true;
        item.textContent = "Posting recommendation (not loaded)";
        return;
      }
      const on = !!window.POSTING_RECOMMENDER_CONFIG.enabled;
      item.setAttribute("aria-checked", String(on));
      item.textContent = (on ? "✔ " : "✖ ") + "Posting recommendation";
    };
    updatePostingRecommenderMenu();

    // Month-end closing locks: ☑ active in this browser, 🔒 active centrally (json/ClosingLocks.json).
    const updateClosingLockMenu = () => {
      const locks = window.PostingRecommender?.getClosingLocks ? window.PostingRecommender.getClosingLocks() : [];
      document.querySelectorAll('[data-command="toggle-closing-lock"]').forEach((item) => {
        const lock = locks.find((l) => l.id === item.dataset.lock);
        if (!lock) { item.disabled = true; return; }
        item.disabled = lock.central;   // a central lock cannot be switched off locally
        item.setAttribute("aria-checked", String(lock.active));
        item.textContent = (lock.central ? "🔒 " : lock.local ? "☑ " : "☐ ") + lock.label + (lock.central ? " (central)" : "");
      });
    };
    // Re-renders the current recommendation card so the closing banner appears/disappears at once.
    const refreshPostingCard = () => {
      const card = document.querySelector("#manualSugest .posting-rec-card");
      if (card && window.__lastPostingRecommendation && window.PostingRecommender) {
        card.outerHTML = window.PostingRecommender.renderPostingRecommendation(window.__lastPostingRecommendation);
      }
    };
    updateClosingLockMenu();
    window.addEventListener("closing-locks-changed", () => { updateClosingLockMenu(); refreshPostingCard(); });

    const closeMenus = () => {
      document.querySelectorAll(".menu-item.open").forEach((item) => {
        item.classList.remove("open");
        item.querySelector(".menu-trigger")?.setAttribute("aria-expanded", "false");
      });
    };

    document.querySelectorAll(".menu-trigger").forEach((trigger) => {
      trigger.addEventListener("click", (event) => {
        event.stopPropagation();
        const item = trigger.closest(".menu-item");
        const opening = !item.classList.contains("open");
        closeMenus();
        item.classList.toggle("open", opening);
        trigger.setAttribute("aria-expanded", String(opening));
      });
    });

    document.addEventListener("click", closeMenus);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeMenus();
    });

    document.querySelectorAll("[data-command]").forEach((control) => {
      control.addEventListener("click", () => {
        const command = control.dataset.command;
        closeMenus();

        if (command === "choose-file") fileInput?.click();
        if (command === "process-invoice") document.getElementById("processBtn")?.click();
        if (command === "clear-base64") {
          const input = document.getElementById("base64Input");
          if (input) input.value = "";
          setDesktopStatus("Base64 input cleared");
        }
        if (command === "convert-pdf") document.getElementById("convertBtn")?.click();
        if (command === "run-ocr") document.getElementById("btnOcr")?.click();
        if (command === "open-ai") {
          const chat = document.getElementById("ap-ai-chat");
          if (chat) chat.hidden = false;
        }
        if (command === "toggle-sidebar") shell?.classList.toggle("sidebar-collapsed");
        if (command === "toggle-compact") document.body.classList.toggle("compact-mode");
        if (command === "toggle-posting-recommender" && window.PostingRecommender) {
          const nowEnabled = window.PostingRecommender.setEnabled(!window.POSTING_RECOMMENDER_CONFIG.enabled);
          updatePostingRecommenderMenu();
          if (!nowEnabled) document.querySelectorAll("#manualSugest .posting-rec-card").forEach(el => el.remove());
          setDesktopStatus(nowEnabled
            ? "Posting recommendation enabled (applies from the next processed invoice)"
            : "Posting recommendation disabled");
        }
        if (command === "toggle-closing-lock" && window.PostingRecommender?.setClosingLock) {
          const lock = window.PostingRecommender.getClosingLocks().find((l) => l.id === control.dataset.lock);
          if (lock && !lock.central) {
            const on = window.PostingRecommender.setClosingLock(lock.id, !lock.local);
            setDesktopStatus(`${lock.label}: ${on ? "closed — posting warnings ON" : "open — posting warnings OFF"}`);
          }
        }
        if (command === "show-help") {
          alert("Select a PDF, choose Process Invoice, and review the validation panels. Tools contains Base64, OCR, and AI actions.");
        }
        if (command === "clear-workspace") {
          ["dbg", "manualSugest", "otherResult"].forEach((id) => {
            const element = document.getElementById(id);
            if (element) element.innerHTML = "";
          });
          const result = document.getElementById("result");
          const lines = document.getElementById("lines");
          if (result) result.textContent = 'Please upload a PDF and click "Process Invoice".';
          if (lines) lines.textContent = "Lines:";
          setDesktopStatus("Workspace cleared");
        }
      });
    });

    fileInput?.addEventListener("change", () => {
      const selected = fileInput.files?.[0];
      const message = selected ? selected.name : "No invoice selected";
      if (fileName) fileName.textContent = message;
      if (sidebarFileState) sidebarFileState.textContent = selected ? `Selected: ${selected.name}` : "Waiting for a PDF file";
      setDesktopStatus(selected ? "Invoice selected" : "Ready");
    });

    document.getElementById("processBtn")?.addEventListener("click", () => setDesktopStatus("Processing invoice"));

    document.querySelectorAll("[data-window-action]").forEach((button) => {
      button.addEventListener("click", () => {
        const action = button.dataset.windowAction;
        if (action === "minimize") shell?.classList.toggle("sidebar-collapsed");
        if (action === "maximize") document.documentElement.requestFullscreen?.().catch(() => {});
        if (action === "close") setDesktopStatus("Browser tabs cannot be closed by the app");
      });
    });

    if (clock) {
      const updateClock = () => {
        clock.textContent = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date());
      };
      updateClock();
      setInterval(updateClock, 30000);
    }
  });
})();

// ------------------------------------------------------------
// LABEL TESTER (optional UI in index.html: #testLabel, #testLabelBtn, #testLabelOut)
// Try a label such as "[Page]" or "[Page] | Invoice No" on the last processed PDF.
// ------------------------------------------------------------
document.getElementById("testLabelBtn")?.addEventListener("click", () => {
  const out = document.getElementById("testLabelOut");
  const t = window.__lastPdfText;
  if (!t) { out.textContent = " ⚠️ Process a PDF first."; return; }
  const lbl = document.getElementById("testLabel").value;
  const r = extractValueByLabelDetailed(normalizeSpaces(t), lbl);
  out.innerHTML = r
    ? ` ✅ <strong>${r.value}</strong> <span style="color:#666;">(via ${r.label})</span>`
    : " ❌ not found";
});

// Merging PDF workflow: report first, then strict PDF validation and merge.
(function initPdfMergeWorkspace() {

  const ready = (fn) => document.readyState === "loading"
    ? document.addEventListener("DOMContentLoaded", fn)
    : fn();

  ready(() => {
    const $ = (id) => document.getElementById(id);
    const shell = document.querySelector(".desktop-shell");
    const view = $("mergingPdfView");
    const report = $("mergeReportInput");
    const pdfs = $("mergePdfsInput");
    const continuation = $("mergeContinuationInput");
    const inspect = $("inspectMergeReportBtn");
    const process = $("processMergeBtn");
    const card = $("mergePdfUploadCard");
    const messages = $("mergeMessages");
    const bar = $("mergeProgressBar");
    const progress = $("mergeProgressText");
    const download = $("mergeDownloadLink");

    let inspection = null;
    let currentDownloadUrl = null;
    let selected = [];

    const esc = (value) => String(value ?? "").replace(/[&<>'"]/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "'": "&#39;",
      '"': "&quot;"
    })[character]);

    const setProgress = (number, text) => {
      if (bar) bar.style.width = `${Math.max(0, Math.min(100, number))}%`;
      if (progress) progress.textContent = text;
    };

    const setMessage = (html, type = "") => {
      if (messages) messages.innerHTML = `<div class="merge-alert ${type}">${html}</div>`;
    };

    const resetDownload = () => {
      if (!download) return;
      if (currentDownloadUrl) {
        URL.revokeObjectURL(currentDownloadUrl);
        currentDownloadUrl = null;
      }
      download.hidden = true;
      download.removeAttribute("href");
      download.removeAttribute("download");
    };

    const enable = (on) => {
      card?.classList.toggle("is-disabled", !on);
      card?.setAttribute("aria-disabled", String(!on));
      if (pdfs) pdfs.disabled = !on;
      if (continuation) continuation.disabled = !on;
      if (process) {
        process.disabled = !on || !selected.length;
      }
    };

    function mode(on) {
      shell?.classList.toggle("merge-mode", on);
      if (view) view.hidden = !on;
      const appStatus = $("appStatus");
      if (appStatus) appStatus.textContent = on ? "PDF merging workspace" : "Ready";
    }

    function drop(id, input, multiple, handler) {
      const zone = $(id);
      if (!zone || !input) return;

      ["dragenter", "dragover"].forEach((name) => zone.addEventListener(name, (event) => {
        event.preventDefault();
        if (!input.disabled) zone.classList.add("is-dragover");
      }));

      ["dragleave", "drop"].forEach((name) => zone.addEventListener(name, (event) => {
        event.preventDefault();
        zone.classList.remove("is-dragover");
      }));

      zone.addEventListener("drop", (event) => {
        if (!input.disabled) {
          handler(Array.from(event.dataTransfer.files || []).slice(0, multiple ? undefined : 1));
        }
      });

      input.addEventListener("change", () => handler(Array.from(input.files || [])));
    }

    function render(data) {
      const rows = (data.entries || []).map((item) => `
        <tr${item.isWasteDocument ? ' class="merge-waste-row"' : ""}>
          <td>${item.sequence}</td>
          <td>${esc(item.account)}</td>
          <td>${esc(item.documentNumber)}</td>
          <td>${esc(item.remarks)}</td>
          <td>${item.isWasteDocument ? "Waste-related document required" : ""}</td>
        </tr>
      `).join("");

      const orderedList = $("mergeOrderedList");
      if (orderedList) {
        orderedList.innerHTML = `
          <p><strong>${data.count}</strong> required document(s), ${data.batchCount} batch(es) of up to ${data.batchSize}. Output: <strong>${esc(data.outputName)}</strong></p>
          <table>
            <thead><tr><th>#</th><th>Segment4</th><th>External Document Nr.</th><th>Remarks</th><th>Requirement</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        `;
      }

      const wasteDocuments = Array.isArray(data.wasteDocuments) ? data.wasteDocuments : [];
      const wasteHints = Array.isArray(data.wasteDescriptions) ? data.wasteDescriptions : [];
      const wasteItems = [
        ...wasteDocuments.map((item) => `<li><strong>${esc(item.documentNumber)}</strong>${item.remarks ? ` - ${esc(item.remarks)}` : ""}</li>`),
        ...wasteHints.map((item) => `<li>${esc(item.description)}</li>`)
      ].join("");
      const waste = data.wasteDocumentsRequired ? `
        <div class="merge-alert waste-required">
          <strong>Waste-related documents required</strong>
          <p>Segment4 account 607599 was detected. Upload <strong>ALL</strong> waste-related PDFs together with the invoice PDFs in the main <strong>Upload required PDFs</strong> section. The number of documents cannot be determined from the report.</p>
          ${wasteItems ? `<p>Waste lines found in the report:</p><ul>${wasteItems}</ul>` : ""}
        </div>
      ` : "";

      const warnings = (data.warnings || [])
        .map((warning) => `<div class="merge-alert">${esc(warning)}</div>`)
        .join("");

      if (messages) {
        messages.innerHTML = waste + warnings ||
          '<div class="merge-alert success">Report inspected successfully. Upload the listed PDFs.</div>';
      }
    }

    function validation(data) {
      const details = [];
      if (data.missing?.length) details.push(`<strong>Missing:</strong> ${data.missing.map((item) => esc(item.documentNumber)).join(", ")}`);
      if (data.ambiguous?.length) details.push(`<strong>Ambiguous:</strong> ${data.ambiguous.map((item) => `${esc(item.documentNumber)} (${item.candidates.map(esc).join(", ")})`).join("; ")}`);
      if (data.unreadable?.length) details.push(`<strong>Unreadable:</strong> ${data.unreadable.map((item) => `${esc(item.fileName)}: ${esc(item.error)}`).join("; ")}`);
      if (data.duplicateUploads?.length) details.push(`<strong>Duplicate upload names:</strong> ${data.duplicateUploads.map(esc).join(", ")}`);
      if (data.missingWasteDocuments?.length) details.push(`<strong>Missing waste documents (607599):</strong> ${data.missingWasteDocuments.map((item) => esc(item.documentNumber)).join(", ")}`);
      if (data.ambiguousWasteDocuments?.length) details.push(`<strong>Ambiguous waste documents (607599):</strong> ${data.ambiguousWasteDocuments.map((item) => esc(item.documentNumber)).join(", ")}`);
      if (data.unexpected?.length) details.push(`<strong>Unexpected:</strong> ${data.unexpected.map(esc).join(", ")}`);
      setMessage(
        `${esc(data.message)}<br>Merged source PDFs: <strong>${data.mergedSourceCount}</strong>` +
        `${data.unexpectedMerged?.length
          ? `<br><strong>Unexpected PDFs that were merged:</strong> ${data.unexpectedMerged.map(esc).join(", ")}`
          : ""}` +
        `${data.unexpected?.length
          ? `<br>Unexpected files ignored: ${data.unexpected.map(esc).join(", ")}`
          : ""}`,
        "success"
      );
    }

    $("mergingPdfBtn")?.addEventListener("click", () => mode(true));
    $("closeMergingPdfBtn")?.addEventListener("click", () => mode(false));

    drop("mergeReportDrop", report, false, (files) => {
      const file = files[0];
      if (!file) return;
      if (!/\.(xlsx|xlsm)$/i.test(file.name)) {
        setMessage("Select an .xlsx or .xlsm report.", "error");
        return;
      }

      const transfer = new DataTransfer();
      transfer.items.add(file);
      report.files = transfer.files;
      const reportFile = $("mergeReportFile");
      if (reportFile) reportFile.textContent = `${file.name} (${(file.size / 1048576).toFixed(2)} MB)`;

      inspection = null;
      selected = [];
      if (pdfs) pdfs.value = "";
      enable(false);
      const orderedList = $("mergeOrderedList");
      if (orderedList) orderedList.innerHTML = "";
      resetDownload();
    });

    drop("mergePdfsDrop", pdfs, true, (files) => {
      selected = files.filter((file) => file.name.toLowerCase().endsWith(".pdf"));
      const mergePdfFiles = $("mergePdfFiles");
      if (mergePdfFiles) {
        mergePdfFiles.textContent = selected.length
          ? `${selected.length} PDF(s):\n${selected.map((file) => file.name).join("\n")}`
          : "No valid PDFs selected";
      }
      enable(Boolean(inspection));
      resetDownload();
    });

    inspect?.addEventListener("click", async () => {
      const file = report?.files?.[0];
      if (!file) {
        setMessage("Upload the Consumables Excel report first.", "error");
        return;
      }

      inspect.disabled = true;
      setProgress(10, "Uploading and inspecting report...");
      if (messages) messages.innerHTML = "";

      try {
        if (!window.PdfMergeWorkflow) {
          throw new Error("The browser merge module is unavailable. Make sure merge-workflow.js is in the same folder as index.html.");
        }
        const data = await window.PdfMergeWorkflow.inspectWorkbook(file);
        inspection = data;
  
        render(data);
        enable(true);
        setProgress(100, `Report inspected: ${data.count} document(s) required`);
      } catch (error) {
        inspection = null;
            enable(false);
        setProgress(0, "Inspection failed");
        setMessage(esc(error.message), "error");
      } finally {
        inspect.disabled = false;
      }
    });

    process?.addEventListener("click", async () => {
      if (!inspection) return setMessage("Inspect the report first.", "error");
      if (!selected.length) return setMessage("Upload the required invoice PDFs.", "error");

      process.disabled = true;
      resetDownload();
      if (messages) messages.innerHTML = "";
      setProgress(1, "Preparing upload...");

      const continuationFile = continuation?.files?.[0] || null;

      try {
        const data = await window.PdfMergeWorkflow.processMerge({
          inspection,
          pdfFiles: selected,
          continuationFile,
          onProgress: (percentage, text) => setProgress(percentage, text)
        });
        if (!data.ok) {
          validation({ ...data, message: data.error || data.message });
          setProgress(0, "Validation failed. No output created.");
          return;
        }
        setProgress(100, "Merge complete");
        setMessage(
           `${esc(data.message)}<br>Merged source PDFs: <strong>${data.mergedSourceCount}</strong>` +
          `${data.unexpectedMerged?.length
              ? `<br><strong>Extra documents that were merged:</strong> ${data.unexpectedMerged.map(esc).join(", ")}`
              : ""}`,
            "success"
        );

        if (download) {
          currentDownloadUrl = URL.createObjectURL(data.file);
          download.href = currentDownloadUrl;
          download.download = data.fileName;
          download.textContent = `Download ${data.fileName}`;
          download.hidden = false;
        }
      } catch (error) {
        setProgress(0, "Processing failed");
        setMessage(esc(error.message), "error");
      } finally {
        enable(Boolean(inspection));
      }
    });
  });
})();
