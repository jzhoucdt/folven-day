package io.dailyos.app

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.util.Locale
import java.util.TimeZone

class ReminderTest {
    private val utc = TimeZone.getTimeZone("UTC")
    private val zhStrings = defaultReminderTimeStrings(Locale.SIMPLIFIED_CHINESE)
    private val enStrings = defaultReminderTimeStrings(Locale.US)

    @Test
    fun timedNotificationsDisplayTheTaskStartForBothAlertTimes() {
        val start = millis("2026-12-02T21:15:00Z")
        for (trigger in listOf(millis("2026-12-02T21:10:00Z"), start)) {
            val reminder = JSONObject().put("at", trigger).put("displayAt", start)
            assertEquals("今天, 21:15", formatReminderTime(reminder, trigger, utc, zhStrings, Locale.SIMPLIFIED_CHINESE))
            assertEquals("Today, 21:15", formatReminderTime(reminder, trigger, utc, enStrings, Locale.US))
        }
    }

    @Test
    fun allDayNotificationDisplaysTheStartDateInTheTaskTimezone() {
        val now = millis("2026-12-03T00:10:00Z")
        val start = millis("2026-12-03T05:00:00Z")
        val reminder = JSONObject().put("at", now).put("displayAt", start)
            .put("isAllDay", true).put("displayTimezone", "America/New_York")
        assertEquals("明天, 全天", formatReminderTime(reminder, now, utc, zhStrings, Locale.SIMPLIFIED_CHINESE))
        assertEquals("12月3日, 全天", formatReminderTime(reminder, millis("2026-12-01T12:00:00Z"), utc, zhStrings, Locale.SIMPLIFIED_CHINESE))
        assertEquals("Tomorrow, All day", formatReminderTime(reminder, now, utc, enStrings, Locale.US))
        assertEquals("Dec 3, All day", formatReminderTime(reminder, millis("2026-12-01T12:00:00Z"), utc, enStrings, Locale.US))
    }

    @Test
    fun snoozeKeepsTheTaskDisplayTimeAndLegacySnoozeCanStillDisplay() {
        val now = millis("2026-12-02T21:30:00Z")
        val start = millis("2026-12-02T21:15:00Z")
        val snoozed = JSONObject().put("id", "snooze:task").put("at", now)
        assertEquals("今天, 21:30", formatReminderTime(snoozed, now, utc, zhStrings, Locale.SIMPLIFIED_CHINESE))
        snoozed.put("displayAt", start)
        assertEquals("今天, 21:15", formatReminderTime(snoozed, now, utc, zhStrings, Locale.SIMPLIFIED_CHINESE))
        assertEquals("Today, 21:15", formatReminderTime(snoozed, now, utc, enStrings, Locale.US))
    }

    @Test
    fun obsoleteTaskScheduleIsIdentifiedWithoutDroppingSnoozesOrCorrectedSchedules() {
        val legacy = JSONObject().put("id", "task:5").put("at", 10_000L).put("generation", "legacy")
        val snoozed = JSONObject().put("id", "snooze:task").put("at", 10_000L)
        val corrected = JSONObject(legacy.toString()).put("at", 7_000L).put("displayAt", 8_000L)
        assertTrue(ReminderSchedule.isLegacyTaskAlarm(legacy))
        assertFalse(ReminderSchedule.isLegacyTaskAlarm(snoozed))
        assertFalse(ReminderSchedule.isLegacyTaskAlarm(corrected))
    }

    @Test
    fun onlyCurrentGenerationAndTriggerCanDeliverAfterReplacementOrRetry() {
        val reminder = JSONObject().put("id", "task:5").put("at", 7_000L)
            .put("displayAt", 8_000L).put("generation", "corrected")
        assertFalse(ReminderSchedule.matchesDelivery(reminder, "old", 10_000L, 10_000L))
        assertFalse(ReminderSchedule.matchesDelivery(reminder, "corrected", 10_000L, 10_000L))
        assertFalse(ReminderSchedule.matchesDelivery(reminder, "corrected", 7_000L, 6_999L))
        assertTrue(ReminderSchedule.matchesDelivery(reminder, "corrected", 7_000L, 7_000L))

        reminder.put("nextAlertAt", 67_000L)
        assertFalse(ReminderSchedule.matchesDelivery(reminder, "corrected", 7_000L, 67_000L))
        assertTrue(ReminderSchedule.matchesDelivery(reminder, "corrected", 67_000L, 67_000L))
    }

    @Test
    fun habitCheckinIdMatchesDeterministicUuidContract() {
        val id = NotificationActionReceiver.habitCheckinId("habit-1", "2026-12-25")
        val same = NotificationActionReceiver.habitCheckinId("habit-1", "2026-12-25")
        val otherDay = NotificationActionReceiver.habitCheckinId("habit-1", "2026-12-26")
        assertEquals(id, same)
        assertFalse(id == otherDay)
        assertTrue(Regex("^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").matches(id))
    }

    @Test
    fun completionMutationsRouteHabitCheckinsSeparatelyFromTasks() {
        val nowIso = "2026-12-25T09:00:00.000Z"
        val habitMutation = NotificationActionReceiver.buildHabitCheckinMutation(
            habitId = "habit-42",
            checkinDate = "2026-12-25",
            timezone = "Asia/Shanghai",
            version = 0,
            currentCount = 0,
            nowIso = nowIso,
            mutationId = "mut-habit",
        )
        assertEquals("habit_checkin", habitMutation.getString("entity_type"))
        assertEquals(
            NotificationActionReceiver.habitCheckinId("habit-42", "2026-12-25"),
            habitMutation.getString("entity_id"),
        )
        assertEquals("upsert", habitMutation.getString("op"))
        assertTrue(habitMutation.isNull("base_version"))
        val habitPayload = habitMutation.getJSONObject("payload")
        assertEquals("habit-42", habitPayload.getString("habit_id"))
        assertEquals("2026-12-25", habitPayload.getString("checkin_date"))
        assertEquals("Asia/Shanghai", habitPayload.getString("timezone"))
        assertEquals(1, habitPayload.getInt("count"))

        val partialHabitMutation = NotificationActionReceiver.buildHabitCheckinMutation(
            habitId = "habit-42",
            checkinDate = "2026-12-25",
            timezone = "Asia/Shanghai",
            version = 3,
            currentCount = 2,
            nowIso = nowIso,
            mutationId = "mut-habit-2",
        )
        assertEquals(3, partialHabitMutation.getInt("base_version"))
        assertEquals(3, partialHabitMutation.getJSONObject("payload").getInt("count"))

        val taskMutation = NotificationActionReceiver.buildTaskCompletionMutation(
            taskId = "task-7",
            version = 5,
            nowIso = nowIso,
            mutationId = "mut-task",
        )
        assertEquals("task", taskMutation.getString("entity_type"))
        assertEquals("task-7", taskMutation.getString("entity_id"))
        assertEquals(5, taskMutation.getInt("base_version"))
        assertEquals("completed", taskMutation.getJSONObject("payload").getString("status"))
    }

    private fun millis(iso: String): Long = Instant.parse(iso).toEpochMilli()
}
