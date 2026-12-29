package io.dailyos.app

import android.os.Build
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class AndroidUpdateBridgeTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun selectsInternalCacheWithFileProviderOnApi24AndNewer() {
        val internalCache = File("/data/user/0/io.dailyos.app/cache")
        val externalCache = File("/storage/emulated/0/Android/data/io.dailyos.app/cache")
        val expected = ApkUpdateStrategy.FileProviderInstall(File(internalCache, "updates"))

        assertEquals(
            expected,
            AndroidUpdateBridge.resolveUpdateStrategy(
                sdkInt = Build.VERSION_CODES.N,
                internalCacheDir = internalCache,
                externalCacheDir = externalCache,
            ),
        )
        assertEquals(
            expected,
            AndroidUpdateBridge.resolveUpdateStrategy(
                sdkInt = Build.VERSION_CODES.N,
                internalCacheDir = internalCache,
                externalCacheDir = null,
            ),
        )
        assertEquals(
            expected,
            AndroidUpdateBridge.resolveUpdateStrategy(
                sdkInt = 35,
                internalCacheDir = internalCache,
                externalCacheDir = externalCache,
            ),
        )
    }

    @Test
    fun selectsExternalCacheWithFileUriOnApi23WhenExternalCacheIsAvailable() {
        val internalCache = File("/data/user/0/io.dailyos.app/cache")
        val externalCache = File("/storage/emulated/0/Android/data/io.dailyos.app/cache")
        val expected = ApkUpdateStrategy.FileUriInstall(File(externalCache, "updates"))

        assertEquals(
            expected,
            AndroidUpdateBridge.resolveUpdateStrategy(
                sdkInt = Build.VERSION_CODES.M,
                internalCacheDir = internalCache,
                externalCacheDir = externalCache,
            ),
        )
    }

    @Test
    fun selectsBrowserFallbackOnApi23WhenExternalCacheIsNull() {
        val internalCache = File("/data/user/0/io.dailyos.app/cache")

        assertEquals(
            ApkUpdateStrategy.BrowserFallback,
            AndroidUpdateBridge.resolveUpdateStrategy(
                sdkInt = Build.VERSION_CODES.M,
                internalCacheDir = internalCache,
                externalCacheDir = null,
            ),
        )
    }

    @Test
    fun ensuresWritableUpdatesDirectoryAndDetectsUncreatableDirectory() {
        val creatableDir = File(tempFolder.root, "external/updates")
        assertTrue(AndroidUpdateBridge.ensureWritableUpdatesDirectory(creatableDir))
        assertTrue(creatableDir.isDirectory)

        val blockingFile = tempFolder.newFile("blocked")
        val blockedUpdatesDir = File(blockingFile, "updates")
        assertFalse(AndroidUpdateBridge.ensureWritableUpdatesDirectory(blockedUpdatesDir))
    }
}
