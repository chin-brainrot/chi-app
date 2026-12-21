"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const GAS_PATH = path.resolve(__dirname, "../gas/Code.gs");
const GAS_SOURCE = fs.readFileSync(GAS_PATH, "utf8");

function makeIter(items) {
  let i = 0;
  return {
    hasNext: () => i < items.length,
    next: () => items[i++]
  };
}

class MockRange {
  constructor(sheet, row, col, numRows, numCols) {
    this.sheet = sheet;
    this.row = row;
    this.col = col;
    this.numRows = numRows;
    this.numCols = numCols;
  }
  getValues() {
    const out = [];
    for (let r = 0; r < this.numRows; r++) {
      const rowArr = [];
      for (let c = 0; c < this.numCols; c++) {
        const rr = this.sheet.data[this.row - 1 + r];
        rowArr.push(rr && rr[this.col - 1 + c] !== undefined ? rr[this.col - 1 + c] : "");
      }
      out.push(rowArr);
    }
    return out;
  }
  setValues(vals) {
    for (let r = 0; r < vals.length; r++) {
      const ri = this.row - 1 + r;
      if (!this.sheet.data[ri]) this.sheet.data[ri] = [];
      for (let c = 0; c < vals[r].length; c++) {
        this.sheet.data[ri][this.col - 1 + c] = vals[r][c];
      }
    }
    return this;
  }
  setValue(v) {
    return this.setValues([[v]]);
  }
  setFontWeight() { return this; }
  setBackground() { return this; }
  setDataValidation() { return this; }
  insertCheckboxes() { return this; }
  setNumberFormat() { return this; }
}

class MockSheet {
  constructor(name, initialData) {
    this.name = name;
    this.data = (initialData || []).map((r) => r.slice());
    this.frozenRows = 0;
  }
  getName() { return this.name; }
  getLastRow() { return this.data.length; }
  getLastColumn() {
    return this.data.reduce((m, r) => Math.max(m, r.length), 0);
  }
  getRange(r, c, nr, nc) {
    return new MockRange(this, r, c, nr || 1, nc || 1);
  }
  appendRow(arr) {
    this.data.push(arr.slice());
  }
  clear() {
    this.data = [];
  }
  setFrozenRows(n) { this.frozenRows = n; }
  autoResizeColumns() {}
}

class MockFile {
  constructor(name, content, id, updatedMs) {
    this.name = name;
    this.content = content;
    this.id = id || "file-" + Math.random().toString(36).slice(2, 8);
    this.updatedMs = updatedMs || Date.now();
  }
  getName() { return this.name; }
  getUrl() { return "https://drive.google.com/file/d/" + this.id + "/view"; }
  getMimeType() { return "application/pdf"; }
  getLastUpdated() { return new Date(this.updatedMs); }
  getAs() { return { name: this.name, content: this.content }; }
}

class MockFolder {
  constructor(name, id) {
    this.name = name;
    this.id = id;
    this.files = [];
    this.subfolders = [];
  }
  getName() { return this.name; }
  getFiles() { return makeIter(this.files); }
  getFolders() { return makeIter(this.subfolders); }
  getFoldersByName(name) {
    return makeIter(this.subfolders.filter((f) => f.name === name));
  }
  createFolder(name) {
    const f = new MockFolder(name, "sub-" + name);
    this.subfolders.push(f);
    return f;
  }
  createFile(blob) {
    const f = new MockFile(blob.name, blob.bytes);
    this.files.push(f);
    return f;
  }
}

function createGasEnv(opts = {}) {
  const sheets = new Map();
  const addSheet = (s) => sheets.set(s.name, s);

  addSheet(
    new MockSheet("00_功課清單", [
      ["id", "title", "type", "classes", "deadline", "status", "lockAfterDeadline", "note", "marking_folder", "marking_file", "passage_file"],
      ["HW01", "微笑以對", "命題寫作", "4D,5A", "2099-01-20 23:59", "開放", false, "請寫不少於650字", "01_寫作準則", "secret_mark.pdf", "secret_passage.pdf"],
      ["R01", "卷一練習", "卷一閱讀", "5A", "2020-01-01 23:59", "開放", true, "", "02_卷一Marking_DSE歷屆", "2020_ms.pdf", "2020_p.pdf"],
      ["R02", "遲交容許練習", "卷一閱讀", "", "2020-01-01 23:59", "開放", false, "", "", "", ""],
      ["OLD", "已關閉功課", "實用寫作", "4D", "2099-01-01 23:59", "關閉", false, "", "", "", ""]
    ])
  );

  addSheet(
    new MockSheet("學生名單", [
      ["班別", "學號", "姓名", "電郵"],
      ["4D", "5", "陳大文", "roster_4d05@school.edu.hk"],
      ["4D", "6", "李小明", ""],
      ["5A", "17", "莊佳豪", ""]
    ])
  );

  const subHeaders = opts.subHeaders || [
    "提交時間 (GMT+8)", "功課編號", "功課標題", "功課類別", "班別", "學號", "姓名", "電郵",
    "原稿檔名", "版本", "原稿檔案連結", "準時/遲交", "批改狀態", "分數", "批改檔連結",
    "備註", "提交編號", "發還時間", "發還電郵"
  ];
  addSheet(new MockSheet("收件紀錄", [subHeaders]));

  const rootFolder = new MockFolder("01_待批改原稿", "FOLDER_ROOT");
  const markedFolder = new MockFolder("02_已批改", "FOLDER_MARKED");
  const folders = { FOLDER_ROOT: rootFolder, FOLDER_MARKED: markedFolder };

  const sentEmails = [];
  const alerts = [];
  let lockSucceeds = opts.lockSucceeds !== undefined ? opts.lockSucceeds : true;
  let remainingQuota = opts.remainingQuota !== undefined ? opts.remainingQuota : 100;
  let promptResponse = opts.promptResponse || "HW01";
  let activeEmail = opts.activeEmail !== undefined ? opts.activeEmail : "waicf@mail.gslc.edu.hk";
  let aliases = opts.aliases || [];

  const ss = {
    getName: () => "測試試算表",
    getId: () => "SS_ID",
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const s = new MockSheet(name, []);
      sheets.set(name, s);
      return s;
    },
    setActiveSheet: () => {}
  };

  const sandbox = {
    SpreadsheetApp: {
      openById: () => ss,
      getActiveSpreadsheet: () => ss,
      flush: () => {},
      newDataValidation: () => ({
        requireValueInList() { return this; },
        setAllowInvalid() { return this; },
        build() { return {}; }
      }),
      getUi: () => ({
        Button: { OK: "OK", CANCEL: "CANCEL" },
        ButtonSet: { OK: "OK", OK_CANCEL: "OK_CANCEL" },
        createMenu: () => ({
          addItem() { return this; },
          addSeparator() { return this; },
          addToUi() {}
        }),
        alert: (title, msg) => {
          alerts.push({ title, msg });
          return "OK";
        },
        prompt: () => ({
          getSelectedButton: () => "OK",
          getResponseText: () => promptResponse
        })
      })
    },
    DriveApp: {
      getFolderById: (id) => {
        if (!folders[id]) throw new Error("not found");
        return folders[id];
      }
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => lockSucceeds,
        releaseLock: () => {}
      })
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (txt) => ({
        _text: txt,
        setMimeType() { return this; },
        getContent() { return this._text; }
      })
    },
    Utilities: {
      base64Decode: (b64) => Array.from(Buffer.from(b64, "base64"), (b) => (b > 127 ? b - 256 : b)),
      newBlob: (bytes, mimeType, name) => ({ bytes, mimeType, name }),
      formatDate: (date, _tz, fmt) => {
        const d = new Date(date.getTime() + 8 * 3600 * 1000);
        const p2 = (n) => (n < 10 ? "0" + n : String(n));
        const base = `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
        const time = `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
        return fmt.includes("'T'") ? `${base}T${time}+08:00` : `${base} ${time}`;
      }
    },
    MailApp: {
      getRemainingDailyQuota: () => remainingQuota,
      sendEmail: (args) => {
        sentEmails.push(Object.assign({ via: "MailApp" }, args));
        remainingQuota--;
      }
    },
    GmailApp: {
      getAliases: () => aliases,
      sendEmail: (to, subject, body, options) => {
        sentEmails.push(Object.assign({ via: "GmailApp", to, subject, body }, options || {}));
        remainingQuota--;
      }
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => activeEmail })
    },
    MimeType: { PDF: "application/pdf" },
    Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, parseInt, isFinite, isNaN
  };

  const patched = GAS_SOURCE
    .replace("const SPREADSHEET_ID = 'PASTE_YOUR_SPREADSHEET_ID_HERE';", "const SPREADSHEET_ID = 'SS_ID';")
    .replace("const DRIVE_FOLDER_ID = 'PASTE_YOUR_01_待批改原稿_FOLDER_ID_HERE';", "const DRIVE_FOLDER_ID = 'FOLDER_ROOT';")
    .replace("const MARKED_FOLDER_ID = 'PASTE_YOUR_02_已批改_FOLDER_ID_HERE';", "const MARKED_FOLDER_ID = 'FOLDER_MARKED';");

  vm.runInNewContext(patched, sandbox);
  return {
    sandbox,
    sheets,
    rootFolder,
    markedFolder,
    sentEmails,
    alerts,
    setLock: (v) => { lockSucceeds = v; },
    setQuota: (v) => { remainingQuota = v; }
  };
}

const VALID_PDF_B64 = Buffer.from("%PDF-1.4\nhello world\n").toString("base64");

function post(env, payload) {
  const out = env.sandbox.doPost({ postData: { contents: JSON.stringify(payload) } });
  return JSON.parse(out.getContent());
}

describe("GAS backend (Code.gs)", () => {
  it("responds to ping", () => {
    const env = createGasEnv();
    const res = JSON.parse(env.sandbox.doGet({ parameter: { action: "ping" } }).getContent());
    assert.equal(res.ok, true);
    assert.equal(res.version, "v1.0.1");
  });

  it("returns ONLY whitelisted fields in doGet list, excludes closed assignments, and lists roster classes", () => {
    const env = createGasEnv();
    env.sheets.get("學生名單").appendRow(["6C", "1", "王小明（範例）", ""]);
    env.sheets.get("學生名單").appendRow(["3B", "2", "張小花", ""]);
    const res = JSON.parse(env.sandbox.doGet({ parameter: { action: "list" } }).getContent());
    assert.equal(res.ok, true);
    assert.equal(res.assignments.length, 3);
    assert.ok(!res.assignments.some((a) => a.id === "OLD"));
    assert.deepEqual(res.classes, ["3B", "4D", "5A"]);

    const allowed = new Set(["id", "title", "type", "classes", "deadline", "lockAfterDeadline", "note"]);
    for (const a of res.assignments) {
      for (const k of Object.keys(a)) {
        assert.ok(allowed.has(k), `Unexpected leaked field: ${k}`);
      }
      assert.equal("marking_folder" in a, false);
      assert.equal("marking_file" in a, false);
      assert.equal("passage_file" in a, false);
    }
    const raw = JSON.stringify(res);
    assert.equal(raw.includes("secret_mark"), false);
    assert.equal(raw.includes("secret_passage"), false);
  });

  it("handles v1 submission, subfolder creation, v2/v3 versioning, and fullwidth tolerance", () => {
    const env = createGasEnv();
    const r1 = post(env, {
      submissionId: "sub-1",
      assignmentId: "HW01",
      className: "４ｄ",
      seatNumber: "5",
      studentName: "陳 大 文",
      email: "app@example.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.fileName, "HW01_4D_05_陳大文.pdf");
    assert.equal(r1.version, "v1");
    assert.equal(r1.punctuality, "準時");
    assert.equal(env.rootFolder.subfolders.length, 1);
    assert.equal(env.rootFolder.subfolders[0].name, "HW01_微笑以對");
    assert.equal(env.rootFolder.subfolders[0].files.length, 1);

    // Resubmit v2
    const r2 = post(env, {
      submissionId: "sub-2",
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "05",
      studentName: "陳大文",
      email: "app@example.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.fileName, "HW01_4D_05_陳大文_v2.pdf");
    assert.equal(r2.version, "v2");

    const subSheet = env.sheets.get("收件紀錄");
    const headers = subSheet.data[0];
    const row2 = subSheet.data[2];
    assert.equal(row2[headers.indexOf("備註")], "重交 (v2)");
    assert.equal(row2[headers.indexOf("批改狀態")], "待批改");
    assert.equal(row2[headers.indexOf("功課類別")], "命題寫作");

    // Resubmit v3
    const r3 = post(env, {
      submissionId: "sub-3",
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "5",
      studentName: "陳大文",
      email: "app@example.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(r3.fileName, "HW01_4D_05_陳大文_v3.pdf");
  });

  it("enforces idempotency via submissionId (does not create duplicate v2)", () => {
    const env = createGasEnv();
    const r1 = post(env, {
      submissionId: "same-id-123",
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "5",
      studentName: "陳大文",
      email: "app@example.com",
      pdfBase64: VALID_PDF_B64
    });
    const r2 = post(env, {
      submissionId: "same-id-123",
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "5",
      studentName: "陳大文",
      email: "app@example.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(r1.fileName, "HW01_4D_05_陳大文.pdf");
    assert.equal(r2.ok, true);
    assert.equal(r2.duplicate, true);
    assert.equal(r2.fileName, "HW01_4D_05_陳大文.pdf");
    assert.equal(env.sheets.get("收件紀錄").getLastRow(), 2);
  });

  it("rejects locked deadlines, flags late allowed deadlines, and enforces class & roster", () => {
    const env = createGasEnv();

    // Class mismatch (R01 is 5A only)
    const rCls = post(env, {
      assignmentId: "R01",
      className: "4D",
      seatNumber: "5",
      studentName: "陳大文",
      email: "a@b.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(rCls.ok, false);
    assert.match(rCls.error, /不適用於 4D/);

    // Locked deadline (5A student on R01)
    const rLock = post(env, {
      assignmentId: "R01",
      className: "5A",
      seatNumber: "17",
      studentName: "莊佳豪",
      email: "a@b.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(rLock.ok, false);
    assert.match(rLock.error, /已截數/);

    // Late allowed (R02)
    const rLate = post(env, {
      assignmentId: "R02",
      className: "5A",
      seatNumber: "17",
      studentName: "莊佳豪",
      email: "a@b.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(rLate.ok, true);
    assert.equal(rLate.punctuality, "遲交");

    // Name differs (e.g. simplified Chinese) -> still accepted, matched by class+seat
    const rName = post(env, {
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "5",
      studentName: "假学生",
      email: "a@b.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(rName.ok, true);

    // Seat not in roster -> generic message
    const rRoster = post(env, {
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "44",
      studentName: "陳大文",
      email: "a@b.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(rRoster.ok, false);
    assert.match(rRoster.error, /資料與老師名單不符/);

    // Invalid non-empty email -> rejected
    const rBadEmail = post(env, {
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "5",
      studentName: "陳大文",
      email: "not-an-email",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(rBadEmail.ok, false);
    assert.match(rBadEmail.error, /電郵地址格式不正確/);

    // Empty email -> allowed (optional, teacher has roster emails)
    const rEmptyEmail = post(env, {
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "5",
      studentName: "陳大文",
      email: "",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(rEmptyEmail.ok, true);
  });

  it("rejects non-PDF files, oversized PDFs, and lock contention", () => {
    const env = createGasEnv();
    const rNotPdf = post(env, {
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "5",
      studentName: "陳大文",
      email: "a@b.com",
      pdfBase64: Buffer.from("<html>nope</html>").toString("base64")
    });
    assert.equal(rNotPdf.ok, false);
    assert.match(rNotPdf.error, /並非有效的 PDF/);

    const bigBuf = Buffer.alloc(8 * 1024 * 1024 + 10, 0x41);
    bigBuf.write("%PDF-");
    const rBig = post(env, {
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "5",
      studentName: "陳大文",
      email: "a@b.com",
      pdfBase64: bigBuf.toString("base64")
    });
    assert.equal(rBig.ok, false);
    assert.match(rBig.error, /檔案過大/);

    env.setLock(false);
    const rBusy = post(env, {
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "5",
      studentName: "陳大文",
      email: "a@b.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(rBusy.ok, false);
    assert.match(rBusy.error, /人數較多/);
  });

  it("maps columns by header name even if reordered", () => {
    const env = createGasEnv({
      subHeaders: [
        "備註", "批改狀態", "原稿檔名", "功課編號", "功課標題", "功課類別",
        "班別", "學號", "姓名", "電郵", "版本", "原稿檔案連結", "準時/遲交",
        "提交時間 (GMT+8)", "分數", "批改檔連結", "提交編號", "發還時間", "發還電郵"
      ]
    });
    const r = post(env, {
      assignmentId: "HW01",
      className: "4D",
      seatNumber: "5",
      studentName: "陳大文",
      email: "a@b.com",
      pdfBase64: VALID_PDF_B64
    });
    assert.equal(r.ok, true);
    const row = env.sheets.get("收件紀錄").data[1];
    assert.equal(row[1], "待批改");
    assert.equal(row[2], "HW01_4D_05_陳大文.pdf");
  });

  it("matches marked PDFs, prioritizes roster email, skips already-sent rows, and obeys quota", () => {
    const env = createGasEnv({ remainingQuota: 1 });
    post(env, {
      assignmentId: "HW01", className: "4D", seatNumber: "5", studentName: "陳大文",
      email: "student_app@example.com", pdfBase64: VALID_PDF_B64
    });
    post(env, {
      assignmentId: "HW01", className: "5A", seatNumber: "17", studentName: "莊佳豪",
      email: "5a17@example.com", pdfBase64: VALID_PDF_B64
    });

    // Add marked files (one in subfolder with _批改, one exact match)
    const nested = env.markedFolder.createFolder("HW01");
    nested.files.push(new MockFile("HW01_4D_05_陳大文_批改.pdf", "marked1", "m1"));
    env.markedFolder.files.push(new MockFile("HW01_5A_17_莊佳豪.pdf", "marked2", "m2"));

    // Quota is 1 -> only 4D 05 should be sent first, using ROSTER email
    env.sandbox.sendMarkedAssignments();
    assert.equal(env.sentEmails.length, 1);
    assert.equal(env.sentEmails[0].to, "roster_4d05@school.edu.hk");
    assert.equal(env.sentEmails[0].attachments[0].name, "HW01_4D_05_陳大文_批改.pdf");

    // Refill quota -> second run should skip 4D 05 and send only 5A 17 (using app email since roster email is empty)
    env.setQuota(50);
    env.sandbox.sendMarkedAssignments();
    assert.equal(env.sentEmails.length, 2);
    assert.equal(env.sentEmails[1].to, "5a17@example.com");

    // Third run -> nothing new to send
    env.sandbox.sendMarkedAssignments();
    assert.equal(env.sentEmails.length, 2);
  });

  it("includes rows with status 已覆核 in sendMarkedAssignments", () => {
    const env = createGasEnv();
    post(env, {
      assignmentId: "HW01", className: "4D", seatNumber: "5", studentName: "陳大文",
      email: "student_app@example.com", pdfBase64: VALID_PDF_B64
    });
    const subSheet = env.sheets.get("收件紀錄");
    const statusCol = subSheet.data[0].indexOf("批改狀態");
    subSheet.data[1][statusCol] = "已覆核";
    env.markedFolder.files.push(new MockFile("HW01_4D_05_陳大文_批改.pdf", "marked", "m-rev"));

    env.sandbox.sendMarkedAssignments();
    assert.equal(env.sentEmails.length, 1);
    assert.equal(subSheet.data[1][statusCol], "已發還");
  });

  it("blocks sending from personal Gmail without alias, and allows verified alias", () => {
    // 1. Personal Gmail without alias -> MUST block (0 emails sent)
    const envBlocked = createGasEnv({ activeEmail: "chakfai93@gmail.com", aliases: [] });
    post(envBlocked, {
      assignmentId: "HW01", className: "4D", seatNumber: "5", studentName: "陳大文",
      email: "a@b.com", pdfBase64: VALID_PDF_B64
    });
    envBlocked.markedFolder.files.push(new MockFile("HW01_4D_05_陳大文_批改.pdf", "m", "m1"));
    envBlocked.sandbox.sendMarkedAssignments();
    assert.equal(envBlocked.sentEmails.length, 0);
    assert.match(envBlocked.alerts[0].msg, /waicf@mail\.gslc\.edu\.hk/);

    // 2. Personal Gmail WITH verified alias -> sends via GmailApp with from=waicf@mail.gslc.edu.hk
    const envAlias = createGasEnv({
      activeEmail: "chakfai93@gmail.com",
      aliases: ["waicf@mail.gslc.edu.hk"]
    });
    post(envAlias, {
      assignmentId: "HW01", className: "4D", seatNumber: "5", studentName: "陳大文",
      email: "a@b.com", pdfBase64: VALID_PDF_B64
    });
    envAlias.markedFolder.files.push(new MockFile("HW01_4D_05_陳大文_批改.pdf", "m", "m1"));
    envAlias.sandbox.sendMarkedAssignments();
    assert.equal(envAlias.sentEmails.length, 1);
    assert.equal(envAlias.sentEmails[0].via, "GmailApp");
    assert.equal(envAlias.sentEmails[0].from, "waicf@mail.gslc.edu.hk");
    assert.equal(envAlias.sentEmails[0].replyTo, "waicf@mail.gslc.edu.hk");
  });

  it("generates missing submission report sheet", () => {
    const env = createGasEnv({ promptResponse: "HW01" });
    post(env, {
      assignmentId: "HW01", className: "4D", seatNumber: "5", studentName: "陳大文",
      email: "a@b.com", pdfBase64: VALID_PDF_B64
    });
    env.sandbox.generateMissingReport();
    const rep = env.sheets.get("統計_HW01");
    assert.ok(rep, "統計_HW01 sheet should be created");
    const flat = rep.data.map((r) => r.join("|")).join("\n");
    assert.match(flat, /李小明\|未交/);
    assert.match(flat, /莊佳豪\|未交/);
    assert.match(flat, /陳大文\|已交（準時）/);
  });
});
