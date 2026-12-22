package kr.apricity.studyplanner

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Intent
import android.provider.CalendarContract
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.util.TimeZone

/**
 * 휴대폰 캘린더(삼성 캘린더가 표시하는 캘린더 포함)에 일정을 직접 등록하는 플러그인.
 *
 * - 일정: 카테고리에 연결된 calendarId에 등록 → 삼성 캘린더에서 카테고리별로 나뉘어 보임
 * - 할 일: 알림 있는 일정으로 등록하거나, 삼성 리마인더로 공유(사용자 확인 필요)
 *   삼성 리마인더는 일반 앱이 직접 삽입하는 공개 API가 없어서 이 두 방식만 가능하다.
 */
@CapacitorPlugin(
    name = "PlannerCalendar",
    permissions = [
        Permission(
            strings = [Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR],
            alias = "calendar"
        )
    ]
)
class PlannerCalendarPlugin : Plugin() {

    private fun ensurePermission(call: PluginCall, method: String): Boolean {
        if (getPermissionState("calendar") == PermissionState.GRANTED) return true
        requestPermissionForAlias("calendar", call, "permissionCallback")
        return false
    }

    @PermissionCallback
    private fun permissionCallback(call: PluginCall) {
        if (getPermissionState("calendar") != PermissionState.GRANTED) {
            call.reject("캘린더 권한이 허용되지 않았어요.")
            return
        }
        when (call.methodName) {
            "listCalendars" -> listCalendars(call)
            "upsertEvent" -> upsertEvent(call)
            "deleteEvent" -> deleteEvent(call)
            else -> call.reject("알 수 없는 메서드")
        }
    }

    @PluginMethod
    fun listCalendars(call: PluginCall) {
        if (!ensurePermission(call, "listCalendars")) return
        val projection = arrayOf(
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
            CalendarContract.Calendars.ACCOUNT_NAME,
            CalendarContract.Calendars.ACCOUNT_TYPE,
            CalendarContract.Calendars.CALENDAR_COLOR,
            CalendarContract.Calendars.IS_PRIMARY
        )
        val result = JSArray()
        context.contentResolver.query(
            CalendarContract.Calendars.CONTENT_URI, projection, null, null, null
        )?.use { cursor ->
            while (cursor.moveToNext()) {
                val item = JSObject()
                item.put("id", cursor.getLong(0))
                item.put("displayName", cursor.getString(1) ?: "")
                item.put("accountName", cursor.getString(2) ?: "")
                item.put("accountType", cursor.getString(3) ?: "")
                item.put("color", cursor.getInt(4))
                item.put("isPrimary", cursor.getInt(5) == 1)
                result.put(item)
            }
        }
        val ret = JSObject()
        ret.put("calendars", result)
        call.resolve(ret)
    }

    @PluginMethod
    fun upsertEvent(call: PluginCall) {
        if (!ensurePermission(call, "upsertEvent")) return
        val title = call.getString("title") ?: return call.reject("제목이 없어요.")
        val begin = call.getLong("begin") ?: return call.reject("시작 시각이 없어요.")
        val end = call.getLong("end") ?: (begin + 60 * 60 * 1000)
        val alarmMinutes = call.getInt("alarmMinutes") ?: 10
        val existingId = if (call.hasOption("eventId") && !call.getData().isNull("eventId")) {
            call.getLong("eventId")
        } else null

        val values = ContentValues().apply {
            put(CalendarContract.Events.TITLE, title)
            put(CalendarContract.Events.DESCRIPTION, call.getString("description") ?: "")
            put(CalendarContract.Events.DTSTART, begin)
            put(CalendarContract.Events.DTEND, end)
            put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().id)
            put(CalendarContract.Events.HAS_ALARM, 1)
        }

        val resolver = context.contentResolver
        val eventId: Long
        if (existingId != null) {
            val uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, existingId)
            val updated = resolver.update(uri, values, null, null)
            eventId = if (updated > 0) existingId else insertEvent(call, values)
        } else {
            eventId = insertEvent(call, values)
        }
        if (eventId <= 0) return call.reject("캘린더 등록에 실패했어요.")

        // 기존 알림을 지우고 다시 건다 (이월 등으로 시각이 바뀐 경우 포함)
        resolver.delete(
            CalendarContract.Reminders.CONTENT_URI,
            "${CalendarContract.Reminders.EVENT_ID} = ?",
            arrayOf(eventId.toString())
        )
        val reminder = ContentValues().apply {
            put(CalendarContract.Reminders.EVENT_ID, eventId)
            put(CalendarContract.Reminders.MINUTES, alarmMinutes)
            put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT)
        }
        resolver.insert(CalendarContract.Reminders.CONTENT_URI, reminder)

        val ret = JSObject()
        ret.put("eventId", eventId)
        call.resolve(ret)
    }

    private fun insertEvent(call: PluginCall, values: ContentValues): Long {
        val calendarId = if (call.hasOption("calendarId") && !call.getData().isNull("calendarId")) {
            call.getLong("calendarId")
        } else null
        values.put(CalendarContract.Events.CALENDAR_ID, calendarId ?: primaryCalendarId())
        val uri = context.contentResolver.insert(CalendarContract.Events.CONTENT_URI, values)
        return uri?.lastPathSegment?.toLongOrNull() ?: -1
    }

    private fun primaryCalendarId(): Long {
        val projection = arrayOf(
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.IS_PRIMARY
        )
        var first = -1L
        context.contentResolver.query(
            CalendarContract.Calendars.CONTENT_URI, projection, null, null, null
        )?.use { cursor ->
            while (cursor.moveToNext()) {
                if (first < 0) first = cursor.getLong(0)
                if (cursor.getInt(1) == 1) return cursor.getLong(0)
            }
        }
        return first
    }

    @PluginMethod
    fun deleteEvent(call: PluginCall) {
        if (!ensurePermission(call, "deleteEvent")) return
        val eventId = call.getLong("eventId") ?: return call.reject("eventId가 없어요.")
        val uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId)
        context.contentResolver.delete(uri, null, null)
        call.resolve()
    }

    /**
     * 삼성 리마인더로 공유한다. 직접 삽입 API가 없어서
     * 리마인더 앱 화면에서 사용자가 저장 버튼을 눌러야 최종 등록된다.
     */
    @PluginMethod
    fun shareToReminder(call: PluginCall) {
        val title = call.getString("title") ?: ""
        val text = call.getString("text") ?: title
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_TEXT, text)
            setPackage("com.samsung.android.app.reminder")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val ret = JSObject()
        try {
            context.startActivity(intent)
            ret.put("opened", "samsung-reminder")
        } catch (e: Exception) {
            val chooser = Intent.createChooser(
                Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    putExtra(Intent.EXTRA_TEXT, text)
                },
                "리마인더로 보내기"
            ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            context.startActivity(chooser)
            ret.put("opened", "chooser")
        }
        call.resolve(ret)
    }
}
