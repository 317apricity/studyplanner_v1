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

// ---------- 계정 (Supabase) ----------
const supabaseConfig = window.PLANNER_SUPABASE || {};
const supabaseClient =
  supabaseConfig.url && supabaseConfig.anonKey && window.supabase
    ? window.supabase.createClient(supabaseConfig.url, supabaseConfig.anonKey)
    : null;
let currentUser = null; // { id, email }
let currentProfile = null; // { id, email, display_name, role }
let allProfiles = []; // 관리자만 전체 조회 가능
const isAdmin = () => currentProfile?.role === "admin";
const isMine = (item) => !item.ownerId || item.ownerId === currentUser?.id;

function itemToRow(item) {
  return {
    id: item.id,
    owner_id: currentUser.id,
    type: item.type,
    title: item.title,
    memo: item.memo,
    category: item.category,
    date: item.date,
    start_time: item.startTime,
    end_time: item.endTime,
    due_time: item.dueTime,
    minutes: item.minutes,
    done: item.done,
    original_date: item.originalDate,
    carry_count: item.carryCount,
    completed_at: item.completedAt,
    external: item.external,
    source_owner_id: item.sourceOwnerId,
    updated_at: new Date().toISOString(),
  };
}
function rowToItem(row) {
  const profile = allProfiles.find((p) => p.id === row.owner_id);
  return Core.normalizeItem({
    id: row.id,
    type: row.type,
    title: row.title,
    memo: row.memo,
    category: row.category,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    dueTime: row.due_time,
    minutes: row.minutes,
    done: row.done,
    originalDate: row.original_date,
    carryCount: row.carry_count,
    completedAt: row.completed_at,
    external: row.external,
    ownerId: row.owner_id,
    ownerName: profile?.display_name || profile?.email || "",
    sourceOwnerId: row.source_owner_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}
async function cloudUpsert(item, { notify = true } = {}) {
  if (!supabaseClient || !currentUser || !isMine(item)) return false;
  item.ownerId = currentUser.id;
  const { error } = await supabaseClient
    .from("planner_items")
    .upsert(itemToRow(item), { onConflict: "id" });
  if (error) {
    console.warn("클라우드 저장 실패", error.message);
    if (notify) alert("계정에 저장하지 못했어요: " + error.message);
    return false;
  }
  return true;
}
async function cloudDelete(item) {
  if (!supabaseClient || !currentUser || !isMine(item)) return false;
  const { error } = await supabaseClient
    .from("planner_items")
    .delete()
    .eq("id", item.id);
  if (error) {
    alert("계정에서 삭제하지 못했어요: " + error.message);
    return false;
  }
  return true;
}
async function loadCloudData() {
  if (!supabaseClient || !currentUser) return;
  const { data: profiles, error: profileError } = await supabaseClient
    .from("profiles")
    .select("*");
  if (profileError) {
    alert("계정 정보를 불러오지 못했어요: " + profileError.message);
    return;
  }
  allProfiles = profiles || [];
  currentProfile = allProfiles.find((p) => p.id === currentUser.id) || null;
  const { data: rows, error } = await supabaseClient
    .from("planner_items")
    .select("*")
    .order("date", { ascending: true });
  if (error) {
    alert("계정 데이터를 불러오지 못했어요: " + error.message);
    return;
  }
  const cloudItems = (rows || []).map(rowToItem);
  const cloudIds = new Set(cloudItems.map((i) => i.id));
  // 아직 계정에 안 올린 로컬 항목은 남겨둔다.
  const localOnly = db.items.filter((i) => !i.ownerId && !cloudIds.has(i.id));
  db.items = [...localOnly, ...cloudItems];
  for (const item of cloudItems) {
    if (!db.categories.some((c) => c.name === item.category)) {
      db.categories.push({ name: item.category, color: "#9aa4b2" });
    }
  }
  saveDb();
}
function renderAuth() {
  const status = $("authStatus");
  if (!supabaseClient) {
    status.textContent =
      "로그인 서버가 아직 연결되지 않았어요. supabase-config.js에 프로젝트 정보를 넣으면 켜져요. 지금은 이 기기에만 저장되는 로컬 모드예요.";
  } else if (currentUser) {
    status.textContent =
      `${currentProfile?.display_name || currentUser.email}님으로 로그인 중` +
      (isAdmin() ? " · 관리자 계정 (다른 사람 일정·할 일 조회 가능)" : "");
  } else {
    status.textContent = "로그인하면 내 일정·할 일이 계정에 저장돼요.";
  }
  $("authForm").querySelectorAll("input").forEach((el) => {
    el.disabled = Boolean(currentUser) || !supabaseClient;
  });
  $("loginBtn").hidden = Boolean(currentUser);
  $("signupBtn").hidden = Boolean(currentUser);
  $("logoutBtn").hidden = !currentUser;
  $("uploadLocalBtn").hidden = !currentUser;
  $("deleteAccountBtn").hidden = !currentUser;
  $("adminCard").hidden = !isAdmin();
  if (isAdmin()) renderAdmin();
}
async function refreshSession() {
  if (!supabaseClient) { renderAuth(); return; }
  const { data } = await supabaseClient.auth.getSession();
  currentUser = data.session?.user || null;
  if (currentUser) {
    await loadCloudData();
    await applyCarryOver();
    let failed = 0;
    for (const item of db.items.filter((i) => i.ownerId === currentUser.id)) {
      if (!(await cloudUpsert(item, { notify: false }))) failed += 1; // 이월된 날짜 반영
    }
    if (failed) alert(`계정에 저장하지 못한 항목이 ${failed}개 있어요.`);
  } else {
    currentProfile = null;
    allProfiles = [];
    db.items = db.items.filter((i) => !i.ownerId);
    saveDb();
  }
  renderAuth();
  renderAll();
  renderDbStats();
}
$("authForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!supabaseClient) return alert("로그인 서버가 아직 연결되지 않았어요.");
  const btn = $("loginBtn");
  btn.disabled = true;
  btn.textContent = "로그인 중…";
  try {
    const { error } = await supabaseClient.auth.signInWithPassword({
      email: $("authEmail").value.trim(),
      password: $("authPassword").value,
    });
    if (error) return alert("로그인 실패: " + error.message);
    await refreshSession();
    if (currentUser) alert(`${currentUser.email}로 로그인했어요.`);
    else alert("로그인은 됐는데 세션을 불러오지 못했어요. 새로고침해 주세요.");
  } catch (err) {
    alert("로그인 중 오류: " + (err?.message || err));
  } finally {
    btn.disabled = false;
    btn.textContent = "로그인";
  }
};
$("signupBtn").onclick = async () => {
  if (!supabaseClient) return alert("로그인 서버가 아직 연결되지 않았어요.");
  const { error } = await supabaseClient.auth.signUp({
    email: $("authEmail").value.trim(),
    password: $("authPassword").value,
    options: { data: { display_name: $("authName").value.trim() } },
  });
  if (error) return alert("회원가입 실패: " + error.message);
  alert("가입했어요. 이메일 확인이 필요하면 메일함을 확인한 뒤 로그인해주세요.");
  await refreshSession();
};
$("logoutBtn").onclick = async () => {
  await supabaseClient.auth.signOut();
  await refreshSession();
};
$("uploadLocalBtn").onclick = async () => {
  const local = db.items.filter((i) => !i.ownerId);
  let uploaded = 0;
  for (const item of local) {
    if (await cloudUpsert(item, { notify: false })) uploaded += 1;
  }
  saveDb();
  renderAll();
  renderDbStats();
  alert(
    uploaded === local.length
      ? `로컬 기록 ${uploaded}개를 계정에 올렸어요.`
      : `로컬 기록 ${local.length}개 중 ${uploaded}개만 계정에 올렸어요. 나머지는 실패했어요.`
  );
};
$("deleteAccountBtn").onclick = async () => {
  if (!confirm("계정과 계정에 저장된 일정·할 일이 모두 삭제돼요. 계속할까요?")) return;
  const { error } = await supabaseClient.rpc("delete_my_account");
  if (error) return alert("계정 삭제 실패: " + error.message);
  await supabaseClient.auth.signOut();
  await refreshSession();
  alert("계정을 삭제했어요.");
};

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
  await cloudUpsert(item);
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
  await cloudUpsert(item);
  renderLists();
}

// ---------- 웹 연동: .ics 파일로 삼성 캘린더에 등록 ----------
// 웹 브라우저는 삼성 캘린더/리마인더에 직접 쓸 수 없어서, 일정은 .ics 파일로
// 내려받아 열면 삼성 캘린더가 가져가게 하고, 할 일은 공유 시트로 리마인더에 보낸다.
function icsEscape(text) {
  return String(text || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;")
    .replace(/,/g, "\\,").replace(/\n/g, "\\n");
}
function icsDate(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}
function buildIcs(items) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//StudyPlanner//KR", "CALSCALE:GREGORIAN"];
  for (const item of items) {
    const { begin, end, alarmMinutes } = Core.eventTimes(item);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${item.id}@studyplanner`,
      `DTSTAMP:${icsDate(Date.now())}`,
      `DTSTART:${icsDate(begin)}`,
      `DTEND:${icsDate(end)}`,
      `SUMMARY:${icsEscape(item.type === "todo" ? `[할 일·${item.category}] ${item.title}` : item.title)}`,
      `DESCRIPTION:${icsEscape(item.memo || `스터디 플래너 · 카테고리: ${item.category}`)}`,
      `CATEGORIES:${icsEscape(item.category)}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${icsEscape(item.title)}`,
      `TRIGGER:-PT${alarmMinutes}M`,
      "END:VALARM",
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}
function downloadIcs(items, filename) {
  const blob = new Blob([buildIcs(items)], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function webRegister(item) {
  // 웹에서 추가 직후 자동 등록: 일정/캘린더 방식 할 일은 .ics, 공유 방식 할 일은 리마인더 공유
  if (nativePlugin() || !db.settings.autoSync) return;
  if (item.type === "todo" && db.settings.todoSyncMode === "share") {
    await shareToReminder(item);
  } else if (item.type === "schedule" || db.settings.todoSyncMode === "calendar") {
    downloadIcs([item], `${item.title}.ics`);
    item.external.syncStatus = "shared";
    saveDb();
    await cloudUpsert(item);
    renderLists();
  }
}

// ---------- 자동 이월 ----------
async function applyCarryOver() {
  const moved = Core.carryOver(db, Core.dateKey(new Date()), currentUser?.id ?? null);
  if (!moved.length) return;
  saveDb();
  const msg = $("carryMsg");
  msg.hidden = false;
  msg.textContent = `미완료 할 일 ${moved.length}개를 오늘로 이월했어요.`;
  for (const item of moved) await syncItem(item); // 외부 알림 날짜도 오늘로 맞춤
}

// ---------- 관리자: 다른 사람 항목 조회·복사 ----------
async function copyToMine(source) {
  if (!isAdmin()) return;
  const ownerLabel = source.ownerName || "다른 사람";
  const copy = Core.normalizeItem({
    type: source.type,
    title: `[${ownerLabel}] ${source.title}`,
    memo: source.memo,
    category: source.category,
    date: source.date,
    startTime: source.startTime,
    endTime: source.endTime,
    dueTime: source.dueTime,
    minutes: source.minutes,
    done: false,
    ownerId: currentUser.id,
    sourceOwnerId: source.ownerId,
  });
  db.items.push(copy);
  saveDb();
  const savedToAccount = await cloudUpsert(copy, { notify: false });
  await syncItem(copy); // 내 캘린더/리마인더 연동 설정대로 등록
  if (nativePlugin() && copy.type === "todo" && db.settings.todoSyncMode === "share") {
    await shareToReminder(copy);
  }
  await webRegister(copy);
  renderLists();
  renderDbStats();
  if (!savedToAccount) {
    alert("이 기기에는 복사했지만 계정에 저장하지 못했어요. 로그인 상태를 확인해 주세요.");
  } else {
    alert(
      nativePlugin()
        ? "내 계정으로 복사했고, 내 캘린더/리마인더 연동 설정대로 등록했어요."
        : "내 계정으로 복사했어요. 일정은 내려받은 .ics 파일을 열면 삼성 캘린더에 등록되고, 할 일은 공유 화면에서 삼성 리마인더를 고르면 돼요."
    );
  }
}
function renderAdmin() {
  const userFilter = $("adminUserFilter");
  const selected = userFilter.value || "all";
  userFilter.innerHTML = "";
  const allOption = document.createElement("option");
  allOption.value = "all";
  allOption.textContent = "모든 사용자";
  userFilter.appendChild(allOption);
  for (const p of allProfiles.filter((p) => p.id !== currentUser.id)) {
    const option = document.createElement("option");
    option.value = p.id;
    option.textContent = p.display_name || p.email;
    userFilter.appendChild(option);
  }
  userFilter.value = [...userFilter.options].some((o) => o.value === selected)
    ? selected
    : "all";

  const type = $("adminTypeFilter").value;
  const others = db.items
    .filter((i) => i.ownerId && i.ownerId !== currentUser.id)
    .filter((i) => userFilter.value === "all" || i.ownerId === userFilter.value)
    .filter((i) => type === "all" || i.type === type)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));

  const ul = $("adminList");
  ul.innerHTML = "";
  for (const item of others) {
    const li = document.createElement("li");
    if (item.done) li.className = "done";
    const badge = document.createElement("span");
    badge.className = "cat-badge";
    badge.style.color = categoryColor(item.category);
    badge.textContent = item.category;
    const main = document.createElement("div");
    main.className = "item-main";
    const title = document.createElement("div");
    title.className = "task-text";
    title.textContent = `${item.type === "schedule" ? "📅" : "✅"} ${item.title}`;
    const meta = document.createElement("div");
    meta.className = "item-meta";
    meta.textContent = [
      item.ownerName || item.ownerId,
      item.date,
      item.startTime || item.dueTime,
      item.done ? "완료" : "",
    ].filter(Boolean).join(" · ");
    main.append(title, meta);
    const copyBtn = document.createElement("button");
    copyBtn.className = "small-btn";
    copyBtn.textContent = "내 캘린더/리마인더에 저장";
    copyBtn.onclick = () => copyToMine(item);
    li.append(badge, main, copyBtn);
    ul.appendChild(li);
  }
  $("adminEmpty").style.display = others.length ? "none" : "block";
}
$("adminUserFilter").onchange = renderAdmin;
$("adminTypeFilter").onchange = renderAdmin;
$("adminRefresh").onclick = async () => {
  await loadCloudData();
  renderAdmin();
  renderLists();
};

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
      await cloudUpsert(item);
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

  if (item.type === "todo" && !item.done && (db.settings.todoSyncMode === "share" || !nativePlugin())) {
    const share = document.createElement("button");
    share.className = "small-btn";
    share.textContent = "리마인더로 보내기";
    share.onclick = () => shareToReminder(item);
    li.appendChild(share);
  }
  if (!nativePlugin() && (item.type === "schedule" || (item.type === "todo" && !item.done))) {
    const icsBtn = document.createElement("button");
    icsBtn.className = "small-btn";
    icsBtn.textContent = "캘린더에 추가";
    icsBtn.title = ".ics 파일을 내려받아 열면 삼성 캘린더에 등록돼요";
    icsBtn.onclick = () => downloadIcs([item], `${item.title}.ics`);
    li.appendChild(icsBtn);
  }

  const del = document.createElement("button");
  del.className = "del";
  del.textContent = "✕";
  del.onclick = async () => {
    await unsyncItem(item);
    await cloudDelete(item);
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
  const mine = { ...db, items: db.items.filter(isMine) };
  const schedules = Core.itemsForDate(mine, date, { type: "schedule", category: categoryFilter });
  const todos = Core.itemsForDate(mine, date, { type: "todo", category: categoryFilter });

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
  const web = !nativePlugin();
  $("typeHint").textContent = isSchedule
    ? web
      ? "일정을 추가하면 .ics 파일이 내려받아져요. 파일을 열면 삼성 캘린더에 시작 10분 전 알림과 함께 등록돼요."
      : "일정은 카테고리에 연결된 캘린더에 시작 10분 전 알림과 함께 등록돼요. (삼성 캘린더에서 확인)"
    : db.settings.todoSyncMode === "share"
      ? "할 일은 저장 후 공유 화면에서 삼성 리마인더를 고르면 등록돼요."
      : web
        ? "할 일을 추가하면 알림 있는 .ics 파일이 내려받아져요. 파일을 열면 삼성 캘린더에 등록되고, '리마인더로 보내기'로 삼성 리마인더에도 보낼 수 있어요. 미완료면 다음 날로 이월돼요."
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
    ownerId: currentUser?.id || null,
  });
  db.items.push(item);
  saveDb();
  viewDate = new Date(item.date + "T00:00:00");
  $("itemTitle").value = "";
  $("itemMinutes").value = "";
  renderAll();
  renderDbStats();
  await cloudUpsert(item);
  await syncItem(item);
  if (nativePlugin() && item.type === "todo" && db.settings.todoSyncMode === "share" && db.settings.autoSync) {
    await shareToReminder(item);
  }
  await webRegister(item);
};

// ---------- 연동 설정 ----------
function renderSyncSettings() {
  $("autoSync").checked = db.settings.autoSync;
  $("todoSyncMode").value = db.settings.todoSyncMode;
  $("nativeStatus").textContent = nativePlugin()
    ? "Android 앱으로 실행 중이에요. 캘린더 권한을 허용하면 바로 자동 등록돼요."
    : "웹에서는 일정 추가 시 .ics 파일이 내려받아져요. 그 파일을 열면 삼성 캘린더에 등록돼요. 할 일은 '리마인더로 보내기'를 눌러 공유 화면에서 삼성 리마인더를 고르면 돼요. 브라우저 보안상 웹페이지가 삼성 앱에 직접 쓰지는 못해서, 파일 열기/공유 선택 한 번은 필요해요.";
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
    const defaultOption = document.createElement("option");
    defaultOption.value = "";
    defaultOption.textContent = "기본 캘린더";
    select.appendChild(defaultOption);
    for (const c of deviceCalendars) {
      const option = document.createElement("option");
      option.value = c.id;
      option.textContent = `${c.displayName} (${c.accountName})`;
      select.appendChild(option);
    }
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
$("exportIcs").onclick = () => {
  const mine = db.items.filter(isMine);
  if (!mine.length) return alert("내보낼 일정·할 일이 없어요.");
  downloadIcs(mine, "스터디플래너-전체.ics");
  alert(`일정·할 일 ${mine.length}개를 .ics 파일로 내려받았어요. 파일을 열면 삼성 캘린더에 한 번에 등록돼요.`);
};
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
  const todos = db.items.filter((i) => i.type === "todo" && isMine(i));
  const schedules = db.items.filter((i) => i.type === "schedule" && isMine(i));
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
  await refreshSession(); // 로그인 상태면 계정 데이터 불러오기
  renderSyncSettings();
  renderDday();
  renderTimer();
  renderWeek();
  renderDbStats();
})();
document.addEventListener("visibilitychange", async () => {
  if (!document.hidden) { await applyCarryOver(); renderLists(); }
});
