/**
 * 中文科功課 Web App — 前端主程式（純 Vanilla ES6，零建置工具）
 * 模組化組織：Utils / Storage / Profile / Assignments / DraftStore / ImagePipeline /
 * Filters / Capture / PageManager / PdfBuilder / PdfUpload / Submit / Receipts /
 * Timer / Formats / A2HS / Updater
 *
 * ⛔ 安全約束：全站嚴禁呼叫 localStorage.clear()，以永久保留學生個人資料（chiapp_student_profile_v1）。
 */
(function (global) {
  "use strict";

  const KEYS = Object.freeze({
    A2HS_DISMISSED: "chiapp_a2hs_dismissed_v1",
    RECEIPTS: "chiapp_receipts_v1",
    TIMER_STATE: "chiapp_timer_state_v1",
    SETTINGS: "chiapp_settings_v1",
    CLASSES_CACHE: "chiapp_classes_cache_v1",
    PROFILE_UNSAVED: "chiapp_profile_unsaved_v1" // sessionStorage
  });

  const DEFAULT_PROFILE = Object.freeze({
    className: "",
    seatNumber: "",
    studentName: "",
    email: "",
    updatedAt: ""
  });

  const DEFAULT_SETTINGS = Object.freeze({
    timerMuted: false
  });

  const DEFAULT_TIMER = Object.freeze({
    label: "實用寫作",
    totalMs: 45 * 60 * 1000,
    remainingMs: 45 * 60 * 1000,
    targetEndTime: null,
    running: false,
    midSwitchAtRemainingMs: 0,
    warnedMidSwitch: false,
    warnedTenMin: false,
    finished: false
  });

  /* ==================== 純工具函數（可供單元測試匯入） ==================== */

  function padSeat(seat) {
    const n = parseInt(String(seat || "").trim(), 10);
    if (!Number.isFinite(n) || n <= 0) return "";
    return n < 10 ? "0" + n : String(n);
  }

  function isValidEmail(email) {
    const s = String(email || "").trim();
    if (!s || s.length > 254) return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
  }

  function normalizeText(str) {
    return String(str || "")
      .replace(/\u3000/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function safeParseJSON(raw, defaults) {
    const base =
      defaults && typeof defaults === "object" && !Array.isArray(defaults)
        ? Object.assign({}, defaults)
        : defaults;
    if (typeof raw !== "string" || !raw) return base;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (base && typeof base === "object" && !Array.isArray(base)) {
          return Object.assign({}, base, parsed);
        }
        return parsed;
      }
      return base;
    } catch (_err) {
      return base;
    }
  }

  function safeParseArray(raw) {
    if (typeof raw !== "string" || !raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_err) {
      return [];
    }
  }

  function safeReadJSON(storage, key, defaults) {
    try {
      return safeParseJSON(storage.getItem(key), defaults);
    } catch (_err) {
      return Object.assign({}, defaults);
    }
  }

  function safeReadArray(storage, key) {
    try {
      return safeParseArray(storage.getItem(key));
    } catch (_err) {
      return [];
    }
  }

  function safeWriteJSON(storage, key, value) {
    try {
      storage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return b + " B";
    if (b < 1024 * 1024) return (b / 1024).toFixed(0) + " KB";
    return (b / (1024 * 1024)).toFixed(2) + " MB";
  }

  function formatHKT(dateInput) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(d.getTime())) return "未設定";
    try {
      const parts = new Intl.DateTimeFormat("zh-HK", {
        timeZone: "Asia/Hong_Kong",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).formatToParts(d);
      const map = {};
      parts.forEach((p) => {
        map[p.type] = p.value;
      });
      const hour = map.hour === "24" ? "00" : map.hour;
      return `${map.year}-${map.month}-${map.day} ${hour}:${map.minute} (HKT)`;
    } catch (_err) {
      const utc = d.getTime() + 8 * 3600 * 1000;
      const hd = new Date(utc);
      const p2 = (v) => (v < 10 ? "0" + v : String(v));
      return `${hd.getUTCFullYear()}-${p2(hd.getUTCMonth() + 1)}-${p2(hd.getUTCDate())} ${p2(hd.getUTCHours())}:${p2(hd.getUTCMinutes())} (HKT)`;
    }
  }

  function getDeadlineStatus(deadlineInput, lockAfterDeadline, nowMs) {
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    if (!deadlineInput) {
      return { state: "none", text: "無截止時間限制", canSubmit: true, isLate: false };
    }
    const d = new Date(deadlineInput);
    if (Number.isNaN(d.getTime())) {
      return { state: "none", text: "截止時間格式不明", canSubmit: true, isLate: false };
    }
    const diff = d.getTime() - now;
    if (diff > 0) {
      const totalMins = Math.ceil(diff / 60000);
      const days = Math.floor(totalMins / (60 * 24));
      const hours = Math.floor((totalMins % (60 * 24)) / 60);
      const mins = totalMins % 60;
      let text = "剩餘 ";
      if (days > 0) {
        text += `${days} 天 ${hours} 小時`;
      } else if (hours > 0) {
        text += `${hours} 小時 ${mins} 分鐘`;
      } else {
        text += `${mins} 分鐘`;
      }
      return { state: "open", text, canSubmit: true, isLate: false };
    }
    if (lockAfterDeadline) {
      return { state: "locked", text: "已截數（停止收件）", canSubmit: false, isLate: true };
    }
    return {
      state: "late",
      text: "已過截止時間，本次提交將標記為遲交",
      canSubmit: true,
      isLate: true
    };
  }

  function matchesClass(assignmentClasses, studentClass) {
    const raw = String(assignmentClasses || "").trim();
    if (!raw) return true;
    const cls = String(studentClass || "").trim().toUpperCase();
    if (!cls) return true;
    const list = raw
      .split(/[,，、;\s]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (list.length === 0) return true;
    return list.includes(cls);
  }

  function formatCountdown(ms) {
    const clamped = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(clamped / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = clamped % 60;
    const p2 = (v) => (v < 10 ? "0" + v : String(v));
    if (hours > 0) return `${p2(hours)}:${p2(mins)}:${p2(secs)}`;
    return `${p2(mins)}:${p2(secs)}`;
  }

  function getQualitySteps(initialQuality, minQuality) {
    const init = Number(initialQuality) || 0.78;
    const min = Number(minQuality) || 0.55;
    const candidates = [init, 0.7, 0.62, min];
    const out = [];
    for (const q of candidates) {
      const clamped = Math.round(Math.max(min, Math.min(0.95, q)) * 100) / 100;
      if (clamped <= init + 0.001 && !out.includes(clamped)) {
        out.push(clamped);
      }
    }
    out.sort((a, b) => b - a);
    return out.length ? out : [min];
  }

  function getCompressionPlan(initialWidth, initialQuality, minQuality, pageCount) {
    const baseW = Number(initialWidth) || 1600;
    const qSteps = getQualitySteps(initialQuality, minQuality);
    const plan = qSteps.map((q) => ({ maxWidth: baseW, quality: q }));
    // 多頁長卷（如 12–30 頁 DSE 卷一）若最低品質仍超出目標體積，自動分階微調解析度，確保合成體積合規且字跡清晰
    if ((Number(pageCount) || 0) > 10) {
      const midW = Math.min(baseW, 1440);
      const compactW = Math.min(baseW, 1240);
      const floorQ = Math.max(Number(minQuality) || 0.55, 0.56);
      if (midW < baseW) plan.push({ maxWidth: midW, quality: Math.max(floorQ, 0.62) });
      if (compactW < midW) plan.push({ maxWidth: compactW, quality: floorQ });
    }
    return plan;
  }

  function getMaxPagesLimit(rawMaxPages) {
    const n = Number(rawMaxPages);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; // 0 = 不限頁數
  }

  function estimatePdfPages(uint8) {
    if (!uint8 || !uint8.length) return null;
    try {
      let str = "";
      const chunk = 65536;
      for (let i = 0; i < uint8.length; i += chunk) {
        const slice = uint8.subarray(i, Math.min(i + chunk, uint8.length));
        str += String.fromCharCode.apply(null, slice);
      }
      const matches = str.match(/\/Type\s*\/Page\b(?!s)/g);
      return matches && matches.length > 0 ? matches.length : null;
    } catch (_err) {
      return null;
    }
  }

  function hasPdfHeader(uint8) {
    return (
      uint8 &&
      uint8.length >= 5 &&
      uint8[0] === 0x25 && // %
      uint8[1] === 0x50 && // P
      uint8[2] === 0x44 && // D
      uint8[3] === 0x46 && // F
      uint8[4] === 0x2d // -
    );
  }

  function generateSubmissionId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return (
      "sub-" +
      Date.now().toString(36) +
      "-" +
      Math.random().toString(36).slice(2, 10) +
      Math.random().toString(36).slice(2, 6)
    );
  }

  function sanitizeFilenamePart(str) {
    return String(str || "")
      .replace(/[\\/:*?"<>|\r\n\t]+/g, "")
      .replace(/\s+/g, "")
      .trim();
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isGasConfigured(url) {
    const s = String(url || "").trim();
    return Boolean(s && /^https:\/\//i.test(s) && !s.includes("PASTE_YOUR_"));
  }

  const Pure = {
    KEYS,
    DEFAULT_PROFILE,
    padSeat,
    isValidEmail,
    normalizeText,
    safeParseJSON,
    safeParseArray,
    safeReadJSON,
    safeReadArray,
    safeWriteJSON,
    formatBytes,
    formatHKT,
    getDeadlineStatus,
    matchesClass,
    formatCountdown,
    getQualitySteps,
    getCompressionPlan,
    getMaxPagesLimit,
    estimatePdfPages,
    hasPdfHeader,
    generateSubmissionId,
    sanitizeFilenamePart,
    escapeHtml,
    isGasConfigured
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = Pure;
  }

  if (typeof document === "undefined") return;

  /* ==================== 瀏覽器應用程式 ==================== */

  const CFG = global.APP_CONFIG || {};
  const FORMATS = Array.isArray(global.FORMATS_DATA) ? global.FORMATS_DATA : [];
  const params = new URLSearchParams(global.location.search || "");
  const IS_DEMO_MODE = params.get("demo") === "1";

  const $ = (id) => document.getElementById(id);

  // 全域狀態
  const state = {
    activeTab: "submit",
    profile: safeReadJSON(localStorage, CFG.PROFILE_STORAGE_KEY || "chiapp_student_profile_v1", DEFAULT_PROFILE),
    settings: safeReadJSON(localStorage, KEYS.SETTINGS, DEFAULT_SETTINGS),
    receipts: safeReadArray(localStorage, KEYS.RECEIPTS),
    assignments: [],
    usingFallback: false,
    selectedAssignmentId: "",
    filter: "scan",
    userOverrodeFilter: false,
    pages: [], // [{ id, baseBlob, width, height, rotation }]
    existingPdf: null, // { file, name, size, pageCount }
    processedCache: new Map(), // key -> { blob, url, width, height }
    insertAfterIndex: null,
    submitting: false,
    submissionId: "",
    lightboxIndex: -1,
    cameraStream: null,
    swRegistration: null,
    hadControllerAtStart: Boolean(navigator.serviceWorker && navigator.serviceWorker.controller),
    timer: safeReadJSON(localStorage, KEYS.TIMER_STATE, DEFAULT_TIMER),
    timerInterval: null,
    audioCtx: null,
    wakeLock: null,
    cachedClasses: safeReadArray(localStorage, KEYS.CLASSES_CACHE),
    formatCategory: "全部",
    formatQuery: "",
    deferredInstallPrompt: null,
    toastTimer: null
  };

  function showToast(msg, durationMs) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.classList.add("hidden");
    }, durationMs || 2600);
  }

  function resetSubmissionId() {
    state.submissionId = "";
  }

  function getSelectedAssignment() {
    return state.assignments.find((a) => String(a.id) === String(state.selectedAssignmentId)) || null;
  }

  function getActiveImageConfig() {
    const a = getSelectedAssignment();
    const isReading = a && a.type === "卷一閱讀";
    return {
      isReading: Boolean(isReading),
      maxWidth: isReading ? CFG.READING_MAX_IMAGE_WIDTH || 1800 : CFG.MAX_IMAGE_WIDTH || 1600,
      quality: isReading ? CFG.READING_JPEG_QUALITY || 0.82 : CFG.JPEG_QUALITY || 0.78
    };
  }

  /* -------------------- 導航切換 -------------------- */

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      const match = panel.id === "tab-" + tabName;
      panel.hidden = !match;
      panel.classList.toggle("active", match);
    });
    document.querySelectorAll(".nav-item").forEach((btn) => {
      const match = btn.dataset.tab === tabName;
      btn.classList.toggle("active", match);
      btn.setAttribute("aria-selected", match ? "true" : "false");
    });
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  /* -------------------- 學生個人資料 -------------------- */

  function isProfileComplete(p) {
    if (!p) return false;
    const seat = parseInt(p.seatNumber, 10);
    return Boolean(
      p.className &&
        Number.isFinite(seat) &&
        seat >= (CFG.SEAT_MIN || 1) &&
        seat <= (CFG.SEAT_MAX || 45) &&
        normalizeText(p.studentName)
    );
  }

  function populateClassOptions(dynamicClasses) {
    const sel = $("input-class");
    let unsavedClass = "";
    try {
      const unsaved = safeParseJSON(sessionStorage.getItem(KEYS.PROFILE_UNSAVED), null);
      if (unsaved && unsaved.className) unsavedClass = String(unsaved.className).trim().toUpperCase();
    } catch (_err) {}
    const prevValue =
      String(sel.value || "").trim().toUpperCase() ||
      unsavedClass ||
      String((state.profile && state.profile.className) || "").trim().toUpperCase();
    const list =
      Array.isArray(dynamicClasses) && dynamicClasses.length > 0
        ? dynamicClasses
        : Array.isArray(state.cachedClasses) && state.cachedClasses.length > 0
          ? state.cachedClasses
          : CFG.CLASS_OPTIONS || ["4D", "5A"];

    const normalized = [];
    list.forEach((c) => {
      const s = String(c || "").trim().toUpperCase();
      if (s && !normalized.includes(s)) normalized.push(s);
    });
    if (prevValue && !normalized.includes(prevValue)) {
      normalized.push(prevValue);
    }
    normalized.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

    sel.innerHTML = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "請選擇班別";
    sel.appendChild(placeholder);
    normalized.forEach((cls) => {
      const opt = document.createElement("option");
      opt.value = cls;
      opt.textContent = cls;
      sel.appendChild(opt);
    });
    if (prevValue) sel.value = prevValue;
  }

  function saveUnsavedProfileDraft() {
    try {
      sessionStorage.setItem(
        KEYS.PROFILE_UNSAVED,
        JSON.stringify({
          className: $("input-class").value,
          seatNumber: $("input-seat").value,
          studentName: $("input-name").value,
          email: $("input-email").value,
          emailConfirm: $("input-email-confirm").value
        })
      );
    } catch (_err) {}
  }

  function clearUnsavedProfileDraft() {
    try {
      sessionStorage.removeItem(KEYS.PROFILE_UNSAVED);
    } catch (_err) {}
  }

  function updateEmailConfirmVisibility() {
    const savedEmail = String(state.profile.email || "").trim().toLowerCase();
    const currentEmail = String($("input-email").value || "").trim().toLowerCase();
    const needsConfirm = Boolean(savedEmail && currentEmail && currentEmail !== savedEmail);
    $("field-email-confirm").classList.toggle("hidden", !needsConfirm);
    if (!needsConfirm) $("input-email-confirm").value = "";
  }

  function renderProfile(editMode) {
    const complete = isProfileComplete(state.profile);
    const editing = editMode || !complete;

    $("profile-summary").classList.toggle("hidden", editing);
    $("btn-edit-profile").classList.toggle("hidden", editing);
    $("btn-clear-profile").classList.toggle("hidden", editing);
    $("profile-form").classList.toggle("hidden", !editing);
    $("btn-cancel-profile").classList.toggle("hidden", !complete);
    $("profile-error").classList.add("hidden");

    if (!editing) {
      $("profile-summary-main").textContent = `${state.profile.className}  ${padSeat(state.profile.seatNumber)}  ${state.profile.studentName}`;
      const summaryEmail = $("profile-summary-email");
      summaryEmail.textContent = state.profile.email || "";
      summaryEmail.classList.toggle("hidden", !state.profile.email);
    } else {
      let unsaved = null;
      try {
        unsaved = safeParseJSON(sessionStorage.getItem(KEYS.PROFILE_UNSAVED), null);
      } catch (_err) {}
      const src = unsaved || state.profile;
      $("input-class").value = src.className || "";
      $("input-seat").value = src.seatNumber || "";
      $("input-name").value = src.studentName || "";
      $("input-email").value = src.email || "";
      $("input-email-confirm").value = (unsaved && unsaved.emailConfirm) || "";
      updateEmailConfirmVisibility();
    }
  }

  function clearSavedProfile() {
    if (!window.confirm("確定要清除已儲存的學生資料嗎？清除後需重新輸入班別、學號及姓名。")) return;
    try {
      localStorage.removeItem(CFG.PROFILE_STORAGE_KEY || "chiapp_student_profile_v1");
    } catch (_err) {}
    clearUnsavedProfileDraft();
    state.profile = Object.assign({}, DEFAULT_PROFILE);
    renderProfile(true);
    renderAssignmentOptions();
    updateSubmitButton();
    showToast("已清除學生資料，請重新輸入");
  }

  function validateAndSaveProfile(silent) {
    const className = $("input-class").value.trim();
    const seatRaw = $("input-seat").value.trim();
    const seatNum = parseInt(seatRaw, 10);
    const studentName = normalizeText($("input-name").value);
    const email = $("input-email").value.trim();
    const emailConfirm = $("input-email-confirm").value.trim();
    const errEl = $("profile-error");

    const showErr = (msg) => {
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
      return false;
    };

    if (!className) return showErr("請選擇班別。");
    const minSeat = CFG.SEAT_MIN || 1;
    const maxSeat = CFG.SEAT_MAX || 45;
    if (!Number.isFinite(seatNum) || String(seatNum) !== String(parseInt(seatRaw, 10)) || seatNum < minSeat || seatNum > maxSeat) {
      return showErr(`請輸入有效學號（${minSeat}–${maxSeat}）。`);
    }
    if (!studentName) return showErr("請輸入姓名。");
    if (email && !isValidEmail(email)) return showErr("請輸入有效的電郵地址（例如 student@example.com），或留空。");

    const savedEmail = String(state.profile.email || "").trim().toLowerCase();
    if (savedEmail && email && email.toLowerCase() !== savedEmail) {
      if (emailConfirm.toLowerCase() !== email.toLowerCase()) {
        $("field-email-confirm").classList.remove("hidden");
        return showErr("兩次輸入的新電郵地址不一致，請再核對。");
      }
    }

    errEl.classList.add("hidden");
    const prevClass = state.profile.className;
    state.profile = {
      className,
      seatNumber: String(seatNum),
      studentName,
      email,
      updatedAt: new Date().toISOString()
    };
    safeWriteJSON(localStorage, CFG.PROFILE_STORAGE_KEY || "chiapp_student_profile_v1", state.profile);
    clearUnsavedProfileDraft();
    renderProfile(false);
    if (prevClass !== className) {
      renderAssignmentOptions();
    }
    updateSubmitButton();
    if (!silent) showToast("已儲存個人資料");
    return true;
  }

  /* -------------------- 動態功課清單 -------------------- */

  async function loadAssignments(isManual) {
    const sel = $("assignment-select");
    const banner = $("assignment-banner");
    banner.classList.add("hidden");
    sel.disabled = true;
    sel.innerHTML = '<option value="">正在載入功課清單…</option>';

    const configured = isGasConfigured(CFG.GAS_WEB_APP_URL);
    if (!configured || IS_DEMO_MODE) {
      state.assignments = (CFG.FALLBACK_ASSIGNMENTS || []).map((a) => Object.assign({}, a));
      state.usingFallback = true;
      banner.className = "inline-alert " + (IS_DEMO_MODE ? "inline-alert-info" : "inline-alert-warn");
      banner.textContent = IS_DEMO_MODE
        ? "目前為示範模式（?demo=1）：使用範例功課，提交只會在本機模擬，不會上傳至伺服器。"
        : "尚未連線老師的收件後端（目前顯示示範資料，無法提交）。請聯絡老師完成設定，或按「重新載入」。";
      banner.classList.remove("hidden");
      sel.disabled = false;
      renderAssignmentOptions();
      return;
    }

    try {
      const sep = CFG.GAS_WEB_APP_URL.includes("?") ? "&" : "?";
      const url = `${CFG.GAS_WEB_APP_URL}${sep}action=list&_t=${Date.now()}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(url, { method: "GET", cache: "no-store", signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (!data || data.ok === false || !Array.isArray(data.assignments)) {
        throw new Error((data && data.error) || "資料格式錯誤");
      }
      if (Array.isArray(data.classes) && data.classes.length > 0) {
        state.cachedClasses = data.classes.slice();
        safeWriteJSON(localStorage, KEYS.CLASSES_CACHE, state.cachedClasses);
        populateClassOptions(state.cachedClasses);
      }
      state.assignments = data.assignments.slice().sort((a, b) => {
        const ta = a.deadline ? new Date(a.deadline).getTime() : Infinity;
        const tb = b.deadline ? new Date(b.deadline).getTime() : Infinity;
        return ta - tb;
      });
      state.usingFallback = false;
      if (isManual) showToast("已更新功課清單");
    } catch (_err) {
      state.assignments = (CFG.FALLBACK_ASSIGNMENTS || []).map((a) => Object.assign({}, a));
      state.usingFallback = true;
      banner.className = "inline-alert inline-alert-warn";
      banner.textContent = "未能連線載入功課清單（請檢查網絡連線），目前顯示示範資料。請按「重新載入」再試。";
      banner.classList.remove("hidden");
    } finally {
      sel.disabled = false;
      renderAssignmentOptions();
    }
  }

  function hasLocalReceipt(assignmentId) {
    return state.receipts.some((r) => String(r.assignmentId) === String(assignmentId));
  }

  function getActiveClassFilter() {
    const form = $("profile-form");
    const classSel = $("input-class");
    if (form && !form.classList.contains("hidden") && classSel) {
      return String(classSel.value || "").trim().toUpperCase();
    }
    return String((state.profile && state.profile.className) || "").trim().toUpperCase();
  }

  function renderAssignmentOptions() {
    const sel = $("assignment-select");
    const studentClass = getActiveClassFilter();
    const prev = state.selectedAssignmentId;

    sel.innerHTML = "";
    if (!studentClass) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "請先選擇班別…";
      sel.appendChild(opt);
      sel.disabled = true;
      state.selectedAssignmentId = "";
      renderAssignmentMeta();
      return;
    }

    sel.disabled = false;
    const filtered = state.assignments.filter((a) => matchesClass(a.classes, studentClass));

    if (filtered.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = `${studentClass} 班目前沒有開放中的功課`;
      sel.appendChild(opt);
      state.selectedAssignmentId = "";
      renderAssignmentMeta();
      return;
    }

    const first = document.createElement("option");
    first.value = "";
    first.textContent = "請選擇要提交的功課…";
    sel.appendChild(first);

    filtered.forEach((a) => {
      const opt = document.createElement("option");
      opt.value = a.id;
      const doneMark = hasLocalReceipt(a.id) ? " ✓已交" : "";
      const dl = a.deadline ? ` ｜ 截止 ${formatHKT(a.deadline).replace(" (HKT)", "")}` : "";
      opt.textContent = `[${a.type || "功課"}] ${a.title}${dl}${doneMark}`;
      sel.appendChild(opt);
    });

    if (prev && filtered.some((a) => String(a.id) === String(prev))) {
      sel.value = prev;
      state.selectedAssignmentId = prev;
    } else if (filtered.length === 1) {
      sel.value = filtered[0].id;
      state.selectedAssignmentId = filtered[0].id;
      onAssignmentChanged(false);
      return;
    } else {
      state.selectedAssignmentId = "";
    }
    renderAssignmentMeta();
  }

  function onAssignmentChanged(manual) {
    resetSubmissionId();
    state.userOverrodeFilter = false;
    const a = getSelectedAssignment();
    const isReading = a && a.type === "卷一閱讀";
    const targetFilter = isReading ? "color" : "scan";
    if (state.filter !== targetFilter) {
      state.filter = targetFilter;
      clearProcessedCache();
      renderFilterUI();
      if (state.pages.length > 0) renderPages();
      if (manual && isReading) showToast("已自動切換為「彩色原圖」（卷一閱讀建議）");
    } else {
      renderFilterUI();
      if (state.pages.length > 0) {
        clearProcessedCache();
        renderPages();
      }
    }
    renderAssignmentMeta();
    updateSubmitButton();
  }

  function renderAssignmentMeta() {
    const a = getSelectedAssignment();
    const metaEl = $("assignment-meta");
    const readingHint = $("reading-hint");

    if (!a) {
      metaEl.classList.add("hidden");
      readingHint.classList.add("hidden");
      updateSubmitButton();
      return;
    }

    metaEl.classList.remove("hidden");
    readingHint.classList.toggle("hidden", a.type !== "卷一閱讀");

    const pills = [];
    pills.push(`<span class="badge badge-primary">${escapeHtml(a.type || "功課")}</span>`);
    if (a.classes) {
      pills.push(`<span class="badge badge-muted">適用：${escapeHtml(a.classes)}</span>`);
    }
    if (hasLocalReceipt(a.id)) {
      pills.push('<span class="badge badge-ok">已交 ✓</span>');
    }
    if (a.isDemo) {
      pills.push('<span class="badge badge-warn">示範</span>');
    }
    $("assignment-pills").innerHTML = pills.join("");

    $("assignment-deadline").textContent = a.deadline
      ? "截止時間：" + formatHKT(a.deadline)
      : "截止時間：未設定";

    const st = getDeadlineStatus(a.deadline, Boolean(a.lockAfterDeadline));
    const cdEl = $("assignment-countdown");
    cdEl.textContent = st.text;
    cdEl.className = "meta-countdown " + (st.state === "locked" ? "is-locked" : st.state === "late" ? "is-late" : "is-ok");

    const noteEl = $("assignment-note");
    if (a.note) {
      noteEl.textContent = "老師備註：" + a.note;
      noteEl.classList.remove("hidden");
    } else {
      noteEl.classList.add("hidden");
    }
    updateSubmitButton();
  }

  /* -------------------- IndexedDB 拍照草稿暫存 -------------------- */

  const DraftStore = (function () {
    const DB_NAME = "chiapp_drafts";
    const STORE_NAME = "pages";
    const DB_VERSION = 1;
    let dbPromise = null;

    function open() {
      if (dbPromise) return dbPromise;
      if (!("indexedDB" in global)) return Promise.resolve(null);
      dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME, { keyPath: "id" });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (_err) {
          resolve(null);
        }
      });
      return dbPromise;
    }

    async function loadAll() {
      const db = await open();
      if (!db) return [];
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readonly");
          const req = tx.objectStore(STORE_NAME).getAll();
          req.onsuccess = () => {
            const items = Array.isArray(req.result) ? req.result : [];
            items.sort((a, b) => (a.order || 0) - (b.order || 0));
            resolve(items);
          };
          req.onerror = () => resolve([]);
        } catch (_err) {
          resolve([]);
        }
      });
    }

    async function saveAll(pages) {
      const db = await open();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          store.clear();
          pages.forEach((p, idx) => {
            store.put({
              id: p.id,
              order: idx,
              baseBlob: p.baseBlob,
              width: p.width,
              height: p.height,
              rotation: p.rotation || 0
            });
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch (_err) {
          resolve();
        }
      });
    }

    async function clear() {
      const db = await open();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch (_err) {
          resolve();
        }
      });
    }

    return { loadAll, saveAll, clear };
  })();

  /* -------------------- 圖片處理與濾鏡（防 iOS 記憶體爆滿） -------------------- */

  function setProcessing(visible, text) {
    $("processing-indicator").classList.toggle("hidden", !visible);
    if (text) $("processing-text").textContent = text;
  }

  function clearProcessedCache() {
    state.processedCache.forEach((entry) => {
      if (entry && entry.url) URL.revokeObjectURL(entry.url);
    });
    state.processedCache.clear();
  }

  async function decodeImage(blob) {
    if (typeof createImageBitmap === "function") {
      try {
        const bmp = await createImageBitmap(blob);
        return {
          source: bmp,
          width: bmp.width,
          height: bmp.height,
          close: () => {
            try { bmp.close(); } catch (_err) {}
          }
        };
      } catch (_err) {
        // fallback below
      }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        resolve({
          source: img,
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
          close: () => URL.revokeObjectURL(url)
        });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("無法讀取圖片"));
      };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("圖片壓縮失敗"));
        },
        "image/jpeg",
        quality
      );
    });
  }

  function computeTargetSize(w, h, maxShortSide) {
    const shortSide = Math.min(w, h);
    const longSide = Math.max(w, h);
    const maxLongSide = Math.round(maxShortSide * 1.65);
    let scale = 1;
    if (shortSide > maxShortSide) scale = Math.min(scale, maxShortSide / shortSide);
    if (longSide > maxLongSide) scale = Math.min(scale, maxLongSide / longSide);
    return {
      width: Math.max(1, Math.round(w * scale)),
      height: Math.max(1, Math.round(h * scale))
    };
  }

  async function ingestImageFile(file) {
    const decoded = await decodeImage(file);
    const canvas = document.createElement("canvas");
    try {
      const baseMax = Math.max(CFG.MAX_IMAGE_WIDTH || 1600, CFG.READING_MAX_IMAGE_WIDTH || 1800);
      const { width, height } = computeTargetSize(decoded.width, decoded.height, baseMax);
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: false });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(decoded.source, 0, 0, width, height);
      const baseBlob = await canvasToBlob(canvas, 0.92);
      return {
        id: "p-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7),
        baseBlob,
        width,
        height,
        rotation: 0
      };
    } finally {
      decoded.close();
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  function applyScanFilter(ctx, width, height) {
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;
    const len = data.length;
    const totalPixels = width * height;
    const hist = new Uint32Array(256);

    for (let i = 0; i < len; i += 4) {
      const gray = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) | 0;
      data[i] = data[i + 1] = data[i + 2] = gray;
      hist[gray]++;
    }

    const lowTarget = totalPixels * 0.05;
    const highTarget = totalPixels * 0.92;
    let acc = 0;
    let p5 = 0;
    let p92 = 255;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= lowTarget) {
        p5 = i;
        break;
      }
    }
    acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= highTarget) {
        p92 = i;
        break;
      }
    }

    const span = Math.max(24, p92 - p5);
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      let norm = (i - p5) / span;
      if (norm < 0) norm = 0;
      if (norm > 1) norm = 1;
      lut[i] = Math.round(Math.pow(norm, 1.05) * 255);
    }

    for (let i = 0; i < len; i += 4) {
      const v = lut[data[i]];
      data[i] = data[i + 1] = data[i + 2] = v;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  async function renderProcessedPage(page, filter, maxWidth, quality) {
    const rot = ((page.rotation || 0) % 360 + 360) % 360;
    const key = `${page.id}|${rot}|${filter}|${maxWidth}|${quality}`;
    if (state.processedCache.has(key)) return state.processedCache.get(key);

    const decoded = await decodeImage(page.baseBlob);
    const canvas = document.createElement("canvas");
    try {
      const scaled = computeTargetSize(decoded.width, decoded.height, maxWidth);
      const swap = rot === 90 || rot === 270;
      canvas.width = swap ? scaled.height : scaled.width;
      canvas.height = swap ? scaled.width : scaled.height;

      const ctx = canvas.getContext("2d", { willReadFrequently: filter === "scan" });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(decoded.source, -scaled.width / 2, -scaled.height / 2, scaled.width, scaled.height);
      ctx.restore();

      if (filter === "scan") {
        applyScanFilter(ctx, canvas.width, canvas.height);
      }

      const blob = await canvasToBlob(canvas, quality);
      const entry = {
        blob,
        url: URL.createObjectURL(blob),
        width: canvas.width,
        height: canvas.height
      };
      state.processedCache.set(key, entry);
      return entry;
    } finally {
      decoded.close();
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  /* -------------------- 檔案加入與互斥 -------------------- */

  function clearExistingPdf() {
    state.existingPdf = null;
    $("input-pdf").value = "";
    $("pdf-area").classList.add("hidden");
  }

  async function clearAllPhotos() {
    state.pages = [];
    clearProcessedCache();
    $("photos-area").classList.add("hidden");
    $("pages-grid").innerHTML = "";
    $("draft-banner").classList.add("hidden");
    await DraftStore.clear();
  }

  function ensurePhotoMode() {
    if (!state.existingPdf) return true;
    const ok = window.confirm("加入相片將會清除目前已選擇的 PDF 檔案，確定繼續嗎？");
    if (ok) {
      clearExistingPdf();
      resetSubmissionId();
    }
    return ok;
  }

  async function addImageFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
    if (files.length === 0) return;

    const maxPages = getMaxPagesLimit(CFG.MAX_PAGES);
    let toProcess = files;
    if (maxPages > 0) {
      const remaining = maxPages - state.pages.length;
      if (remaining <= 0) {
        showToast(`最多只可加入 ${maxPages} 頁相片`);
        state.insertAfterIndex = null;
        return;
      }
      toProcess = files.slice(0, remaining);
      if (files.length > remaining) {
        showToast(`已達上限 ${maxPages} 頁，只會加入前 ${remaining} 張`);
      }
    }

    $("draft-banner").classList.add("hidden");
    $("submit-error").classList.add("hidden");
    $("receipt-card").classList.add("hidden");
    resetSubmissionId();

    const newPages = [];
    try {
      for (let i = 0; i < toProcess.length; i++) {
        setProcessing(true, `正在處理相片（${i + 1}/${toProcess.length}）…`);
        const page = await ingestImageFile(toProcess[i]);
        newPages.push(page);
      }
      if (
        typeof state.insertAfterIndex === "number" &&
        state.insertAfterIndex >= 0 &&
        state.insertAfterIndex < state.pages.length
      ) {
        state.pages.splice(state.insertAfterIndex + 1, 0, ...newPages);
      } else {
        state.pages.push(...newPages);
      }
      state.insertAfterIndex = null;
      await DraftStore.saveAll(state.pages);
      await renderPages();
    } catch (err) {
      showToast("部分相片無法讀取：" + (err.message || "請重試"));
    } finally {
      setProcessing(false);
      updateSubmitButton();
    }
  }

  async function handlePdfSelected(file) {
    if (!file) return;
    if (state.pages.length > 0) {
      const ok = window.confirm("選擇 PDF 將會清除目前已加入的相片，確定繼續嗎？");
      if (!ok) {
        $("input-pdf").value = "";
        return;
      }
      await clearAllPhotos();
    }

    const hardMaxMb = CFG.HARD_MAX_PDF_MB || 16;
    const hardMaxBytes = hardMaxMb * 1024 * 1024;
    if (file.size > hardMaxBytes) {
      showToast(`PDF 檔案過大（${formatBytes(file.size)}），上限為 ${hardMaxMb} MB`);
      $("input-pdf").value = "";
      return;
    }

    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (!hasPdfHeader(bytes)) {
        showToast("所選檔案並非有效的 PDF 檔案");
        $("input-pdf").value = "";
        return;
      }
      const pageCount = estimatePdfPages(bytes);
      state.existingPdf = {
        file,
        name: file.name,
        size: file.size,
        pageCount
      };
      resetSubmissionId();
      $("receipt-card").classList.add("hidden");
      $("submit-error").classList.add("hidden");
      $("pdf-file-name").textContent = file.name;
      const pagesText = pageCount ? `約 ${pageCount} 頁` : "頁數未知";
      $("pdf-file-meta").textContent = `${pagesText} · ${formatBytes(file.size)}`;
      $("pdf-area").classList.remove("hidden");
      updateSubmitButton();
    } catch (_err) {
      showToast("無法讀取 PDF 檔案，請重試");
      $("input-pdf").value = "";
    }
  }

  /* -------------------- 頁面縮圖預覽與管理 -------------------- */

  function renderFilterUI() {
    $("filter-scan").classList.toggle("active", state.filter === "scan");
    $("filter-color").classList.toggle("active", state.filter === "color");
    const cfg = getActiveImageConfig();
    $("filter-hint").textContent =
      state.filter === "scan"
        ? "清晰掃描：減淡紙面灰影並加強字跡對比，適合一般作文。"
        : cfg.isReading
          ? "彩色原圖（卷一閱讀預設，較高解像度）：避免沖淡鉛筆、MC 圓圈或刪改痕跡。"
          : "彩色原圖：保留原本色彩，僅作縮放與輕度壓縮。";
  }

  async function renderPages() {
    const area = $("photos-area");
    const grid = $("pages-grid");
    if (state.pages.length === 0) {
      area.classList.add("hidden");
      grid.innerHTML = "";
      updateSubmitButton();
      return;
    }

    area.classList.remove("hidden");
    renderFilterUI();
    grid.innerHTML = "";

    const cfg = getActiveImageConfig();
    let totalBytes = 0;

    for (let i = 0; i < state.pages.length; i++) {
      const page = state.pages[i];
      const entry = await renderProcessedPage(page, state.filter, cfg.maxWidth, cfg.quality);
      totalBytes += entry.blob.size;

      const isLandscape = entry.width > entry.height * 1.05;
      const card = document.createElement("div");
      card.className = "page-card";
      card.innerHTML = `
        <div class="page-card-head">
          <span>第 ${i + 1} 頁${isLandscape ? " · 橫向（可轉正）" : ""}</span>
          <span>${formatBytes(entry.blob.size)}</span>
        </div>
        <button type="button" class="page-thumb-btn" data-action="zoom" data-index="${i}" aria-label="放大檢視第 ${i + 1} 頁">
          <img src="${entry.url}" alt="第 ${i + 1} 頁預覽" loading="lazy">
        </button>
        <div class="page-tools">
          <button type="button" class="page-tool-btn" data-action="rotL" data-index="${i}">↶ 左轉</button>
          <button type="button" class="page-tool-btn" data-action="rotR" data-index="${i}">↷ 右轉</button>
          <button type="button" class="page-tool-btn" data-action="insert" data-index="${i}">＋補拍</button>
          <button type="button" class="page-tool-btn" data-action="prev" data-index="${i}" ${i === 0 ? "disabled" : ""}>← 前移</button>
          <button type="button" class="page-tool-btn" data-action="next" data-index="${i}" ${i === state.pages.length - 1 ? "disabled" : ""}>後移 →</button>
          <button type="button" class="page-tool-btn is-delete" data-action="del" data-index="${i}">刪除</button>
        </div>
      `;
      grid.appendChild(card);
    }

    const estPdfBytes = Math.round(totalBytes * 1.04 + 4096);
    const estMb = estPdfBytes / (1024 * 1024);
    const baseTargetMb = CFG.TARGET_MAX_PDF_MB || 5;
    const hardMb = CFG.HARD_MAX_PDF_MB || 16;
    const targetMb = Math.min(8.5, Math.max(baseTargetMb, state.pages.length * 0.35));
    const maxPages = getMaxPagesLimit(CFG.MAX_PAGES);

    const sumEl = $("size-summary");
    const sizeLabel = estMb < 0.1 ? formatBytes(estPdfBytes) : `${estMb.toFixed(1)} MB`;
    const pageLimitNote = maxPages > 0 ? `（上限 ${maxPages} 頁）` : "";
    sumEl.textContent = `共 ${state.pages.length} 頁${pageLimitNote} · 預計檔案大小：${sizeLabel}`;
    sumEl.className = "size-summary";
    if (estMb > hardMb) {
      sumEl.classList.add("is-danger");
      sumEl.textContent += "（偏大，提交時將自動壓縮）";
    } else if (estMb > targetMb) {
      sumEl.classList.add("is-warn");
      sumEl.textContent += "（提交時將自動壓縮至更輕量）";
    }

    $("btn-add-next-page").disabled = maxPages > 0 ? state.pages.length >= maxPages : false;
    updateSubmitButton();
  }

  async function handlePageAction(action, idx) {
    if (idx < 0 || idx >= state.pages.length) return;
    resetSubmissionId();
    if (action === "rotL") {
      state.pages[idx].rotation = (state.pages[idx].rotation - 90 + 360) % 360;
    } else if (action === "rotR") {
      state.pages[idx].rotation = (state.pages[idx].rotation + 90) % 360;
    } else if (action === "prev" && idx > 0) {
      const tmp = state.pages[idx - 1];
      state.pages[idx - 1] = state.pages[idx];
      state.pages[idx] = tmp;
    } else if (action === "next" && idx < state.pages.length - 1) {
      const tmp = state.pages[idx + 1];
      state.pages[idx + 1] = state.pages[idx];
      state.pages[idx] = tmp;
    } else if (action === "del") {
      state.pages.splice(idx, 1);
      if (state.pages.length === 0) {
        clearProcessedCache();
        $("draft-banner").classList.add("hidden");
      }
    } else if (action === "insert") {
      state.insertAfterIndex = idx;
      $("input-native-camera").click();
      return;
    } else if (action === "zoom") {
      await openLightbox(idx);
      return;
    }
    await DraftStore.saveAll(state.pages);
    await renderPages();
  }

  /* -------------------- 燈箱放大檢視 -------------------- */

  async function openLightbox(idx) {
    if (idx < 0 || idx >= state.pages.length) return;
    state.lightboxIndex = idx;
    const cfg = getActiveImageConfig();
    const entry = await renderProcessedPage(state.pages[idx], state.filter, cfg.maxWidth, cfg.quality);
    $("lightbox-img").src = entry.url;
    $("lightbox-caption").textContent = `第 ${idx + 1} 頁 ／ 共 ${state.pages.length} 頁`;
    $("btn-lightbox-prev").disabled = idx === 0;
    $("btn-lightbox-next").disabled = idx === state.pages.length - 1;
    $("lightbox").classList.remove("hidden");
  }

  function closeLightbox() {
    $("lightbox").classList.add("hidden");
    state.lightboxIndex = -1;
  }

  /* -------------------- 對齊框相機（getUserMedia） -------------------- */

  async function openFrameCamera() {
    if (!ensurePhotoMode()) return;
    const maxPages = getMaxPagesLimit(CFG.MAX_PAGES);
    if (maxPages > 0 && state.pages.length >= maxPages) {
      showToast(`最多只可加入 ${maxPages} 頁相片`);
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      showToast("此瀏覽器不支援對齊框取景器，已改用原生相機");
      $("input-native-camera").click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 4096 },
          height: { ideal: 4096 }
        },
        audio: false
      });
      state.cameraStream = stream;
      const video = $("camera-video");
      video.srcObject = stream;
      await video.play();
      $("camera-mode-label").textContent =
        typeof state.insertAfterIndex === "number"
          ? `補拍（插在第 ${state.insertAfterIndex + 1} 頁後）`
          : `對齊框模式（第 ${state.pages.length + 1} 頁）`;
      $("camera-overlay").classList.remove("hidden");
    } catch (_err) {
      showToast("未能開啟相機權限，已切換為原生相機");
      $("input-native-camera").click();
    }
  }

  function closeFrameCamera() {
    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach((t) => t.stop());
      state.cameraStream = null;
    }
    const video = $("camera-video");
    video.srcObject = null;
    $("camera-overlay").classList.add("hidden");
  }

  async function captureFramePhoto() {
    const video = $("camera-video");
    if (!video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await canvasToBlob(canvas, 0.9);
    canvas.width = 0;
    canvas.height = 0;
    closeFrameCamera();
    await addImageFiles([blob]);
  }

  /* -------------------- PDF 合成與上傳 -------------------- */

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("讀取檔案失敗"));
      reader.readAsDataURL(blob);
    });
  }

  function blobToBase64(blob) {
    return blobToDataUrl(blob).then((dataUrl) => {
      const comma = String(dataUrl).indexOf(",");
      return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    });
  }

  async function buildPdfFromPages(onProgress) {
    if (!global.jspdf || !global.jspdf.jsPDF) {
      throw new Error("PDF 合成元件尚未載入完成，請稍候再試或重新整理頁面。");
    }
    const { jsPDF } = global.jspdf;
    const cfg = getActiveImageConfig();
    const plan = getCompressionPlan(
      cfg.maxWidth,
      cfg.quality,
      CFG.MIN_JPEG_QUALITY || 0.55,
      state.pages.length
    );
    const baseTargetMb = CFG.TARGET_MAX_PDF_MB || 5;
    const effectiveTargetMb = Math.min(8.5, Math.max(baseTargetMb, state.pages.length * 0.35));
    const targetBytes = Math.round(effectiveTargetMb * 1024 * 1024);
    const hardMaxMb = CFG.HARD_MAX_PDF_MB || 16;
    const hardBytes = hardMaxMb * 1024 * 1024;

    let finalBlob = null;
    for (let s = 0; s < plan.length; s++) {
      const { maxWidth, quality } = plan[s];
      if (s > 0 && onProgress) {
        onProgress(
          `1/2 頁數較多，正在自動優化體積（${maxWidth}px · 品質 ${Math.round(quality * 100)}%）…`
        );
      }
      const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
        compress: true
      });
      const pageW = 210;
      const pageH = 297;
      const margin = 3;
      const maxW = pageW - margin * 2;
      const maxH = pageH - margin * 2;

      for (let i = 0; i < state.pages.length; i++) {
        if (i > 0) doc.addPage("a4", "portrait");
        const entry = await renderProcessedPage(state.pages[i], state.filter, maxWidth, quality);
        const jpegBytes = new Uint8Array(await entry.blob.arrayBuffer());
        const ratio = Math.min(maxW / entry.width, maxH / entry.height);
        const drawW = entry.width * ratio;
        const drawH = entry.height * ratio;
        const x = (pageW - drawW) / 2;
        const y = (pageH - drawH) / 2;
        doc.addImage(jpegBytes, "JPEG", x, y, drawW, drawH, undefined, "FAST");
      }

      const blob = doc.output("blob");
      finalBlob = blob;
      if (blob.size <= targetBytes) break;
    }

    if (!finalBlob || finalBlob.size > hardBytes) {
      const sizeStr = finalBlob ? formatBytes(finalBlob.size) : "過大";
      throw new Error(
        `合成後的 PDF 體積為 ${sizeStr}，超過單檔上限 ${hardMaxMb} MB。建議切換為「清晰掃描」模式後再提交。`
      );
    }
    return finalBlob;
  }

  function updateSubmitButton() {
    const btn = $("btn-submit");
    if (state.submitting) {
      btn.disabled = true;
      return;
    }
    const a = getSelectedAssignment();
    const hasFile = state.pages.length > 0 || Boolean(state.existingPdf);
    const dl = a ? getDeadlineStatus(a.deadline, Boolean(a.lockAfterDeadline)) : { canSubmit: false };
    const blockedByDemo = Boolean(a && a.isDemo && !IS_DEMO_MODE);

    btn.disabled = !(a && hasFile && dl.canSubmit && !blockedByDemo);

    if (a && !dl.canSubmit) {
      btn.textContent = "已截數";
    } else if (blockedByDemo) {
      btn.textContent = "示範功課無法提交";
    } else {
      btn.textContent = "提交功課";
    }
  }

  function renderReceiptCard(receipt) {
    const details = $("receipt-details");
    const rows = [
      ["功課名稱", receipt.assignmentTitle || receipt.assignmentId],
      ["學生資料", `${receipt.className} ${padSeat(receipt.seatNumber)} ${receipt.studentName}`],
      ["儲存檔名", receipt.fileName],
      ["版本", receipt.version || "v1"],
      ["提交時間", receipt.submittedAt],
      ["狀態", receipt.punctuality || "準時"]
    ];
    details.innerHTML = rows
      .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`)
      .join("");
    $("receipt-extra-note").textContent = receipt.isDemo
      ? "註：此為本機示範收據（?demo=1），實際檔案並未上傳。"
      : receipt.duplicate
        ? "註：系統偵測到相同提交編號，已回傳原有收據，未重複建立檔案。"
        : "建議截圖保留，或隨時於下方「我的交卷紀錄」查閱。";
    $("receipt-card").classList.remove("hidden");
  }

  function renderReceiptsHistory() {
    const list = $("receipts-list");
    $("receipts-count").textContent = String(state.receipts.length);
    if (state.receipts.length === 0) {
      list.innerHTML = '<p class="field-hint">暫時未有交卷紀錄。</p>';
      return;
    }
    list.innerHTML = state.receipts
      .map((r) => {
        const badgeCls = r.punctuality === "遲交" ? "badge-warn" : "badge-ok";
        return `
          <div class="receipt-item">
            <div class="receipt-item-top">
              <span>${escapeHtml(r.assignmentTitle || r.assignmentId)}</span>
              <span class="badge ${badgeCls}">${escapeHtml(r.punctuality || "準時")} · ${escapeHtml(r.version || "v1")}</span>
            </div>
            <div class="receipt-item-sub">${escapeHtml(r.fileName)}</div>
            <div class="receipt-item-sub">${escapeHtml(r.submittedAt)}${r.isDemo ? "（示範）" : ""}</div>
          </div>
        `;
      })
      .join("");
  }

  async function handleSubmit() {
    if (state.submitting) return;
    const errEl = $("submit-error");
    const statusEl = $("submit-status");
    errEl.classList.add("hidden");

    // 若個人資料表單正在開啟，先驗證並自動儲存
    if (!$("profile-form").classList.contains("hidden") || !isProfileComplete(state.profile)) {
      if (!validateAndSaveProfile(true)) {
        $("profile-card").scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
    }

    const a = getSelectedAssignment();
    if (!a) {
      errEl.textContent = "請先選擇功課。";
      errEl.classList.remove("hidden");
      return;
    }
    if (a.isDemo && !IS_DEMO_MODE) {
      errEl.textContent = "目前為未連線示範資料，無法提交。";
      errEl.classList.remove("hidden");
      return;
    }
    const dl = getDeadlineStatus(a.deadline, Boolean(a.lockAfterDeadline));
    if (!dl.canSubmit) {
      errEl.textContent = "此功課已截數，停止收件。";
      errEl.classList.remove("hidden");
      updateSubmitButton();
      return;
    }
    if (state.pages.length === 0 && !state.existingPdf) {
      errEl.textContent = "請先拍照、從相簿選取或選擇 PDF 檔案。";
      errEl.classList.remove("hidden");
      return;
    }

    state.submitting = true;
    updateSubmitButton();
    statusEl.classList.remove("hidden");
    statusEl.textContent = "1/2 正在合成輕量 PDF…";

    try {
      if (!state.submissionId) {
        state.submissionId = generateSubmissionId();
      }

      let pdfBlob;
      let pageCount;
      if (state.existingPdf) {
        pdfBlob = state.existingPdf.file;
        pageCount = state.existingPdf.pageCount || 1;
        statusEl.textContent = "1/2 正在準備 PDF 檔案…";
      } else {
        pdfBlob = await buildPdfFromPages((msg) => {
          statusEl.textContent = msg;
        });
        pageCount = state.pages.length;
      }

      const pdfBase64 = await blobToBase64(pdfBlob);
      statusEl.textContent = `2/2 正在安全上傳至老師 Drive（${formatBytes(pdfBlob.size)}）…`;

      const payload = {
        submissionId: state.submissionId,
        assignmentId: a.id,
        className: state.profile.className,
        seatNumber: String(parseInt(state.profile.seatNumber, 10)),
        studentName: state.profile.studentName,
        email: state.profile.email,
        pageCount,
        clientSubmittedAt: new Date().toISOString(),
        pdfBase64
      };

      let result;
      if (IS_DEMO_MODE) {
        await new Promise((r) => setTimeout(r, 500));
        const fname = `${sanitizeFilenamePart(a.id)}_${sanitizeFilenamePart(payload.className)}_${padSeat(payload.seatNumber)}_${sanitizeFilenamePart(payload.studentName)}.pdf`;
        result = {
          ok: true,
          fileName: fname,
          version: "v1",
          submittedAt: formatHKT(new Date()),
          punctuality: dl.isLate ? "遲交" : "準時",
          isDemo: true
        };
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), CFG.UPLOAD_TIMEOUT_MS || 120000);
        const res = await fetch(CFG.GAS_WEB_APP_URL, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(payload),
          signal: controller.signal
        });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`伺服器回應異常（HTTP ${res.status}）`);
        result = await res.json();
        if (!result || !result.ok) {
          throw new Error((result && result.error) || "上傳失敗，請稍後再試。");
        }
      }

      const receipt = {
        submissionId: state.submissionId,
        assignmentId: a.id,
        assignmentTitle: a.title,
        className: payload.className,
        seatNumber: payload.seatNumber,
        studentName: payload.studentName,
        fileName: result.fileName,
        version: result.version || "v1",
        submittedAt: result.submittedAt || formatHKT(new Date()),
        punctuality: result.punctuality || (dl.isLate ? "遲交" : "準時"),
        duplicate: Boolean(result.duplicate),
        isDemo: Boolean(result.isDemo)
      };

      state.receipts.unshift(receipt);
      if (state.receipts.length > 50) state.receipts = state.receipts.slice(0, 50);
      safeWriteJSON(localStorage, KEYS.RECEIPTS, state.receipts);

      await clearAllPhotos();
      clearExistingPdf();
      resetSubmissionId();

      renderReceiptCard(receipt);
      renderReceiptsHistory();
      renderAssignmentOptions();
      window.scrollTo({ top: 0, behavior: "smooth" });
      showToast("功課已成功提交！");
    } catch (err) {
      const msg =
        err && err.name === "AbortError"
          ? "上傳逾時，請檢查網絡後再按一次「提交功課」（相片已保留，重試不會重複建立版本）。"
          : (err && err.message) || "上傳失敗，請檢查網絡後重試。";
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
    } finally {
      state.submitting = false;
      statusEl.classList.add("hidden");
      updateSubmitButton();
    }
  }

  /* -------------------- 寫作計時器 -------------------- */

  function persistTimer() {
    safeWriteJSON(localStorage, KEYS.TIMER_STATE, state.timer);
  }

  function ensureAudioContext() {
    try {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!state.audioCtx || state.audioCtx.state === "closed") {
        state.audioCtx = new AudioCtx();
      }
      return state.audioCtx;
    } catch (_err) {
      return null;
    }
  }

  function unlockTimerAudio() {
    if (state.settings.timerMuted) return;
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      if (ctx.state === "suspended" && typeof ctx.resume === "function") {
        ctx.resume().catch(() => {});
      }
      // 以極短靜音脈衝在點擊事件內解鎖 iOS Safari AudioContext
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.01);
    } catch (_err) {}
  }

  function playChime(isFinal) {
    if (state.settings.timerMuted) return;
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      const playNotes = () => {
        const notes = isFinal ? [523.25, 659.25, 783.99] : [587.33, 880];
        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.value = freq;
          const t = ctx.currentTime + idx * 0.22;
          gain.gain.setValueAtTime(0.001, t);
          gain.gain.exponentialRampToValueAtTime(0.18, t + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.38);
        });
      };
      if (ctx.state === "suspended" && typeof ctx.resume === "function") {
        ctx.resume().then(playNotes).catch(() => {});
      } else {
        playNotes();
      }
    } catch (_err) {}
  }

  function tryVibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (_err) {}
  }

  async function requestWakeLock() {
    if (!("wakeLock" in navigator) || state.wakeLock) return;
    try {
      state.wakeLock = await navigator.wakeLock.request("screen");
      state.wakeLock.addEventListener("release", () => {
        state.wakeLock = null;
        updateWakeLockNote();
      });
      updateWakeLockNote();
    } catch (_err) {
      state.wakeLock = null;
      updateWakeLockNote();
    }
  }

  async function releaseWakeLock() {
    if (!state.wakeLock) return;
    try {
      await state.wakeLock.release();
    } catch (_err) {}
    state.wakeLock = null;
    updateWakeLockNote();
  }

  function updateWakeLockNote() {
    $("timer-wakelock-note").textContent = state.wakeLock ? "已開啟螢幕防休眠" : "";
  }

  function syncTimerTick() {
    const t = state.timer;
    if (t.running && t.targetEndTime) {
      t.remainingMs = Math.max(0, t.targetEndTime - Date.now());
      const tenMin = 10 * 60 * 1000;
      const midSwitchMs = Number(t.midSwitchAtRemainingMs) || 0;
      if (midSwitchMs > tenMin && t.remainingMs <= midSwitchMs && t.remainingMs > tenMin && !t.warnedMidSwitch) {
        t.warnedMidSwitch = true;
        persistTimer();
        playChime(false);
        tryVibrate([180, 100, 180]);
        showToast("已過 45 分鐘：建議轉寫乙部命題寫作", 4500);
      }
      if (t.totalMs > tenMin && t.remainingMs <= tenMin && t.remainingMs > 0 && !t.warnedTenMin) {
        t.warnedTenMin = true;
        persistTimer();
        playChime(false);
        tryVibrate([200, 120, 200]);
      }
      if (t.remainingMs <= 0 && !t.finished) {
        t.running = false;
        t.finished = true;
        t.targetEndTime = null;
        persistTimer();
        stopTimerInterval();
        if ($("timer-fullscreen").classList.contains("hidden")) {
          releaseWakeLock();
        }
        playChime(true);
        tryVibrate([300, 150, 300, 150, 400]);
      }
    }
    renderTimer();
  }

  function startTimerInterval() {
    stopTimerInterval();
    state.timerInterval = setInterval(syncTimerTick, 250);
  }

  function stopTimerInterval() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  function renderTimer() {
    const t = state.timer;
    const text = formatCountdown(t.remainingMs);
    const tenMin = 10 * 60 * 1000;
    const midSwitchMs = Number(t.midSwitchAtRemainingMs) || 0;
    const isWarn = !t.finished && t.totalMs > tenMin && t.remainingMs <= tenMin && t.remainingMs > 0 && (t.running || t.warnedTenMin);
    const isMidStage =
      !t.finished &&
      !isWarn &&
      midSwitchMs > tenMin &&
      t.remainingMs <= midSwitchMs &&
      t.remainingMs > Math.max(tenMin, midSwitchMs - 5 * 60 * 1000) &&
      (t.running || t.warnedMidSwitch);

    $("timer-display").textContent = text;
    $("tfs-display").textContent = text;
    const mins = Math.round(t.totalMs / 60000);
    const sub = `${t.label}（${mins} 分鐘）`;
    $("timer-label-sub").textContent = sub;
    $("tfs-label").textContent = sub;

    const card = $("timer-card");
    const fs = $("timer-fullscreen");
    card.classList.toggle("is-warning", isWarn);
    card.classList.toggle("is-done", t.finished);
    fs.classList.toggle("is-warning", isWarn);
    fs.classList.toggle("is-done", t.finished);

    const badge = $("timer-status-badge");
    if (t.finished) {
      badge.textContent = "時間到";
      badge.className = "badge badge-ok";
    } else if (isWarn) {
      badge.textContent = "最後 10 分鐘";
      badge.className = "badge badge-warn";
    } else if (isMidStage) {
      badge.textContent = "建議轉寫乙部";
      badge.className = "badge badge-primary";
    } else if (t.running) {
      badge.textContent = "倒數中";
      badge.className = "badge badge-primary";
    } else if (t.remainingMs < t.totalMs) {
      badge.textContent = "已暫停";
      badge.className = "badge badge-muted";
    } else {
      badge.textContent = "準備開始";
      badge.className = "badge badge-muted";
    }

    $("timer-stage-note").classList.toggle("hidden", !isMidStage);
    $("timer-warning").classList.toggle("hidden", !isWarn);
    $("timer-done-box").classList.toggle("hidden", !t.finished);

    const tfsMsg = $("tfs-message");
    if (t.finished) {
      tfsMsg.textContent = "時間到！請停筆並整理答卷。";
      tfsMsg.classList.remove("hidden");
    } else if (isWarn) {
      tfsMsg.textContent = "最後 10 分鐘：請檢查字數、格式及錯別字";
      tfsMsg.classList.remove("hidden");
    } else if (isMidStage) {
      tfsMsg.textContent = "已過 45 分鐘：建議轉寫乙部命題寫作";
      tfsMsg.classList.remove("hidden");
    } else {
      tfsMsg.classList.add("hidden");
    }

    const toggleLabel = t.running ? "暫停" : t.finished ? "重新開始" : t.remainingMs < t.totalMs ? "繼續" : "開始";
    $("btn-timer-toggle").textContent = toggleLabel;
    $("btn-tfs-toggle").textContent = toggleLabel;

    $("timer-mute-label").textContent = state.settings.timerMuted ? "提示音：關" : "提示音：開";
    $("btn-timer-mute").setAttribute("aria-pressed", state.settings.timerMuted ? "true" : "false");

    document.querySelectorAll(".preset-btn").forEach((btn) => {
      const match = btn.dataset.label === t.label && Number(btn.dataset.minutes) === mins;
      btn.classList.toggle("active", match);
    });
  }

  function setTimerDuration(label, minutes, midSwitchAtRemainingMin) {
    const m = Math.max(1, Math.min(180, parseInt(minutes, 10) || 45));
    const midMin = Number(midSwitchAtRemainingMin) || 0;
    stopTimerInterval();
    if ($("timer-fullscreen").classList.contains("hidden")) {
      releaseWakeLock();
    }
    state.timer = {
      label: label || "自訂計時",
      totalMs: m * 60 * 1000,
      remainingMs: m * 60 * 1000,
      targetEndTime: null,
      running: false,
      midSwitchAtRemainingMs: midMin > 0 && midMin < m ? midMin * 60 * 1000 : 0,
      warnedMidSwitch: false,
      warnedTenMin: false,
      finished: false
    };
    $("input-custom-minutes").value = String(m);
    persistTimer();
    renderTimer();
  }

  function toggleTimer() {
    const t = state.timer;
    if (t.running) {
      t.remainingMs = Math.max(0, (t.targetEndTime || Date.now()) - Date.now());
      t.running = false;
      t.targetEndTime = null;
      stopTimerInterval();
      if ($("timer-fullscreen").classList.contains("hidden")) {
        releaseWakeLock();
      }
    } else {
      unlockTimerAudio();
      if (t.finished || t.remainingMs <= 0) {
        t.remainingMs = t.totalMs;
        t.finished = false;
        t.warnedMidSwitch = false;
        t.warnedTenMin = false;
      }
      t.targetEndTime = Date.now() + t.remainingMs;
      t.running = true;
      startTimerInterval();
      requestWakeLock();
    }
    persistTimer();
    renderTimer();
  }

  function resetTimer() {
    stopTimerInterval();
    if ($("timer-fullscreen").classList.contains("hidden")) {
      releaseWakeLock();
    }
    state.timer.remainingMs = state.timer.totalMs;
    state.timer.targetEndTime = null;
    state.timer.running = false;
    state.timer.warnedMidSwitch = false;
    state.timer.warnedTenMin = false;
    state.timer.finished = false;
    persistTimer();
    renderTimer();
  }

  function initTimerUI() {
    const container = $("timer-presets");
    container.innerHTML = (CFG.TIMER_PRESETS || [])
      .map(
        (p) => `
          <button type="button" class="preset-btn${p.fullWidth ? " preset-btn-full" : ""}" data-label="${escapeHtml(p.label)}" data-minutes="${p.minutes}" data-mid-switch="${p.midSwitchAtRemainingMin || 0}">
            <strong>${escapeHtml(p.label)}</strong>
            <span>${escapeHtml(p.subtitle || `${p.minutes} 分鐘`)}</span>
          </button>
        `
      )
      .join("");
    container.addEventListener("click", (e) => {
      const btn = e.target.closest(".preset-btn");
      if (!btn) return;
      setTimerDuration(btn.dataset.label, Number(btn.dataset.minutes), Number(btn.dataset.midSwitch));
    });

    if (state.timer.running) {
      syncTimerTick();
      if (state.timer.running) {
        startTimerInterval();
        requestWakeLock();
      }
    } else {
      renderTimer();
    }
  }

  function openTimerFullscreen() {
    const el = $("timer-fullscreen");
    el.classList.remove("hidden");
    try {
      if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    } catch (_err) {}
    requestWakeLock();
  }

  function closeTimerFullscreen() {
    $("timer-fullscreen").classList.add("hidden");
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch (_err) {}
    if (!state.timer.running) {
      releaseWakeLock();
    }
  }

  /* -------------------- 實用文格式速查 -------------------- */

  function initFormats() {
    const cats = ["全部"];
    FORMATS.forEach((f) => {
      if (f.category && !cats.includes(f.category)) cats.push(f.category);
    });
    const row = $("format-categories");
    row.innerHTML = cats
      .map(
        (c) =>
          `<button type="button" class="chip ${c === state.formatCategory ? "active" : ""}" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
      )
      .join("");
    row.addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      state.formatCategory = btn.dataset.cat;
      row.querySelectorAll(".chip").forEach((b) => b.classList.toggle("active", b === btn));
      renderFormats();
    });

    $("format-search").addEventListener("input", (e) => {
      state.formatQuery = e.target.value.trim().toLowerCase();
      renderFormats();
    });

    $("formats-list").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-reset-checklist]");
      if (!btn) return;
      const box = btn.closest(".format-checklist");
      if (box) box.querySelectorAll('input[type="checkbox"]').forEach((cb) => (cb.checked = false));
    });

    renderFormats();
  }

  function renderFormats() {
    const list = $("formats-list");
    const q = state.formatQuery;
    const items = FORMATS.filter((f) => {
      if (state.formatCategory !== "全部" && f.category !== state.formatCategory) return false;
      if (!q) return true;
      const hay = [
        f.name,
        f.category,
        f.summary,
        ...(f.keywords || []),
        ...(f.sections || []).map((s) => s.heading + " " + s.content)
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    if (items.length === 0) {
      list.innerHTML = '<section class="card"><p class="field-hint">找不到符合條件的文類。</p></section>';
      return;
    }

    list.innerHTML = items
      .map(
        (f) => `
          <details class="card format-card">
            <summary class="format-summary">
              <div class="format-summary-main">
                <div class="format-name">${escapeHtml(f.name)}</div>
                <p class="format-desc">${escapeHtml(f.summary || "")}</p>
              </div>
              <span class="summary-meta-right">
                <span class="badge badge-muted">${escapeHtml(f.category || "")}</span>
                <svg class="disclosure-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
              </span>
            </summary>
            <div class="format-body">
              ${(f.sections || [])
                .map(
                  (s) => `
                    <div class="format-section">
                      <h4>${escapeHtml(s.heading)}</h4>
                      <p>${escapeHtml(s.content)}</p>
                    </div>
                  `
                )
                .join("")}
              ${
                f.checklist && f.checklist.length
                  ? `
                    <div class="format-checklist">
                      <div class="format-checklist-head">
                        <h4>動筆及交卷前自檢清單</h4>
                        <button type="button" class="btn-footer-link" data-reset-checklist="1">重設勾選</button>
                      </div>
                      ${f.checklist
                        .map(
                          (item) => `
                            <label class="checklist-item">
                              <input type="checkbox">
                              <span>${escapeHtml(item)}</span>
                            </label>
                          `
                        )
                        .join("")}
                    </div>
                  `
                  : ""
              }
            </div>
          </details>
        `
      )
      .join("");
  }

  /* -------------------- 加至主畫面（A2HS） -------------------- */

  function initA2HS() {
    const isStandalone =
      (global.matchMedia && global.matchMedia("(display-mode: standalone)").matches) ||
      Boolean(global.navigator && global.navigator.standalone);
    if (isStandalone) return;
    if (localStorage.getItem(KEYS.A2HS_DISMISSED) === "1") return;

    const banner = $("a2hs-banner");
    const content = $("a2hs-content");
    const installBtn = $("btn-a2hs-install");

    global.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      content.innerHTML = "<strong>加至主畫面</strong>：像 App 一樣快速開啟，免重覆輸入網址。";
      installBtn.classList.remove("hidden");
      banner.classList.remove("hidden");
    });

    installBtn.addEventListener("click", async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      try {
        await state.deferredInstallPrompt.userChoice;
      } catch (_err) {}
      state.deferredInstallPrompt = null;
      banner.classList.add("hidden");
      localStorage.setItem(KEYS.A2HS_DISMISSED, "1");
    });

    const ua = navigator.userAgent || "";
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
    if (isIOS && isSafari) {
      content.innerHTML =
        "<strong>加至主畫面</strong>：點擊底部「分享」圖示（方格加向上箭咀）→ 選擇「加入主畫面」。";
      installBtn.classList.add("hidden");
      banner.classList.remove("hidden");
    }

    $("btn-a2hs-dismiss").addEventListener("click", () => {
      banner.classList.add("hidden");
      try {
        localStorage.setItem(KEYS.A2HS_DISMISSED, "1");
      } catch (_err) {}
    });
  }

  /* -------------------- Service Worker 與安全更新 -------------------- */

  function showUpdateBanner() {
    $("update-banner").classList.remove("hidden");
    $("a2hs-banner").classList.add("hidden");
  }

  function querySwVersion() {
    if (!navigator.serviceWorker || !navigator.serviceWorker.controller) return;
    try {
      const ch = new MessageChannel();
      ch.port1.onmessage = (e) => {
        if (e.data && e.data.version && e.data.version !== CFG.APP_VERSION) {
          const st = $("footer-sw-status");
          st.textContent = "（更新中）";
          st.classList.remove("hidden");
          showUpdateBanner();
        }
      };
      navigator.serviceWorker.controller.postMessage({ type: "GET_VERSION" }, [ch.port2]);
    } catch (_err) {}
  }

  function initServiceWorker() {
    $("footer-version").textContent = "版本 " + (CFG.APP_VERSION || "v1.0.0");

    if (!("serviceWorker" in navigator)) return;

    navigator.serviceWorker
      .register("./sw.js", { updateViaCache: "none" })
      .then((reg) => {
        state.swRegistration = reg;
        if (reg.waiting && navigator.serviceWorker.controller) {
          showUpdateBanner();
        }
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              showUpdateBanner();
            }
          });
        });
        querySwVersion();
      })
      .catch(() => {});

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (state.hadControllerAtStart) {
        showUpdateBanner();
      } else {
        state.hadControllerAtStart = true;
      }
    });
  }

  async function manualCheckUpdate() {
    showToast("正在檢查更新…");
    try {
      if (state.swRegistration) {
        await state.swRegistration.update();
      }
      if ("caches" in global) {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => k.startsWith("chiapp-static-")).map((k) => caches.delete(k))
        );
      }
    } catch (_err) {}
    // ⛔ 嚴禁清除 localStorage 或 IndexedDB，以保留學生個人資料與拍照草稿
    global.location.reload();
  }

  /* -------------------- 初始化與事件繫結 -------------------- */

  function updateOnlineBadge() {
    $("offline-badge").classList.toggle("hidden", navigator.onLine !== false);
  }

  async function init() {
    if (IS_DEMO_MODE) {
      $("demo-mode-badge").classList.remove("hidden");
    }
    updateOnlineBadge();
    global.addEventListener("online", updateOnlineBadge);
    global.addEventListener("offline", updateOnlineBadge);

    // 十二篇連結
    const c12Url = CFG.CLASSICAL_12_URL || "https://chin-brainrot.github.io/quiz/";
    $("classical-main-link").href = c12Url;

    // 底部導航
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // 個人資料
    populateClassOptions();
    renderProfile(false);
    $("btn-edit-profile").addEventListener("click", () => renderProfile(true));
    $("btn-clear-profile").addEventListener("click", clearSavedProfile);
    $("btn-cancel-profile").addEventListener("click", () => {
      clearUnsavedProfileDraft();
      renderProfile(false);
      renderAssignmentOptions();
    });
    $("profile-form").addEventListener("submit", (e) => {
      e.preventDefault();
      validateAndSaveProfile(false);
    });
    $("input-class").addEventListener("change", () => {
      saveUnsavedProfileDraft();
      renderAssignmentOptions();
    });
    ["input-class", "input-seat", "input-name", "input-email", "input-email-confirm"].forEach((id) => {
      $(id).addEventListener("input", () => {
        if (id === "input-email") updateEmailConfirmVisibility();
        saveUnsavedProfileDraft();
      });
    });

    // 功課清單
    $("btn-reload-assignments").addEventListener("click", () => loadAssignments(true));
    $("assignment-select").addEventListener("change", (e) => {
      state.selectedAssignmentId = e.target.value;
      onAssignmentChanged(true);
    });

    // 拍照與上載
    $("btn-native-camera").addEventListener("click", () => {
      if (!ensurePhotoMode()) return;
      state.insertAfterIndex = null;
      $("input-native-camera").click();
    });
    $("btn-add-next-page").addEventListener("click", () => {
      state.insertAfterIndex = null;
      $("input-native-camera").click();
    });
    $("btn-frame-camera").addEventListener("click", () => {
      state.insertAfterIndex = null;
      openFrameCamera();
    });
    $("btn-pick-gallery").addEventListener("click", () => {
      if (!ensurePhotoMode()) return;
      state.insertAfterIndex = null;
      $("input-gallery").click();
    });
    $("btn-pick-pdf").addEventListener("click", () => {
      $("input-pdf").click();
    });

    $("input-native-camera").addEventListener("change", (e) => {
      addImageFiles(e.target.files);
      e.target.value = "";
    });
    $("input-gallery").addEventListener("change", (e) => {
      addImageFiles(e.target.files);
      e.target.value = "";
    });
    $("input-pdf").addEventListener("change", (e) => {
      handlePdfSelected(e.target.files && e.target.files[0]);
    });
    $("btn-remove-pdf").addEventListener("click", () => {
      clearExistingPdf();
      resetSubmissionId();
      updateSubmitButton();
    });
    $("btn-clear-draft").addEventListener("click", async () => {
      if (window.confirm("確定要清除已暫存的相片草稿嗎？")) {
        await clearAllPhotos();
        resetSubmissionId();
        updateSubmitButton();
      }
    });

    // 濾鏡切換
    document.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const next = btn.dataset.filter;
        if (next === state.filter) return;
        state.filter = next;
        state.userOverrodeFilter = true;
        resetSubmissionId();
        clearProcessedCache();
        await renderPages();
      });
    });

    // 頁面操作
    $("pages-grid").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      handlePageAction(btn.dataset.action, Number(btn.dataset.index));
    });

    // 對齊框相機按鈕
    $("btn-camera-close").addEventListener("click", () => {
      state.insertAfterIndex = null;
      closeFrameCamera();
    });
    $("btn-camera-fallback").addEventListener("click", () => {
      closeFrameCamera();
      $("input-native-camera").click();
    });
    $("btn-camera-shutter").addEventListener("click", captureFramePhoto);

    // 燈箱按鈕
    $("btn-lightbox-close").addEventListener("click", closeLightbox);
    $("btn-lightbox-prev").addEventListener("click", () => openLightbox(state.lightboxIndex - 1));
    $("btn-lightbox-next").addEventListener("click", () => openLightbox(state.lightboxIndex + 1));

    // 提交與收據
    $("btn-submit").addEventListener("click", handleSubmit);
    $("btn-submit-another").addEventListener("click", () => {
      $("receipt-card").classList.add("hidden");
      $("assignment-select").focus();
    });
    renderReceiptsHistory();

    // 計時器
    initTimerUI();
    $("btn-timer-toggle").addEventListener("click", toggleTimer);
    $("btn-tfs-toggle").addEventListener("click", toggleTimer);
    $("btn-timer-reset").addEventListener("click", resetTimer);
    $("btn-tfs-reset").addEventListener("click", resetTimer);
    $("btn-timer-mute").addEventListener("click", () => {
      state.settings.timerMuted = !state.settings.timerMuted;
      safeWriteJSON(localStorage, KEYS.SETTINGS, state.settings);
      if (!state.settings.timerMuted) unlockTimerAudio();
      renderTimer();
    });
    $("btn-apply-custom-timer").addEventListener("click", () => {
      setTimerDuration("自訂計時", $("input-custom-minutes").value);
      showToast("已設定計時器");
    });
    $("btn-timer-go-submit").addEventListener("click", () => {
      closeTimerFullscreen();
      switchTab("submit");
    });
    $("btn-timer-fullscreen").addEventListener("click", openTimerFullscreen);
    $("btn-tfs-exit").addEventListener("click", closeTimerFullscreen);

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        if (state.timer.running) {
          syncTimerTick();
          if (state.timer.running) requestWakeLock();
        } else if (!$("timer-fullscreen").classList.contains("hidden")) {
          requestWakeLock();
        }
        renderAssignmentMeta();
      }
    });

    // 格式速查、A2HS、SW
    initFormats();
    initA2HS();
    initServiceWorker();
    $("btn-check-update").addEventListener("click", manualCheckUpdate);
    $("btn-apply-update").addEventListener("click", () => global.location.reload());

    // 恢復 IndexedDB 草稿
    const savedDraft = await DraftStore.loadAll();
    if (savedDraft.length > 0) {
      state.pages = savedDraft;
      $("draft-banner-text").textContent = `已恢復 ${savedDraft.length} 頁未提交的相片草稿。`;
      $("draft-banner").classList.remove("hidden");
      await renderPages();
    }

    // 載入功課清單
    await loadAssignments(false);
    updateSubmitButton();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : globalThis);
