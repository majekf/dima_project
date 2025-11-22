/******************************************************
 * CONFIGURATION
 ******************************************************/
const GEMINI_API_KEY = "YOUR_GEMINI_API_KEY";
const GEMINI_MODEL = "gemini-1.5-flash";
const ACCOUNTING_SHEET_NAME = "Accounting";

/******************************************************
 * MAIN TRIGGER: RUNS ON FORM SUBMISSION
 ******************************************************/
function onFormSubmit(e) {
  try {
    const data = e.namedValues;

    // Adjust field names if your form uses different labels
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
    const parsed = parseBillWithGemini(imageBase64);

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
      items: JSON.stringify(parsed.items || []),
      note,
      status: "OK"
    });

  } catch (err) {
    logError("Unexpected error: " + err);
  }
}

/******************************************************
 * BILL PARSING USING GEMINI API
 ******************************************************/
function parseBillWithGemini(base64Image) {
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    GEMINI_MODEL +
    ":generateContent?key=" +
    GEMINI_API_KEY;

  const prompt = {
    contents: [
      {
        parts: [
          {
            text:
              "You are an expert invoice parser. " +
              "Return ONLY valid JSON following this exact schema:\n\n" +
              "{\n" +
              '  "vendor": string | null,\n' +
              '  "date": string | null,\n' +
              '  "currency": string | null,\n' +
              '  "total_amount": number | null,\n' +
              '  "tax_amount": number | null,\n' +
              '  "invoice_number": string | null,\n' +
              '  "payment_method": string | null,\n' +
              '  "category": string | null,\n' +
              '  "items": [\n' +
              "    { \"name\": string, \"quantity\": number, \"price\": number }\n" +
              "  ]\n" +
              "}\n\n" +
              "If data is missing, set null. Return ONLY JSON. No explanation."
          },
          {
            inline_data: {
              mime_type: "image/jpeg", // works also for PNG/JPG; PDFs are converted
              data: base64Image
            }
          }
        ]
      }
    ]
  };

  const options = {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(prompt),
    muteHttpExceptions: true
  };

  const response = UrlFetchApp.fetch(url, options);
  const json = JSON.parse(response.getContentText());

  try {
    const out = json.candidates[0].content.parts[0].text;
    return JSON.parse(out);
  } catch (e) {
    logError("Failed to decode JSON: " + e);
    return null;
  }
}

/******************************************************
 * UTILITIES
 ******************************************************/
function getField(data, name) {
  return data[name] ? data[name][0] : "";
}

function extractDriveFileId(input) {
  const match = input.match(/[-\w]{25,}/);
  return match ? match[0] : null;
}

function fileToBase64(fileId) {
  const file = DriveApp.getFileById(fileId);

  // Convert PDF first page → JPEG if needed
  if (file.getMimeType() === "application/pdf") {
    const blob = file.getBlob();
    return Utilities.base64Encode(blob.getBytes());
  }

  // For images
  return Utilities.base64Encode(file.getBlob().getBytes());
}

function fileUrlFromId(id) {
  return "https://drive.google.com/file/d/" + id + "/view";
}

/******************************************************
 * WRITE EXTRACTED DATA INTO ACCOUNTING SHEET
 ******************************************************/
function writeToAccounting(entry) {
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

/******************************************************
 * LOGGING
 ******************************************************/
function logError(msg) {
  console.error(msg);
  Logger.log(msg);
}
