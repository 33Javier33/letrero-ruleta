package com.casino.ruleta

import android.content.Context
import fi.iki.elonen.NanoHTTPD
import java.io.File
import java.io.FileInputStream

// Solo escucha en 127.0.0.1: no es accesible desde la red WiFi/LAN
class LocalServer(private val port: Int, private val context: Context) : NanoHTTPD("127.0.0.1", port) {

    private val updatedDir = File(context.filesDir, "web")
    private val allowedHosts = setOf("127.0.0.1:$port", "localhost:$port")
    @Volatile private var useUpdates = Updater.userVersion(context) > Updater.bundledVersion(context)

    /** Tras aplicar una actualización: empezar a servir los archivos nuevos sin reiniciar la app. */
    fun refresh() { useUpdates = Updater.userVersion(context) > Updater.bundledVersion(context) }

    companion object {
        private const val CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; " +
            "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; " +
            "connect-src 'self'; media-src 'self' data: blob:; worker-src 'self'; manifest-src 'self'; " +
            "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
    }

    override fun serve(session: IHTTPSession): Response {
        if (session.headers["host"] !in allowedHosts) return plain(Response.Status.FORBIDDEN, "Forbidden")
        if (session.method != Method.GET && session.method != Method.HEAD) {
            return plain(Response.Status.METHOD_NOT_ALLOWED, "Method Not Allowed")
        }

        var path = session.uri.trimStart('/')
        if (path.isEmpty() || path.endsWith("/")) path += "index.html"
        if (!Updater.isSafeName(path)) return plain(Response.Status.NOT_FOUND, "Not found")

        if (useUpdates) {
            val f = File(updatedDir, path)
            if (f.isFile && f.canonicalPath.startsWith(updatedDir.canonicalPath + File.separator)) {
                return secure(newFixedLengthResponse(Response.Status.OK, mimeFor(path), FileInputStream(f), f.length()))
            }
        }
        return try {
            val bytes = context.assets.open("web/$path").use { it.readBytes() }
            secure(newFixedLengthResponse(Response.Status.OK, mimeFor(path), bytes.inputStream(), bytes.size.toLong()))
        } catch (e: Exception) {
            plain(Response.Status.NOT_FOUND, "Not found")
        }
    }

    private fun plain(status: Response.Status, msg: String) =
        secure(newFixedLengthResponse(status, "text/plain", msg))

    private fun secure(r: Response): Response {
        r.addHeader("Content-Security-Policy", CSP)
        r.addHeader("X-Content-Type-Options", "nosniff")
        r.addHeader("X-Frame-Options", "DENY")
        r.addHeader("Referrer-Policy", "no-referrer")
        r.addHeader("Cache-Control", "no-cache")
        return r
    }

    private fun mimeFor(path: String): String = when {
        path.endsWith(".html") -> "text/html; charset=utf-8"
        path.endsWith(".js")   -> "application/javascript; charset=utf-8"
        path.endsWith(".css")  -> "text/css; charset=utf-8"
        path.endsWith(".json") -> "application/json"
        path.endsWith(".png")  -> "image/png"
        path.endsWith(".jpg") || path.endsWith(".jpeg") -> "image/jpeg"
        path.endsWith(".svg")  -> "image/svg+xml"
        path.endsWith(".ico")  -> "image/x-icon"
        else -> "application/octet-stream"
    }
}
