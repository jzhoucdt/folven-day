package io.dailyos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewVersionCheckTest {
    @Test
    fun parsesMajorVersionFromStandardChromiumVersionStrings() {
        assertEquals(61, MainActivity.parseWebViewMajorVersion("61.0.3163.98"))
        assertEquals(79, MainActivity.parseWebViewMajorVersion("79.0.3945.136"))
        assertEquals(80, MainActivity.parseWebViewMajorVersion("80.0.3987.99"))
        assertEquals(120, MainActivity.parseWebViewMajorVersion("120.0.6099.144"))
        assertEquals(131, MainActivity.parseWebViewMajorVersion(" 131.0.6778.200 "))
        assertEquals(83, MainActivity.parseWebViewMajorVersion("83"))
    }

    @Test
    fun returnsNullForNullBlankOrMalformedVersionStrings() {
        assertNull(MainActivity.parseWebViewMajorVersion(null))
        assertNull(MainActivity.parseWebViewMajorVersion(""))
        assertNull(MainActivity.parseWebViewMajorVersion("   "))
        assertNull(MainActivity.parseWebViewMajorVersion("unknown"))
        assertNull(MainActivity.parseWebViewMajorVersion("v79.0.3945.136"))
        assertNull(MainActivity.parseWebViewMajorVersion("-1.0.0.0"))
        assertNull(MainActivity.parseWebViewMajorVersion("0.0.0.0"))
        assertNull(MainActivity.parseWebViewMajorVersion(".80.0"))
    }

    @Test
    fun flagsOutdatedVersionsAndTreatsCurrentOrUnparseableVersionsAsNonFatal() {
        assertTrue(MainActivity.isWebViewVersionOutdated("61.0.3163.98"))
        assertTrue(MainActivity.isWebViewVersionOutdated("79.0.3945.136"))

        assertFalse(MainActivity.isWebViewVersionOutdated("80.0.3987.99"))
        assertFalse(MainActivity.isWebViewVersionOutdated("120.0.6099.144"))
        assertFalse(MainActivity.isWebViewVersionOutdated("131.0.6778.200"))

        assertFalse(MainActivity.isWebViewVersionOutdated(null))
        assertFalse(MainActivity.isWebViewVersionOutdated(""))
        assertFalse(MainActivity.isWebViewVersionOutdated("unknown"))
        assertFalse(MainActivity.isWebViewVersionOutdated("v60.0"))
    }
}
