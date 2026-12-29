package io.dailyos.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

class NotificationActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.getStringExtra("action") ?: return
        val id = intent.getStringExtra("id") ?: intent.data?.pathSegments?.firstOrNull()
        if (id != null && !ReminderSchedule.cancel(context, id, intent.getStringExtra("generation").orEmpty())) return
        if (action == DISMISS) return

        val taskId = intent.getStringExtra("taskId") ?: return
        val entityType = intent.getStringExtra("entityType")?.takeIf { it.isNotBlank() } ?: ENTITY_TASK
        val entityId = intent.getStringExtra("entityId")?.takeIf { it.isNotBlank() } ?: taskId
        val notificationId = intent.getIntExtra("notificationId", id?.hashCode() ?: entityId.hashCode())
        NotificationManagerCompat.from(context).cancel(notificationId)
        if (action == SNOOZE) {
            val snoozeAt = Calendar.getInstance().apply { add(Calendar.MINUTE, 15) }.timeInMillis
            val snoozeId = if (entityType == ENTITY_HABIT) "snooze:habit:$entityId" else "snooze:$taskId"
            val snoozed = JSONObject().put("id", snoozeId).put("taskId", taskId)
                .put("entityType", entityType).put("entityId", entityId)
                .put("title", intent.getStringExtra("title")).put("body", intent.getStringExtra("body"))
                .put("note", intent.getStringExtra("note")).put("persistent", intent.getBooleanExtra("persistent", false))
                .put("version", intent.getIntExtra("version", 0)).put("at", snoozeAt)
                .put("checkinCount", intent.getIntExtra("checkinCount", 0))
                .put("targetCount", intent.getIntExtra("targetCount", 1))
                .put("isAllDay", intent.getBooleanExtra("isAllDay", false))
            if (intent.hasExtra("displayAt")) snoozed.put("displayAt", intent.getLongExtra("displayAt", 0L))
            intent.getStringExtra("displayTimezone")?.let { snoozed.put("displayTimezone", it) }
            ReminderSchedule.schedule(context, snoozed)
        } else if (action == COMPLETE) {
            if (entityType == ENTITY_HABIT) {
                synchronized(DailyOSStore.lock) {
                    val prefs = DailyOSStore.prefs(context)
                    if (prefs.getString("session_id", null) == null) return
                    val nowDate = Date()
                    val mutation = buildHabitCheckinMutation(
                        habitId = entityId,
                        checkinDate = localDateKey(nowDate),
                        timezone = TimeZone.getDefault().id,
                        version = intent.getIntExtra("version", 0),
                        currentCount = intent.getIntExtra("checkinCount", 0),
                        nowIso = formatUtcIsoTimestamp(nowDate.time),
                    )
                    val queue = DailyOSStore.outbox(context).put(mutation)
                    DailyOSStore.saveOutbox(context, queue)
                }
                OutboxSyncWorker.enqueue(context)
                return
            }
            synchronized(DailyOSStore.lock) {
                val prefs = DailyOSStore.prefs(context)
                if (prefs.getString("session_id", null) == null) return
                val tasks = runCatching { JSONArray(prefs.getString("widget_tasks", "[]")) }.getOrDefault(JSONArray())
                val task = (0 until tasks.length()).mapNotNull(tasks::optJSONObject).find { it.optString("id") == entityId }
                if (task?.optBoolean("completed") == true) return
                task?.put("completed", true)
                val version = task?.optInt("version") ?: intent.getIntExtra("version", 0)
                val mutation = buildTaskCompletionMutation(
                    taskId = entityId,
                    version = version,
                    nowIso = formatUtcIsoTimestamp(),
                )
                val queue = DailyOSStore.outbox(context).put(mutation)
                DailyOSStore.saveOutbox(context, queue)
                prefs.edit().putString("widget_tasks", tasks.toString()).commit()
            }
            OutboxSyncWorker.enqueue(context)
            TodayTasksWidgetProvider.refresh(context)
        }
    }

    companion object {
        internal const val COMPLETE = "complete"
        internal const val SNOOZE = "snooze"
        internal const val DISMISS = "dismiss"
        internal const val ENTITY_TASK = "task"
        internal const val ENTITY_HABIT = "habit"

        internal fun localDateKey(date: Date, zone: TimeZone = TimeZone.getDefault()): String =
            SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = zone }.format(date)

        /** Matches the deterministic UUID derived in frontend viewData.ts and backend sync_engine.py. */
        internal fun habitCheckinId(habitId: String, checkinDate: String): String {
            val digest = MessageDigest.getInstance("SHA-256")
                .digest("dailyos:habit-checkin:$habitId:$checkinDate".toByteArray(Charsets.UTF_8))
                .copyOf(16)
            digest[6] = ((digest[6].toInt() and 0x0f) or 0x80).toByte()
            digest[8] = ((digest[8].toInt() and 0x3f) or 0x80).toByte()
            val hex = digest.joinToString("") { "%02x".format(it) }
            return "${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20, 32)}"
        }

        internal fun buildTaskCompletionMutation(
            taskId: String,
            version: Int,
            nowIso: String,
            mutationId: String = UUID.randomUUID().toString(),
        ): JSONObject = JSONObject()
            .put("client_mutation_id", mutationId)
            .put("entity_type", "task")
            .put("entity_id", taskId)
            .put("op", "upsert")
            .put("base_version", if (version > 0) version else JSONObject.NULL)
            .put("payload", JSONObject().put("status", "completed").put("completed_at", nowIso))
            .put("created_at", nowIso)

        internal fun buildHabitCheckinMutation(
            habitId: String,
            checkinDate: String,
            timezone: String,
            version: Int,
            currentCount: Int,
            nowIso: String,
            mutationId: String = UUID.randomUUID().toString(),
        ): JSONObject {
            val nextCount = (currentCount + 1).coerceAtLeast(1)
            return JSONObject()
                .put("client_mutation_id", mutationId)
                .put("entity_type", "habit_checkin")
                .put("entity_id", habitCheckinId(habitId, checkinDate))
                .put("op", "upsert")
                .put("base_version", if (version > 0) version else JSONObject.NULL)
                .put(
                    "payload",
                    JSONObject()
                        .put("habit_id", habitId)
                        .put("checkin_date", checkinDate)
                        .put("timezone", timezone)
                        .put("count", nextCount),
                )
                .put("created_at", nowIso)
        }
    }
}

internal fun formatUtcIsoTimestamp(timestampMs: Long = System.currentTimeMillis()): String =
    SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
        timeZone = TimeZone.getTimeZone("UTC")
    }.format(Date(timestampMs))
