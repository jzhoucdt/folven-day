package io.dailyos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class FileExportPluginTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun sanitizesPathSeparatorsTraversalAndControlCharacters() {
        assertEquals("folven-day-2026-12-28.json", FileExportPlugin.sanitizeFilename("folven-day-2026-12-28.json"))
        assertEquals("项目计划.pdf", FileExportPlugin.sanitizeFilename("项目计划.pdf"))
        assertEquals("etc_passwd", FileExportPlugin.sanitizeFilename("../../etc/passwd"))
        assertEquals("nested_report.csv", FileExportPlugin.sanitizeFilename("..\\nested\\report.csv"))
        assertEquals("clean_name.ics", FileExportPlugin.sanitizeFilename("clean\u0000\n\r\t_name\u007f.ics"))
        assertEquals("a_b_c_.txt", FileExportPlugin.sanitizeFilename("a:b*c?.txt"))
    }

    @Test
    fun fallsBackToDefaultFilenameWhenEmptyOrOnlyDots() {
        assertEquals(FileExportPlugin.DEFAULT_FILENAME, FileExportPlugin.sanitizeFilename(null))
        assertEquals(FileExportPlugin.DEFAULT_FILENAME, FileExportPlugin.sanitizeFilename("   "))
        assertEquals(FileExportPlugin.DEFAULT_FILENAME, FileExportPlugin.sanitizeFilename("..."))
        assertEquals(FileExportPlugin.DEFAULT_FILENAME, FileExportPlugin.sanitizeFilename("\u0000\u001f"))
    }

    @Test
    fun truncatesOverlongFilenamesWhilePreservingExtension() {
        val longName = "${"a".repeat(250)}.json"
        val sanitized = FileExportPlugin.sanitizeFilename(longName)
        assertTrue(sanitized.length <= FileExportPlugin.MAX_FILENAME_LENGTH)
        assertTrue(sanitized.endsWith(".json"))
    }

    @Test
    fun normalizesMimeTypesAndStripsCharsetParameters() {
        assertEquals("text/csv", FileExportPlugin.normalizeMimeType("text/csv;charset=utf-8"))
        assertEquals("application/json", FileExportPlugin.normalizeMimeType(" Application/JSON ; charset=UTF-8 "))
        assertEquals("text/calendar", FileExportPlugin.normalizeMimeType("text/calendar"))
        assertEquals(FileExportPlugin.DEFAULT_MIME_TYPE, FileExportPlugin.normalizeMimeType(null))
        assertEquals(FileExportPlugin.DEFAULT_MIME_TYPE, FileExportPlugin.normalizeMimeType(""))
        assertEquals(FileExportPlugin.DEFAULT_MIME_TYPE, FileExportPlugin.normalizeMimeType("invalid"))
    }

    @Test
    fun resolvesExportFileStrictlyInsideExportsDirectory() {
        val exportDir = File(tempFolder.root, FileExportPlugin.EXPORTS_DIR_NAME).apply { mkdirs() }
        val resolved = FileExportPlugin.resolveExportFile(exportDir, "../../../secret.txt")
        assertEquals(exportDir.canonicalFile, resolved.canonicalFile.parentFile)
        assertEquals("secret.txt", resolved.name)
    }

    @Test
    fun cleansUpExpiredAndOverflowCacheFiles() {
        val cacheDir = tempFolder.root
        val exportDir = File(cacheDir, FileExportPlugin.EXPORTS_DIR_NAME).apply { mkdirs() }
        val now = 10_000_000L

        val expiredFile = File(exportDir, "old.json").apply {
            writeText("{}")
            setLastModified(now - FileExportPlugin.EXPORT_CACHE_MAX_AGE_MS - 1_000L)
        }
        val recentOlder = File(exportDir, "recent-1.json").apply {
            writeText("{}")
            setLastModified(now - 5_000L)
        }
        val recentNewer = File(exportDir, "recent-2.json").apply {
            writeText("{}")
            setLastModified(now - 1_000L)
        }

        val deletedCount = FileExportPlugin.cleanupExportCache(
            cacheDir = cacheDir,
            maxAgeMs = FileExportPlugin.EXPORT_CACHE_MAX_AGE_MS,
            nowMs = now,
            maxFiles = 1,
        )

        assertEquals(2, deletedCount)
        assertFalse(expiredFile.exists())
        assertFalse(recentOlder.exists())
        assertTrue(recentNewer.exists())
    }

    @Test
    fun cleansUpAllExportCacheFilesOnStartup() {
        val cacheDir = tempFolder.root
        val exportDir = File(cacheDir, FileExportPlugin.EXPORTS_DIR_NAME).apply { mkdirs() }
        val fileA = File(exportDir, "a.ics").apply { writeText("BEGIN:VCALENDAR") }
        val fileB = File(exportDir, "b.tmp").apply { writeText("temp") }

        val deletedCount = FileExportPlugin.cleanupExportCache(cacheDir = cacheDir, maxAgeMs = 0L)

        assertEquals(2, deletedCount)
        assertFalse(fileA.exists())
        assertFalse(fileB.exists())
    }
}
