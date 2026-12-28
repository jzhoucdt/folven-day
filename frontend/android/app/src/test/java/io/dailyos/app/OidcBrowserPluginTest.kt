package io.dailyos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OidcBrowserPluginTest {
    @Test
    fun acceptsHttpsAndLocalDevelopmentAuthUrls() {
        assertTrue(OidcBrowserPlugin.isValidAuthUrl("https://login.example.com/authorize"))
        assertTrue(OidcBrowserPlugin.isValidAuthUrl("http://10.0.2.2:8000/login"))
        assertTrue(OidcBrowserPlugin.isValidAuthUrl("http://127.0.0.1:8000/login"))
        assertTrue(OidcBrowserPlugin.isValidAuthUrl("http://localhost:8000/login"))
        assertTrue(OidcBrowserPlugin.isValidAuthUrl("http://[::1]:8000/login"))
    }

    @Test
    fun rejectsUnsafeOrMalformedAuthUrls() {
        assertFalse(OidcBrowserPlugin.isValidAuthUrl(null))
        assertFalse(OidcBrowserPlugin.isValidAuthUrl("  "))
        assertFalse(OidcBrowserPlugin.isValidAuthUrl("http://example.com/login"))
        assertFalse(OidcBrowserPlugin.isValidAuthUrl("javascript:alert(1)"))
        assertFalse(OidcBrowserPlugin.isValidAuthUrl("https://user@example.com/login"))
        assertFalse(OidcBrowserPlugin.isValidAuthUrl("https://example.com/\nlogin"))
        assertFalse(OidcBrowserPlugin.isValidAuthUrl("https://example.com/\u007f"))
    }

    @Test
    fun parsesSuccessCallbackAndDecodesQueryValues() {
        val payload = OidcBrowserPlugin.parseCallbackUri(
            "folvenday://oidc/callback?oidc_code=code%2Bvalue&desktop_state=state%20value",
        )

        assertEquals(OidcCallbackPayload(code = "code+value", state = "state value"), payload)
    }

    @Test
    fun parsesErrorCallback() {
        val payload = OidcBrowserPlugin.parseCallbackUri(
            "folvenday://oidc/callback?oidc_error=invite_invalid&desktop_state=expected",
        )

        assertEquals(OidcCallbackPayload(error = "invite_invalid", state = "expected"), payload)
    }

    @Test
    fun rejectsCallbackUrisWithInvalidAuthorityOrMissingParameters() {
        assertNull(OidcBrowserPlugin.parseCallbackUri(null))
        assertNull(OidcBrowserPlugin.parseCallbackUri("https://oidc/callback?oidc_code=code"))
        assertNull(OidcBrowserPlugin.parseCallbackUri("FOLVENDAY://oidc/callback?oidc_code=code"))
        assertNull(OidcBrowserPlugin.parseCallbackUri("folvenday://evil/callback?oidc_code=code"))
        assertNull(OidcBrowserPlugin.parseCallbackUri("folvenday://oidc/other?oidc_code=code"))
        assertNull(OidcBrowserPlugin.parseCallbackUri("folvenday://oidc:8080/callback?oidc_code=code"))
        assertNull(OidcBrowserPlugin.parseCallbackUri("folvenday://user@oidc/callback?oidc_code=code"))
        assertNull(OidcBrowserPlugin.parseCallbackUri("folvenday://oidc/callback"))
    }
}
