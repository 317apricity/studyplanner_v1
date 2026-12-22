"use strict";
/*
 * 스터디 플래너 코어 로직 (브라우저 + Node 공용)
 * - 일정(schedule)과 할 일(todo)을 분리한다.
 * - 모든 항목은 날짜가 지나도 삭제되지 않고 누적 저장된다.
 * - 미완료 할 일은 오늘 날짜로 자동 이월된다. 일정은 이월하지 않는다.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PlannerCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  const DEFAULT_CATEGORIES = [
    { name: "공부", color: "#6ea8fe" },
    { name: "수업", color: "#7ee0a3" },
    { name: "개인", color: "#f2c94c" },
    { name: "건강", color: "#ff9e9e" },
    { name: "기타", color: "#c4b5fd" },
  ];

  function dateKey(d) {
    const x = d instanceof Date ? d : new Date(d);
    const p = (n) => String(n).padStart(2, "0");
    return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
  }

  function emptyDb() {
    return {
      version: 2,
      items: [], // 일정 + 할 일 전체 누적
      categories: structuredCloneSafe(DEFAULT_CATEGORIES),
      studyLog: {}, // { "YYYY-MM-DD": 분 }
      dday: null,
      settings: {
        autoSync: true,
        // todoSyncMode: "calendar" = 카테고리 캘린더에 알림 있는 일정으로 자동 등록
        //               "share"    = 삼성 리마인더로 공유(사용자 확인 필요)
        //               "none"     = 앱 내부에만 저장
        todoSyncMode: "calendar",
        calendarByCategory: {}, // { 카테고리명: calendarId }
        defaultCalendarId: null,
      },
      history: [], // 이월·완료 등 누적 기록
    };
  }

  function structuredCloneSafe(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function normalizeItem(raw) {
    const now = new Date().toISOString();
    return {
      id: raw.id || `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: raw.type === "schedule" ? "schedule" : "todo",
      title: String(raw.title || "").trim(),
      memo: raw.memo || "",
      category: raw.category || "기타",
      date: raw.date || dateKey(new Date()),
      startTime: raw.startTime || "", // 일정 시작 HH:MM
      endTime: raw.endTime || "", // 일정 종료 HH:MM
      dueTime: raw.dueTime || "", // 할 일 알림 시각 HH:MM
      minutes: Number(raw.minutes) || null, // 목표 시간(분)
      done: Boolean(raw.done),
      createdAt: raw.createdAt || now,
      updatedAt: raw.updatedAt || now,
      originalDate: raw.originalDate || raw.date || dateKey(new Date()),
      carryCount: Number(raw.carryCount) || 0,
      completedAt: raw.completedAt || null,
      ownerId: raw.ownerId || null, // 로그인 계정 id (로컬 모드에서는 null)
      ownerName: raw.ownerName || "", // 관리자 화면 표시용
      sourceOwnerId: raw.sourceOwnerId || null, // 관리자가 복사한 원본 주인
      external: raw.external || {
        calendarEventId: null,
        syncStatus: "local", // local | synced | error | shared
        lastSyncedAt: null,
        error: null,
      },
    };
  }

  /** v1 데이터(planner.tasks 등)를 v2 DB로 변환 */
  function migrateV1({ tasks, studyLog, dday }) {
    const db = emptyDb();
    db.studyLog = studyLog || {};
    db.dday = dday || null;
    for (const [date, list] of Object.entries(tasks || {})) {
      for (const t of list || []) {
        db.items.push(
          normalizeItem({
            id: `v1-${t.id}`,
            type: "todo",
            title: t.text,
            category: t.subject || "공부",
            date,
            minutes: t.minutes,
            done: t.done,
          })
        );
        if (t.subject && !db.categories.some((c) => c.name === t.subject)) {
          db.categories.push({ name: t.subject, color: "#9aa4b2" });
        }
      }
    }
    return db;
  }

  /**
   * 미완료 할 일을 오늘로 이월한다.
   * - 완료된 할 일과 일정은 건드리지 않는다(누적 기록으로 남는다).
   * - 반환: 이월된 항목 배열
   */
  function carryOver(db, today = dateKey(new Date()), ownerId = undefined) {
    const moved = [];
    for (const item of db.items) {
      // ownerId를 주면 그 사람 항목만 이월한다(관리자가 남의 할 일을 건드리지 않게).
      // 주인 없는 로컬 항목은 내 것으로 보고 함께 이월한다.
      if (ownerId !== undefined && item.ownerId && item.ownerId !== ownerId) continue;
      if (ownerId === null && item.ownerId) continue;
      if (item.type === "todo" && !item.done && item.date < today) {
        const from = item.date;
        item.date = today;
        item.carryCount += 1;
        item.updatedAt = new Date().toISOString();
        if (item.external) item.external.syncStatus = "local"; // 외부 일정도 다시 맞춰야 함
        db.history.push({
          at: new Date().toISOString(),
          kind: "carry-over",
          itemId: item.id,
          title: item.title,
          from,
          to: today,
          carryCount: item.carryCount,
        });
        moved.push(item);
      }
    }
    return moved;
  }

  function itemsForDate(db, date, { type = null, category = "전체" } = {}) {
    return db.items
      .filter((i) => i.date === date)
      .filter((i) => !type || i.type === type)
      .filter((i) => category === "전체" || i.category === category)
      .sort((a, b) => {
        const ta = a.startTime || a.dueTime || "99:99";
        const tb = b.startTime || b.dueTime || "99:99";
        return ta.localeCompare(tb) || a.createdAt.localeCompare(b.createdAt);
      });
  }

  /** 외부 캘린더 등록용 시작/종료 시각(ms) 계산 */
  function eventTimes(item) {
    const day = item.date;
    if (item.type === "schedule") {
      const start = new Date(`${day}T${item.startTime || "09:00"}:00`);
      let end = new Date(`${day}T${item.endTime || ""}:00`);
      if (!item.endTime || Number.isNaN(end) || end <= start) {
        end = new Date(start.getTime() + (item.minutes || 60) * 60000);
      }
      return { begin: start.getTime(), end: end.getTime(), alarmMinutes: 10 };
    }
    const start = new Date(`${day}T${item.dueTime || "09:00"}:00`);
    const end = new Date(start.getTime() + (item.minutes || 30) * 60000);
    return { begin: start.getTime(), end: end.getTime(), alarmMinutes: 0 };
  }

  return {
    DEFAULT_CATEGORIES,
    dateKey,
    emptyDb,
    normalizeItem,
    migrateV1,
    carryOver,
    itemsForDate,
    eventTimes,
  };
});
