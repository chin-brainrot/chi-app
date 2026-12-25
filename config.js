/**
 * 中文科功課 Web App — 單一集中設定檔
 * 教師日後只需修改此檔案（及同步更新 sw.js 的 SW_VERSION）即可調整設定。
 * 注意：切勿在此檔案填入任何密碼、API 密鑰、Google Sheet ID 或學生資料。
 */
(function (global) {
  "use strict";

  global.APP_CONFIG = Object.freeze({
    // 版本號：每次更新前端檔案時，請同步修改 sw.js 頂部的 SW_VERSION
    APP_VERSION: "v1.0.6",

    // Google Apps Script Web App 部署網址（部署後貼入此處）
    GAS_WEB_APP_URL: "https://script.google.com/macros/s/AKfycbzAV3_Gnycjqga7vo3exNaj9cdI39bZKKeoEu-spOf-_NlOVqwBO3L5pH5jq-TJuxnQLg/exec",

    // 教師現有的文言十二篇 MC 操練網站網址
    CLASSICAL_12_URL: "https://chin-brainrot.github.io/quiz/",

    // 班別下拉選單選項（學生亦無法自行輸入未列出的班別，避免打錯）
    CLASS_OPTIONS: Object.freeze(["4D", "5A"]),

    // 學號範圍
    SEAT_MIN: 1,
    SEAT_MAX: 45,

    // 一般功課（實用寫作／命題寫作）圖片壓縮設定
    MAX_IMAGE_WIDTH: 1600,
    JPEG_QUALITY: 0.78,

    // 卷一閱讀理解圖片壓縮設定（解像度與品質稍高，避免沖淡鉛筆字跡與圓圈）
    READING_MAX_IMAGE_WIDTH: 1800,
    READING_JPEG_QUALITY: 0.82,

    // 自動降質最低下限（保留手寫字跡細節）
    MIN_JPEG_QUALITY: 0.55,

    // PDF 體積與頁數設定（MAX_PAGES 設為 0 代表無頁數上限，支援十多至二十多頁的 DSE 卷一全卷；
    // 合成多頁相片時會自動調適目標體積至 <= 8.5MB，單檔硬上限 16MB 兼顧 GAS 50MB 傳輸與 Gmail 25MB 附件限制）
    TARGET_MAX_PDF_MB: 5,
    HARD_MAX_PDF_MB: 16,
    MAX_PAGES: 0,

    // 網絡逾時設定（毫秒）
    NETWORK_TIMEOUT_MS: 4000,
    UPLOAD_TIMEOUT_MS: 120000,

    // 學生個人資料 localStorage 鍵名 — ⛔ 日後更新嚴禁更改、刪除或清空
    PROFILE_STORAGE_KEY: "chiapp_student_profile_v1",

    // 功課類別標籤
    TYPE_LABELS: Object.freeze(["實用寫作", "命題寫作", "卷一閱讀"]),

    // 寫作計時器預設按鈕
    TIMER_PRESETS: Object.freeze([
      Object.freeze({ label: "實用寫作", minutes: 45 }),
      Object.freeze({ label: "命題寫作", minutes: 90 }),
      Object.freeze({
        label: "卷二全卷",
        minutes: 135,
        subtitle: "135 分鐘 · 甲部 45 分＋乙部 90 分",
        fullWidth: true,
        midSwitchAtRemainingMin: 90
      }),
      Object.freeze({ label: "快速練習", minutes: 15 }),
      Object.freeze({ label: "卷一閱讀", minutes: 90 })
    ]),

    // 尚未連線 Apps Script 或離線時顯示的示範功課（無法真正提交）
    FALLBACK_ASSIGNMENTS: Object.freeze([
      Object.freeze({
        id: "DEMO01",
        title: "【示範】實用寫作練習（未連線）",
        type: "實用寫作",
        classes: "",
        deadline: "2027-01-15T23:59:00+08:00",
        lockAfterDeadline: false,
        note: "此為示範資料。老師完成設定並連線後，此處會自動顯示最新功課。",
        isDemo: true
      }),
      Object.freeze({
        id: "DEMO02",
        title: "【示範】命題寫作練習（未連線）",
        type: "命題寫作",
        classes: "",
        deadline: "2027-01-22T23:59:00+08:00",
        lockAfterDeadline: true,
        note: "此為示範資料。請於紙本原稿紙書寫並清晰拍照。",
        isDemo: true
      }),
      Object.freeze({
        id: "DEMO03",
        title: "【示範】卷一閱讀理解練習（未連線）",
        type: "卷一閱讀",
        classes: "",
        deadline: "2027-01-29T23:59:00+08:00",
        lockAfterDeadline: false,
        note: "此為示範資料。選取卷一閱讀時，系統會自動切換為彩色原圖與較高解像度。",
        isDemo: true
      })
    ])
  });
})(typeof self !== "undefined" ? self : window);
