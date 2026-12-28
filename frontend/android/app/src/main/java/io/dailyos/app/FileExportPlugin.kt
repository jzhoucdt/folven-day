package io.dailyos.app

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.IOException

@CapacitorPlugin(name = "FileExport")
class FileExportPlugin : Plugin() {
    override fun load() {
        val cacheDir = context?.cacheDir ?: return
        Thread {
            cleanupExportCache(cacheDir, maxAgeMs = 0L)
        }.start()
    }

    @PluginMethod
    fun exportFile(call: PluginCall) {
        val rawFilename = call.getString("filename")
        val base64Data = call.getString("base64Data")
        val rawMimeType = call.getString("mimeType")

        if (base64Data == null) {
            call.reject("File data is required")
            return
        }

        val currentContext = context
        val currentActivity = activity
        if (currentContext == null || currentActivity == null) {
            call.reject("Export activity is unavailable")
            return
        }

        val safeFilename = sanitizeFilename(rawFilename)
        val mimeType = normalizeMimeType(rawMimeType)

        Thread {
            var writtenFile: File? = null
            var tempFile: File? = null
            try {
                val bytes = try {
                    Base64.decode(base64Data, Base64.DEFAULT)
                } catch (error: IllegalArgumentException) {
                    call.reject("Invalid base64 file data", error)
                    return@Thread
                }

                cleanupExportCache(currentContext.cacheDir, maxAgeMs = EXPORT_CACHE_MAX_AGE_MS)
                val exportDir = File(currentContext.cacheDir, EXPORTS_DIR_NAME).apply { mkdirs() }
                val targetFile = resolveExportFile(exportDir, safeFilename)
                val stagedFile = File(exportDir, ".${safeFilename}.${System.nanoTime()}.tmp")
                tempFile = stagedFile

                stagedFile.outputStream().use { output ->
                    output.write(bytes)
                }
                if (targetFile.exists() && !targetFile.delete()) {
                    throw IOException("Could not replace previous exported file")
                }
                if (!stagedFile.renameTo(targetFile)) {
                    throw IOException("Could not finalize exported file")
                }
                tempFile = null
                writtenFile = targetFile

                val uri: Uri = FileProvider.getUriForFile(
                    currentContext,
                    "${currentContext.packageName}.fileprovider",
                    targetFile,
                )

                currentActivity.runOnUiThread {
                    try {
                        val shareIntent = Intent(Intent.ACTION_SEND).apply {
                            type = mimeType
                            putExtra(Intent.EXTRA_STREAM, uri)
                            putExtra(Intent.EXTRA_SUBJECT, safeFilename)
                            clipData = ClipData.newUri(currentContext.contentResolver, safeFilename, uri)
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        val chooserTitle = currentActivity.getString(R.string.export_file_chooser_title)
                        val chooserIntent = Intent.createChooser(shareIntent, chooserTitle).apply {
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        currentActivity.startActivity(chooserIntent)
                        call.resolve(JSObject().put("exported", true).put("cancelled", false))
                    } catch (error: ActivityNotFoundException) {
                        targetFile.delete()
                        call.reject("No app available to save or share this file", error)
                    } catch (error: Exception) {
                        targetFile.delete()
                        call.reject(error.message ?: "Failed to launch file export", error)
                    }
                }
            } catch (error: Exception) {
                tempFile?.delete()
                writtenFile?.delete()
                call.reject(error.message ?: "File export failed", error)
            }
        }.start()
    }

    companion object {
        const val EXPORTS_DIR_NAME = "exports"
        const val DEFAULT_FILENAME = "download"
        const val DEFAULT_MIME_TYPE = "application/octet-stream"
        const val MAX_FILENAME_LENGTH = 200
        const val EXPORT_CACHE_MAX_AGE_MS = 60L * 60L * 1000L
        const val EXPORT_CACHE_MAX_FILES = 20

        private val RESERVED_FILENAME_CHARS = setOf('/', '\\', ':', '*', '?', '"', '<', '>', '|')

        fun sanitizeFilename(rawFilename: String?): String {
            val trimmed = rawFilename?.trim().orEmpty()
            if (trimmed.isEmpty()) return DEFAULT_FILENAME

            val cleaned = buildString(trimmed.length) {
                for (ch in trimmed) {
                    when {
                        ch <= '\u001f' || ch == '\u007f' -> continue
                        ch in RESERVED_FILENAME_CHARS -> append('_')
                        else -> append(ch)
                    }
                }
            }
                .replace(Regex("\\.{2,}"), ".")
                .replace(Regex("_{2,}"), "_")
                .trimStart { it == '.' || it == '_' || it.isWhitespace() }
                .trimEnd { it == '.' || it.isWhitespace() }

            if (cleaned.isEmpty()) return DEFAULT_FILENAME
            if (cleaned.length <= MAX_FILENAME_LENGTH) return cleaned

            val lastDot = cleaned.lastIndexOf('.')
            if (lastDot in 1 until cleaned.length - 1) {
                val extension = cleaned.substring(lastDot)
                if (extension.length <= 20) {
                    val stem = cleaned.substring(0, MAX_FILENAME_LENGTH - extension.length)
                        .trimEnd { it == '.' || it.isWhitespace() }
                    if (stem.isNotEmpty()) return "$stem$extension"
                }
            }
            return cleaned.take(MAX_FILENAME_LENGTH).trimEnd { it == '.' || it.isWhitespace() }
                .ifEmpty { DEFAULT_FILENAME }
        }

        fun normalizeMimeType(rawMimeType: String?): String {
            val base = rawMimeType
                ?.substringBefore(';')
                ?.trim()
                ?.lowercase()
                .orEmpty()
            if (base.isEmpty() || !base.contains('/')) return DEFAULT_MIME_TYPE
            return base
        }

        fun resolveExportFile(exportDir: File, rawFilename: String?): File {
            val safeName = sanitizeFilename(rawFilename)
            val candidate = File(exportDir, safeName)
            val canonicalDir = exportDir.canonicalFile
            val canonicalTarget = candidate.canonicalFile
            if (canonicalTarget.parentFile != canonicalDir) {
                throw SecurityException("Export filename resolves outside the exports cache directory")
            }
            return candidate
        }

        fun cleanupExportCache(
            cacheDir: File,
            maxAgeMs: Long = EXPORT_CACHE_MAX_AGE_MS,
            nowMs: Long = System.currentTimeMillis(),
            maxFiles: Int = EXPORT_CACHE_MAX_FILES,
        ): Int {
            val exportDir = File(cacheDir, EXPORTS_DIR_NAME)
            if (!exportDir.exists() || !exportDir.isDirectory) return 0

            val files = exportDir.listFiles()?.filter { it.isFile } ?: return 0
            var deleted = 0
            val kept = mutableListOf<File>()

            for (file in files) {
                val expired = maxAgeMs <= 0L || (nowMs - file.lastModified()) >= maxAgeMs
                if (expired) {
                    if (file.delete()) deleted += 1
                } else {
                    kept.add(file)
                }
            }

            if (maxFiles >= 0 && kept.size > maxFiles) {
                val overflow = kept.sortedBy { it.lastModified() }.take(kept.size - maxFiles)
                for (file in overflow) {
                    if (file.delete()) deleted += 1
                }
            }

            return deleted
        }
    }
}
