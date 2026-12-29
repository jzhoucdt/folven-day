package io.dailyos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.util.Locale
import java.util.TimeZone

class NotificationActionReceiverTest {
    @Test
    fun formatsUtcIsoTimestampWithMillisecondPrecisionRegardlessOfDefaultTimezone() {
        val originalTimeZone = TimeZone.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Tokyo"))
            assertEquals("1970-01-01T00:00:00.000Z", formatUtcIsoTimestamp(0L))
            assertEquals(
                "2026-12-02T21:15:04.007Z",
                formatUtcIsoTimestamp(Instant.parse("2026-12-02T21:15:04.007Z").toEpochMilli()),
            )
            assertEquals(
                "2026-12-02T23:59:59.999Z",
                formatUtcIsoTimestamp(Instant.parse("2026-12-02T23:59:59.999Z").toEpochMilli()),
            )
        } finally {
            TimeZone.setDefault(originalTimeZone)
        }
    }

    @Test
    fun formatsAsciiDigitsUnderNonLatinDefaultLocale() {
        val originalLocale = Locale.getDefault()
        val originalTimeZone = TimeZone.getDefault()
        try {
            Locale.setDefault(Locale.forLanguageTag("ar-EG"))
            TimeZone.setDefault(TimeZone.getTimeZone("Africa/Cairo"))
            val formatted = formatUtcIsoTimestamp(Instant.parse("2026-07-19T08:05:09.042Z").toEpochMilli())
            assertEquals("2026-07-19T08:05:09.042Z", formatted)
            assertTrue(formatted.all { it.code in 0x20..0x7E })
        } finally {
            Locale.setDefault(originalLocale)
            TimeZone.setDefault(originalTimeZone)
        }
    }
}
