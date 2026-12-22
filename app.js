"use strict";
const Core = window.PlannerCore;
const $ = (id) => document.getElementById(id);
const DB_KEY = "planner.db.v2";

// ---------- DB (기기 안 누적 저장) ----------
function loadDb() {
  try {
    const saved = JSON.parse(localStorage.getItem(DB_KEY));
    if (saved && saved.version === 2) return saved;
  } catch { /* 아래에서 마이그레이션 */ }
  const get = (k, fb) => {
    try { return JSON.parse(localStorage.getItem(k)) ?? fb; } catch { return fb; }
  };
  return Core.migrateV1({
    tasks: get("planner.tasks", {}),
    studyLog: get("planner.study", {}),
    dday: get("planner.dday", null),
  });
}
let db = loadDb();
function saveDb() { localStorage.setItem(DB_KEY, JSON.stringify(db)); }

let viewDate = new Date();
let categoryFilter = "전체";
let deviceCalendars = []; // 네이티브에서 불러온 캘린더 목록

// ---------- 네이티브 연동 (Capacitor Android) ----------
function nativePlugin() {
  return window.Capacitor?.Plugins?.PlannerCalendar || null;
}

async function syncItem(item) {
  const plugin = nativePlugin();
  if (!plugin || !db.settings.autoSync) return;
  if (item.type === "todo" && db.settings.todoSyncMode !== "calendar") return;
  const calendarId =
    db.settings.calendarByCategory[item.category] ?? db.settings.defaultCalendarId;
  const { begin, end, alarmMinutes } = Core.eventTimes(item);
  try {
    const res = await plugin.upsertEvent({
      eventId: item.external.calendarEventId,
      calendarId,
      title: item.type === "todo" ? `[할 일·${item.category}] ${item.title}` : item.title,
      description: item.memo || `스터디 플래너 · 카테고리: ${item.category}`,
      begin,
      end,
      alarmMinutes,
    });
    item.external = {
      calendarEventId: res.eventId,
      syncStatus: "synced",
      lastSyncedAt: new Date().toISOString(),
      error: null,
    };
  } catch (e) {
    item.external.syncStatus = "error";
    item.external.error = String(e?.message || e);
  }
  saveDb();
  renderLists();
}

async function unsyncItem(item) {
  const plugin = nativePlugin();
  if (!plugin || !item.external.calendarEventId) return;
  try { await plugin.deleteEvent({ eventId: item.external.calendarEventId }); } catch { /* 이미 없을 수 있음 */ }
  item.external.calendarEventId = null;
  item.external.syncStatus = "local";
}

async function shareToReminder(item) {
  const plugin = nativePlugin();
  const text = `${item.title}${item.dueTime ? ` (${item.date} ${item.dueTime})` : ` (${item.date})`} · 카테고리: ${item.category}`;
  if (plugin?.shareToReminder) {
    await plugin.shareToReminder({ title: item.title, text });
  } else if (navigator.share) {
    await navigator.share({ title: item.title, text });
  } else {
    await navigator.clipboard.writeText(text);
    alert("리마인더에 붙여넣을 내용을 복사했어요.\n" + text);
  }
  item.external.syncStatus = "shared";
  saveDb();
  renderLists();
}

// ---------- 자동 이월 ----------
async function applyCarryOver() {
  const moved = Core.carryOver(db);
  if (!moved.length) return;
  saveDb();
  const msg = $("carryMsg");
  msg.hidden = false;
  msg.textContent = `미완료 할 일 ${moved.length}개를 오늘로 이월했어요.`;
  for (const item of moved) await syncItem(item); // 외부 알림 날짜도 오늘로 맞춤
}

// ---------- 날짜 ----------
function renderDate() {
  const days = ["일", "월", "화", "수", "목", "금", "토"];
  $("dateLabel").textContent =
    `${viewDate.getFullYear()}년 ${viewDate.getMonth() + 1}월 ${viewDate.getDate()}일 (${days[viewDate.getDay()]})`;
  $("itemDate").value = Core.dateKey(viewDate);
}
$("prevDay").onclick = () => { viewDate.setDate(viewDate.getDate() - 1); renderAll(); };
$("nextDay").onclick = () => { viewDate.setDate(viewDate.getDate() + 1); renderAll(); };
$("todayBtn").onclick = () => { viewDate = new Date(); renderAll(); };

// ---------- 카테고리 ----------
function categoryColor(name) {
  return db.categories.find((c) => c.name === name)?.color || "#9aa4b2";
}
function renderCategories() {
  const select = $("itemCategory");
  const current = select.value;
  select.innerHTML = "";
  for (const c of db.categories) {
    const opt = document.createElement("option");
    opt.value = c.name;
    opt.textContent = c.name;
    select.appendChild(opt);
  }
  if (current) select.value = current;

  const chips = $("categoryChips");
  chips.innerHTML = "";
  for (const name of ["전체", ...db.categories.map((c) => c.name)]) {
    const btn = document.createElement("button");
    btn.className = "chip" + (categoryFilter === name ? " active" : "");
    btn.textContent = name;
    btn.onclick = () => { categoryFilter = name; renderCategories(); renderLists(); };
    chips.appendChild(btn);
  }
  renderCalendarMapping();
}
$("addCategory").onclick = () => {
  const name = $("newCategory").value.trim();
  if (!name) return;
  if (!db.categories.some((c) => c.name === name)) {
    const palette = ["#6ea8fe", "#7ee0a3", "#f2c94c", "#ff9e9e", "#c4b5fd", "#63e6be"];
    db.categories.push({ name, color: palette[db.categories.length % palette.length] });
    saveDb();
  }
  $("newCategory").value = "";
  renderCategories();
  $("itemCategory").value = name;
};

// ---------- 목록 ----------
function syncLabel(item) {
  if (item.external.syncStatus === "synced") return ["캘린더 등록됨", "synced"];
  if (item.external.syncStatus === "shared") return ["리마인더로 보냄", "synced"];
  if (item.external.syncStatus === "error") return ["연동 실패", "error"];
  return [nativePlugin() ? "미등록" : "앱 내부 저장", ""];
}

function itemRow(item) {
  const li = document.createElement("li");
  if (item.done) li.className = "done";

  if (item.type === "todo") {
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = item.done;
    check.onchange = async () => {
      item.done = check.checked;
      item.completedAt = item.done ? new Date().toISOString() : null;
      item.updatedAt = new Date().toISOString();
      db.history.push({
        at: item.updatedAt, kind: item.done ? "completed" : "reopened",
        itemId: item.id, title: item.title,
      });
      saveDb();
      if (item.done) await unsyncItem(item); // 끝난 할 일 알림은 외부에서도 제거
      else await syncItem(item);
      saveDb();
      renderLists();
      renderDbStats();
    };
    li.appendChild(check);
  }

  const badge = document.createElement("span");
  badge.className = "cat-badge";
  badge.style.color = categoryColor(item.category);
  badge.textContent = item.category;

  const main = document.createElement("div");
  main.className = "item-main";
  const title = document.createElement("div");
  title.className = "task-text";
  title.textContent = item.title;
  const meta = document.createElement("div");
  meta.className = "item-meta";
  const timeText =
    item.type === "schedule"
      ? [item.startTime, item.endTime].filter(Boolean).join("–")
      : item.dueTime;
  meta.textContent = [
    timeText,
    item.minutes ? `목표 ${item.minutes}분` : "",
    item.carryCount ? `${item.carryCount}회 이월됨 (원래 ${item.originalDate})` : "",
  ].filter(Boolean).join(" · ");
  main.append(title, meta);

  const [label, cls] = syncLabel(item);
  const sync = document.createElement("span");
  sync.className = "sync-badge " + cls;
  sync.textContent = label;
  sync.title = item.external.error || "";

  li.append(badge, main, sync);

  if (item.type === "todo" && db.settings.todoSyncMode === "share" && !item.done) {
    const share = document.createElement("button");
    share.className = "small-btn";
    share.textContent = "리마인더로 보내기";
    share.onclick = () => shareToReminder(item);
    li.appendChild(share);
  }

  const del = document.createElement("button");
  del.className = "del";
  del.textContent = "✕";
  del.onclick = async () => {
    await unsyncItem(item);
    db.items = db.items.filter((i) => i.id !== item.id);
    saveDb();
    renderLists();
    renderDbStats();
  };
  li.appendChild(del);
  return li;
}

function renderLists() {
  const date = Core.dateKey(viewDate);
  const schedules = Core.itemsForDate(db, date, { type: "schedule", category: categoryFilter });
  const todos = Core.itemsForDate(db, date, { type: "todo", category: categoryFilter });

  const sUl = $("scheduleList");
  sUl.innerHTML = "";
  schedules.forEach((i) => sUl.appendChild(itemRow(i)));
  $("scheduleEmpty").style.display = schedules.length ? "none" : "block";

  const tUl = $("todoList");
  tUl.innerHTML = "";
  todos.forEach((i) => tUl.appendChild(itemRow(i)));
  $("todoEmpty").style.display = todos.length ? "none" : "block";

  const done = todos.filter((t) => t.done).length;
  const pct = todos.length ? Math.round((done / todos.length) * 100) : 0;
  $("progressFill").style.width = pct + "%";
  $("progressText").textContent = `${pct}% (${done}/${todos.length})`;
}

// ---------- 추가 ----------
function renderTypeHint() {
  const isSchedule = $("itemType").value === "schedule";
  $("itemEnd").disabled = !isSchedule;
  $("typeHint").textContent = isSchedule
    ? "일정은 카테고리에 연결된 캘린더에 시작 10분 전 알림과 함께 등록돼요. (삼성 캘린더에서 확인)"
    : db.settings.todoSyncMode === "share"
      ? "할 일은 저장 후 '리마인더로 보내기'를 누르면 삼성 리마인더로 공유돼요."
      : "할 일은 카테고리 캘린더에 알림 일정으로 자동 등록돼요. 미완료면 다음 날로 이월돼요.";
}
$("itemType").onchange = renderTypeHint;

$("itemForm").onsubmit = async (e) => {
  e.preventDefault();
  const type = $("itemType").value;
  const item = Core.normalizeItem({
    type,
    title: $("itemTitle").value,
    category: $("itemCategory").value,
    date: $("itemDate").value || Core.dateKey(viewDate),
    startTime: type === "schedule" ? $("itemStart").value : "",
    endTime: type === "schedule" ? $("itemEnd").value : "",
    dueTime: type === "todo" ? $("itemStart").value : "",
    minutes: Number($("itemMinutes").value) || null,
  });
  db.items.push(item);
  saveDb();
  viewDate = new Date(item.date + "T00:00:00");
  $("itemTitle").value = "";
  $("itemMinutes").value = "";
  renderAll();
  renderDbStats();
  await syncItem(item);
  if (item.type === "todo" && db.settings.todoSyncMode === "share" && db.settings.autoSync) {
    await shareToReminder(item);
  }
};

// ---------- 연동 설정 ----------
function renderSyncSettings() {
  $("autoSync").checked = db.settings.autoSync;
  $("todoSyncMode").value = db.settings.todoSyncMode;
  $("nativeStatus").textContent = nativePlugin()
    ? "Android 앱으로 실행 중이에요. 캘린더 권한을 허용하면 바로 자동 등록돼요."
    : "지금은 웹으로 실행 중이라 외부 앱 자동 등록은 안 돼요. Android 앱(플레이스토어용)으로 설치하면 켜져요. 데이터 구조와 이월 로직은 웹에서도 그대로 동작해요.";
  renderTypeHint();
}
$("autoSync").onchange = () => { db.settings.autoSync = $("autoSync").checked; saveDb(); };
$("todoSyncMode").onchange = () => {
  db.settings.todoSyncMode = $("todoSyncMode").value;
  saveDb();
  renderTypeHint();
  renderLists();
};

function renderCalendarMapping() {
  const wrap = $("calendarMapping");
  wrap.innerHTML = "";
  if (!deviceCalendars.length) return;
  for (const cat of db.categories) {
    const row = document.createElement("label");
    row.className = "mapping-row";
    const name = document.createElement("span");
    name.textContent = cat.name;
    name.style.color = cat.color;
    const select = document.createElement("select");
    select.innerHTML = `<option value="">기본 캘린더</option>` +
      deviceCalendars.map((c) =>
        `<option value="${c.id}">${c.displayName} (${c.accountName})</option>`).join("");
    select.value = db.settings.calendarByCategory[cat.name] ?? "";
    select.onchange = () => {
      if (select.value) db.settings.calendarByCategory[cat.name] = Number(select.value);
      else delete db.settings.calendarByCategory[cat.name];
      saveDb();
    };
    row.append(name, select);
    wrap.appendChild(row);
  }
}
$("loadCalendars").onclick = async () => {
  const plugin = nativePlugin();
  if (!plugin) {
    alert("캘린더 목록은 Android 앱에서만 불러올 수 있어요.");
    return;
  }
  try {
    const res = await plugin.listCalendars();
    deviceCalendars = res.calendars || [];
    const primary = deviceCalendars.find((c) => c.isPrimary) || deviceCalendars[0];
    if (primary) db.settings.defaultCalendarId = primary.id;
    saveDb();
    renderCalendarMapping();
    alert(`캘린더 ${deviceCalendars.length}개를 찾았어요. 카테고리마다 골라주세요.`);
  } catch (e) {
    alert("캘린더를 불러오지 못했어요: " + (e?.message || e));
  }
};

// ---------- DB 내보내기/가져오기 ----------
function renderDbStats() {
  const todos = db.items.filter((i) => i.type === "todo");
  const schedules = db.items.filter((i) => i.type === "schedule");
  $("dbStats").textContent =
    `누적 기록: 일정 ${schedules.length}개 · 할 일 ${todos.length}개 (완료 ${todos.filter((t) => t.done).length}개) · 이월/완료 이력 ${db.history.length}건`;
}
$("exportDb").onclick = () => {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `study-planner-${Core.dateKey(new Date())}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
};
$("importDb").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const imported = JSON.parse(await file.text());
    if (imported.version !== 2 || !Array.isArray(imported.items)) throw new Error("형식이 달라요");
    const known = new Set(db.items.map((i) => i.id));
    for (const raw of imported.items) {
      if (!known.has(raw.id)) db.items.push(Core.normalizeItem(raw));
    }
    for (const c of imported.categories || []) {
      if (!db.categories.some((x) => x.name === c.name)) db.categories.push(c);
    }
    Object.assign(db.studyLog, imported.studyLog || {});
    saveDb();
    await applyCarryOver();
    renderAll();
    renderDbStats();
    alert("가져오기 완료. 기존 기록과 합쳤어요.");
  } catch (err) {
    alert("가져오지 못했어요: " + err.message);
  }
  e.target.value = "";
};

// ---------- D-day ----------
function renderDday() {
  if (!db.dday) { $("ddayResult").textContent = ""; return; }
  $("ddayName").value = db.dday.name;
  $("ddayDate").value = db.dday.date;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(db.dday.date + "T00:00:00") - today) / 86400000);
  $("ddayResult").textContent =
    `${db.dday.name}까지 ${diff > 0 ? `D-${diff}` : diff === 0 ? "D-Day!" : `D+${-diff}`}`;
}
$("ddaySave").onclick = () => {
  const name = $("ddayName").value.trim();
  const date = $("ddayDate").value;
  if (!name || !date) return alert("목표 이름과 날짜를 입력하세요.");
  db.dday = { name, date };
  saveDb();
  renderDday();
};

// ---------- 타이머 ----------
let timerMinutes = 25;
let remainSec = timerMinutes * 60;
let timerId = null;
function renderTimer() {
  const m = String(Math.floor(remainSec / 60)).padStart(2, "0");
  const s = String(remainSec % 60).padStart(2, "0");
  $("timerDisplay").textContent = `${m}:${s}`;
  document.title = timerId ? `${m}:${s} · 스터디 플래너` : "스터디 플래너";
}
function stopTimer() { clearInterval(timerId); timerId = null; }
document.querySelectorAll(".mode").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll(".mode").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    timerMinutes = Number(btn.dataset.min);
    stopTimer();
    remainSec = timerMinutes * 60;
    renderTimer();
  };
});
$("timerStart").onclick = () => {
  if (timerId) return;
  timerId = setInterval(() => {
    remainSec--;
    if (remainSec <= 0) {
      stopTimer();
      const key = Core.dateKey(new Date());
      db.studyLog[key] = (db.studyLog[key] || 0) + timerMinutes;
      saveDb();
      renderWeek();
      alert(`🎉 ${timerMinutes}분 집중 완료! 오늘 공부 시간에 기록했어요.`);
      remainSec = timerMinutes * 60;
    }
    renderTimer();
  }, 1000);
  renderTimer();
};
$("timerPause").onclick = () => { stopTimer(); renderTimer(); };
$("timerReset").onclick = () => { stopTimer(); remainSec = timerMinutes * 60; renderTimer(); };

// ---------- 주간 차트 ----------
function renderWeek() {
  const chart = $("weekChart");
  chart.innerHTML = "";
  const days = ["일", "월", "화", "수", "목", "금", "토"];
  const today = new Date();
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return { date: d, minutes: db.studyLog[Core.dateKey(d)] || 0 };
  });
  const max = Math.max(...week.map((w) => w.minutes), 60);
  for (const { date, minutes } of week) {
    const col = document.createElement("div");
    col.className = "day-col" + (Core.dateKey(date) === Core.dateKey(today) ? " today" : "");
    col.innerHTML = `
      <span class="day-min">${minutes ? minutes + "분" : ""}</span>
      <div class="day-bar" style="height:${(minutes / max) * 100}px"></div>
      <span class="day-label">${days[date.getDay()]}</span>`;
    chart.appendChild(col);
  }
  const total = week.reduce((sum, w) => sum + w.minutes, 0);
  $("weekTotal").textContent = `이번 주 총 ${Math.floor(total / 60)}시간 ${total % 60}분 공부했어요`;
}

// ---------- 시작 ----------
function renderAll() {
  renderDate();
  renderCategories();
  renderLists();
}
(async function init() {
  await applyCarryOver(); // 앱을 열 때마다 미완료 할 일 이월
  saveDb();
  renderAll();
  renderSyncSettings();
  renderDday();
  renderTimer();
  renderWeek();
  renderDbStats();
})();
document.addEventListener("visibilitychange", async () => {
  if (!document.hidden) { await applyCarryOver(); renderLists(); }
});
