package com.zeta.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class PagesRouteTest {
    private val host = requireNotNull(HostPolicy.parse("https://zeta.example:8443/"))

    @Test
    fun buildsRootRelativePagesUrls() {
        assertEquals("https://zeta.example:8443/resume", host.pagesUrl("resume"))
        assertEquals("https://zeta.example:8443/team", host.pagesUrl("team"))
        assertEquals("https://zeta.example:8443/remote", host.pagesUrl("remote"))
        assertEquals(true, host.isSameOrigin(host.pagesUrl("resume")))
    }

    @Test
    fun rejectsAnythingThatCouldEscapeTheRoot() {
        for (bad in listOf("", "../etc", "a/b", "resume?x=1", "resume#f", " ")) {
            assertThrows(IllegalArgumentException::class.java) { host.pagesUrl(bad) }
        }
    }
}
