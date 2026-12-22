"use strict";

// ---------- 상태 ----------
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  },
  set(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
};

let tasks = store.get("planner.tasks", {});      // { "2026-12-23": [ {id, subject, text, minutes, done} ] }
let studyLog = store.get("planner.study", {});   // { "2026-12-23": 분 }
let dday = store.get("planner.dday", null);      // { name, date }

let viewDate = new Date();
const $ = (id) => document.getElementById(id);
const keyOf = (d) => d.toLocaleDateString("sv-SE"); // YYYY-MM-DD (로컬 기준)

// ---------- 날짜 ----------
function renderDate() {
  const days = ["일", "월", "화", "수", "목", "금", "토"];
  $("dateLabel").textContent =
    `${viewDate.getFullYear()}년 ${viewDate.getMonth() + 1}월 ${viewDate.getDate()}일 (${days[viewDate.getDay()]})`;
}
$("prevDay").onclick = () => { viewDate.setDate(viewDate.getDate() - 1); renderAll(); };
$("nextDay").onclick = () => { viewDate.setDate(viewDate.getDate() + 1); renderAll(); };
$("todayBtn").onclick = () => { viewDate = new Date(); renderAll(); };

// ---------- D-day ----------
function renderDday() {
  if (!dday) { $("ddayResult").textContent = ""; return; }
  $("ddayName").value = dday.name;
  $("ddayDate").value = dday.date;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const target = new Date(dday.date + "T00:00:00");
  const diff = Math.round((target - today) / 86400000);
  const label = diff > 0 ? `D-${diff}` : diff === 0 ? "D-Day!" : `D+${-diff}`;
  $("ddayResult").textContent = `${dday.name}까지 ${label}`;
}
$("ddaySave").onclick = () => {
  const name = $("ddayName").value.trim();
  const date = $("ddayDate").value;
  if (!name || !date) return alert("목표 이름과 날짜를 입력하세요.");
  dday = { name, date };
  store.set("planner.dday", dday);
  renderDday();
};

// ---------- 할 일 ----------
function renderTasks() {
  const list = tasks[keyOf(viewDate)] || [];
  const ul = $("taskList");
  ul.innerHTML = "";
  $("emptyMsg").style.display = list.length ? "none" : "block";

  for (const task of list) {
    const li = document.createElement("li");
    if (task.done) li.className = "done";

    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = task.done;
    check.onchange = () => { task.done = check.checked; saveTasks(); renderTasks(); };

    const subject = document.createElement("span");
    subject.className = "subject";
    subject.textContent = task.subject;

    const text = document.createElement("span");
    text.className = "task-text";
    text.textContent = task.text;

    const min = document.createElement("span");
    min.className = "task-min";
    min.textContent = task.minutes ? `${task.minutes}분` : "";

    const del = document.createElement("button");
    del.className = "del";
    del.textContent = "✕";
    del.onclick = () => {
      tasks[keyOf(viewDate)] = list.filter((t) => t.id !== task.id);
      saveTasks(); renderTasks();
    };

    li.append(check, subject, text, min, del);
    ul.appendChild(li);
  }

  const done = list.filter((t) => t.done).length;
  const pct = list.length ? Math.round((done / list.length) * 100) : 0;
  $("progressFill").style.width = pct + "%";
  $("progressText").textContent = `${pct}% (${done}/${list.length})`;
}
function saveTasks() { store.set("planner.tasks", tasks); }

$("taskForm").onsubmit = (e) => {
  e.preventDefault();
  const key = keyOf(viewDate);
  tasks[key] = tasks[key] || [];
  tasks[key].push({
    id: Date.now(),
    subject: $("taskSubject").value,
    text: $("taskInput").value.trim(),
    minutes: Number($("taskMinutes").value) || null,
    done: false,
  });
  saveTasks();
  $("taskInput").value = "";
  $("taskMinutes").value = "";
  renderTasks();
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
function stopTimer() { clearInterval(timerId); timerId = null; }
$("timerStart").onclick = () => {
  if (timerId) return;
  timerId = setInterval(() => {
    remainSec--;
    if (remainSec <= 0) {
      stopTimer();
      remainSec = 0;
      const key = keyOf(new Date());
      studyLog[key] = (studyLog[key] || 0) + timerMinutes;
      store.set("planner.study", studyLog);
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
    return { date: d, minutes: studyLog[keyOf(d)] || 0 };
  });
  const max = Math.max(...week.map((w) => w.minutes), 60);

  for (const { date, minutes } of week) {
    const col = document.createElement("div");
    col.className = "day-col" + (keyOf(date) === keyOf(today) ? " today" : "");
    col.innerHTML = `
      <span class="day-min">${minutes ? minutes + "분" : ""}</span>
      <div class="day-bar" style="height:${(minutes / max) * 100}px"></div>
      <span class="day-label">${days[date.getDay()]}</span>`;
    chart.appendChild(col);
  }
  const total = week.reduce((sum, w) => sum + w.minutes, 0);
  $("weekTotal").textContent =
    `이번 주 총 ${Math.floor(total / 60)}시간 ${total % 60}분 공부했어요`;
}

// ---------- 시작 ----------
function renderAll() { renderDate(); renderTasks(); }
renderAll();
renderDday();
renderTimer();
renderWeek();
