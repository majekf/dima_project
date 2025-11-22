/******************************************************
 * CONFIGURATION
 ******************************************************/
const GEMINI_API_KEY = "AIzaSyAMOtOuc8iCcCtBl8vwwhHfxEoBTw6qAHY";
const GEMINI_MODEL = "gemini-2.0-flash";
const ACCOUNTING_SHEET_NAME = "Accounting";
const use_google_implementation = false; // flip to true to try Google Apps behavior
const LOCAL_FILE_NAME = "PXL_20251122_081510474 - Filip Majek.jpg";

// Node imports (only used when running locally)
const fs = (typeof require !== 'undefined') ? require('fs') : null;
const path = (typeof require !== 'undefined') ? require('path') : null;

/******************************************************
 * MAIN TRIGGER: RUNS ON FORM SUBMISSION
 ******************************************************/
// Convert the original trigger function into a Node-friendly async function.
// If use_google_implementation is true this will attempt to use the original
// code paths that depend on Google Apps Script objects. When false it will
// load a local file `LOCAL_FILE_NAME`, parse it and print the output.
async function onFormSubmit(e) {
  try {
    if (use_google_implementation) {
      const data = e && e.namedValues ? e.namedValues : {};
      const project = getField(data, "Project name");
      const fileField = getField(data, "Bill photo");
      const note = getField(data, "Notes") || "";

      const fileId = extractDriveFileId(fileField);
      if (!fileId) {
        logError("No file found in submission.");
        writeToAccounting({
          project,
          fileUrl: "",
          vendor: "",
          date: "",
          total: "",
          currency: "",
          method: "",
          category: "Unclassified",
          items: "",
          note,
          status: "ERROR: No file"
        });
        return;
      }

      const imageBase64 = fileToBase64(fileId);
      const parsed = await parseBillWithGemini(imageBase64);

      if (!parsed) {
        writeToAccounting({
          project,
          fileUrl: fileUrlFromId(fileId),
          vendor: "",
          date: "",
          total: "",
          currency: "",
          method: "",
          category: "Unclassified",
          items: "",
          note,
          status: "ERROR: Gemini parsing failed"
        });
        return;
      }

      writeToAccounting({
        project,
        fileUrl: fileUrlFromId(fileId),
        vendor: parsed.vendor || "",
        date: parsed.date || "",
        total: parsed.total_amount || "",
        currency: parsed.currency || "",
        method: parsed.payment_method || "",
        category: parsed.category || "",
        items: formatItems(parsed.items, parsed.currency),
        note,
        status: "OK"
      });

    } else {
      // Local flow: ignore `e`, read the local file and parse it.
      const project = "(local)";
      const note = "(local run)";
      const filePath = path.join(__dirname || process.cwd(), LOCAL_FILE_NAME);
      if (!fs || !fs.existsSync(filePath)) {
        logError(`Local file not found: ${filePath}`);
        return;
      }

      const imageBase64 = fileToBase64(filePath);
      const parsed = await parseBillWithGemini(imageBase64);

      if (!parsed) {
        writeToAccounting({
          project,
          fileUrl: filePath,
          vendor: "",
          date: "",
          total: "",
          currency: "",
          method: "",
          category: "Unclassified",
          items: "",
          note,
          status: "ERROR: Gemini parsing failed"
        });
        return;
      }

      writeToAccounting({
        project,
        fileUrl: filePath,
        vendor: parsed.vendor || "",
        date: parsed.date || "",
        total: parsed.total_amount || "",
        currency: parsed.currency || "",
        method: parsed.payment_method || "",
        category: parsed.category || "",
        items: formatItems(parsed.items, parsed.currency),
        note,
        status: "OK"
      });
    }
  } catch (err) {
    logError("Unexpected error: " + err);
  }
}

/******************************************************
 * BILL PARSING USING GEMINI API
 ******************************************************/
async function parseBillWithGemini(base64Image) {
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    GEMINI_MODEL +
    ":generateContent?key=" +
    GEMINI_API_KEY;

  // JSON Schema for invoice (structured output)
  const invoiceSchema = {
    type: "object",
    properties: {
      vendor: { type: ["string","null"] },
      date: { type: ["string","null"]}, //, format: "date" 
      currency: { type: ["string","null"] },
      total_amount: { type: ["number","null"] },
      tax_amount: { type: ["number","null"] },
      invoice_number: { type: ["string","null"] },
      payment_method: { type: ["string","null"] },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            quantity: { type: ["number", "null"] },
            price: { type: "number" }
          },
          required: ["name", "quantity", "price"],
          additionalProperties: false
        }
      },
      category: { type: ["string","null"] }
    },
    required: [],
    additionalProperties: false
  };

  const body = {
    // your multimodal prompt: text + inline image
    contents: [
      {
        parts: [
          {
            text:
              "You are an expert invoice parser. Return ONLY valid JSON that exactly matches the provided JSON Schema. " +
              "Based on the extracted information, you need to assign the catgory field to one fo the following:" +
              "Travel, Food, Office Supplies, Utilities, Materials or Unclassified. " +
              "If any data is missing, use null." +
              "DO NOT include any extra text, backticks, or explanation."
          },
          {
            inline_data: {
              mime_type: "image/jpeg",
              data: base64Image
            }
          }
        ]
      }
    ],

    // IMPORTANT: generation_config (snake_case for REST)
    generation_config: {
      // ask for JSON output
      response_mime_type: "application/json",
      // the actual JSON Schema guiding model output
      response_json_schema: invoiceSchema,
      // make deterministic
      temperature: 0
      // optional: limit output size
      // max_output_tokens: 1024
    }
  };

  try {
    let json;
    
    if (use_google_implementation) {
      // Use Google Apps Script's UrlFetchApp
      const response = UrlFetchApp.fetch(url, {
        method: 'post',
        headers: { 'Content-Type': 'application/json' },
        payload: JSON.stringify(body),
        muteHttpExceptions: true
      });
      
      json = JSON.parse(response.getContentText());
    } else {
      // Use Node.js fetch
      let _fetch = fetch;
      if (typeof fetch === 'undefined') {
        const mod = await import('node-fetch');
        _fetch = mod.default || mod;
      }
      
      const res = await _fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      json = await res.json();
    }

    // with structured output, the model should return valid JSON text
    console.log('Full response:', JSON.stringify(json, null, 2));
    
    let text = json?.candidates?.[0]?.content?.parts?.[0]?.text || 
               json?.candidates?.[0]?.content?.[0]?.text || 
               json?.text || '';
    
    if (!text) {
      console.error('Empty response text. Candidates:', JSON.stringify(json?.candidates, null, 2));
      return null;
    }
    
    console.log('Extracted text:', text);

    try {
      // parse the guaranteed JSON
      const parsed = JSON.parse(text);
      return parsed;
    } catch (parseErr) {
      console.error('Failed to JSON.parse structured output:', parseErr, 'rawText:', text, 'rawResponse:', json);
      return null;
    }
  } catch (err) {
    console.error('HTTP or fetch error: ', err);
    return null;
  }
}


/******************************************************
 * UTILITIES
 ******************************************************/
function formatItems(items, currency) {
  if (!items || !Array.isArray(items)) return "";
  
  return items
    .map(item => {
      const quantity = item.quantity || 0;
      const name = item.name || "";
      const price = item.price || 0;
      const curr = currency || "";
      return `${quantity} x ${name} (${price} ${curr})`;
    })
    .join(", ");
}

function getField(data, name) {
  return data && data[name] ? data[name][0] : "";
}

function extractDriveFileId(input) {
  if (!input || typeof input !== 'string') return null;
  const match = input.match(/[-\w]{25,}/);
  return match ? match[0] : null;
}

// fileToBase64 works both for GAS (Drive file id) and local path (file path)
function fileToBase64(fileIdOrPath) {
  if (use_google_implementation) {
    const file = DriveApp.getFileById(fileIdOrPath);
    if (file.getMimeType() === "application/pdf") {
      const blob = file.getBlob();
      return Utilities.base64Encode(blob.getBytes());
    }
    return Utilities.base64Encode(file.getBlob().getBytes());
  }

  // local mode: read file bytes and base64 encode
  const fullPath = fileIdOrPath;
  const data = fs.readFileSync(fullPath);
  return data.toString('base64');
}

function fileUrlFromId(id) {
  if (use_google_implementation) {
    return "https://drive.google.com/file/d/" + id + "/view";
  }
  return id;
}

function writeToAccounting(entry) {
  if (!use_google_implementation) {
    console.log('--- writeToAccounting (local) ---');
    console.log(JSON.stringify(entry, null, 2));
    console.log('--------------------------------');
    return;
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(ACCOUNTING_SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(ACCOUNTING_SHEET_NAME);
    sheet.appendRow([
      "Timestamp",
      "Project",
      "File URL",
      "Vendor",
      "Date",
      "Total",
      "Currency",
      "Payment Method",
      "Category",
      "Items",
      "Notes",
      "Status"
    ]);
  }

  sheet.appendRow([
    new Date(),
    entry.project,
    entry.fileUrl,
    entry.vendor,
    entry.date,
    entry.total,
    entry.currency,
    entry.method,
    entry.category,
    entry.items,
    entry.note,
    entry.status
  ]);
}

function logError(msg) {
  console.error(msg);
  if (typeof Logger !== 'undefined' && Logger && Logger.log) {
    Logger.log(msg);
  }
}

// If run directly with `node localLoad.js`, invoke the local flow.
if (typeof require !== 'undefined' && require.main === module) {
  (async () => {
    console.log('Running localLoad.js as script. use_google_implementation =', use_google_implementation);
    await onFormSubmit();
  })();
}
