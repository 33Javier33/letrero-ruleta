package com.casino.ruleta

import android.content.Context
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

// Actualiza el contenido web sin reinstalar: descarga, verifica SHA-256 y activa todo de una vez
object Updater {
    private const val VERSION_URL =
        "https://raw.githubusercontent.com/33Javier33/letrero-ruleta/main/version.json"
    private const val BASE_RAW_URL =
        "https://raw.githubusercontent.com/33Javier33/letrero-ruleta/main/"
    private const val MAX_MANIFEST = 64 * 1024
    private const val MAX_FILE = 8 * 1024 * 1024
    private val SAFE_NAME =
        Regex("^[A-Za-z0-9][A-Za-z0-9_-]*(\\.[A-Za-z0-9]+)*(/[A-Za-z0-9][A-Za-z0-9_-]*(\\.[A-Za-z0-9]+)*)?$")
    private val SHA_HEX = Regex("^[a-f0-9]{64}$")

    fun isSafeName(name: String) = SAFE_NAME.matches(name)

    fun bundledVersion(ctx: Context): Int = try {
        val raw = ctx.assets.open("web/version.json").use { it.readBytes().toString(Charsets.UTF_8) }
        JSONObject(raw).getString("version").toInt()
    } catch (e: Exception) { 0 }

    fun userVersion(ctx: Context): Int = try {
        File(ctx.filesDir, "web/version.txt").readText().trim().toInt()
    } catch (e: Exception) { 0 }

    private fun fetch(url: String, max: Int): ByteArray {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 10000
        c.readTimeout = 20000
        c.instanceFollowRedirects = false
        c.setRequestProperty("Cache-Control", "no-cache")
        try {
            if (c.responseCode != 200) throw IllegalStateException("HTTP ${c.responseCode}")
            val out = ByteArrayOutputStream()
            c.inputStream.use { input ->
                val buf = ByteArray(16 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                    if (out.size() > max) throw IllegalStateException("demasiado grande")
                }
            }
            return out.toByteArray()
        } finally {
            c.disconnect()
        }
    }

    private fun sha256(b: ByteArray) =
        MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

    /** Devuelve true si se descargó y activó una versión nueva. */
    fun checkForUpdates(ctx: Context): Boolean {
        try {
            val json = JSONObject(String(fetch(VERSION_URL, MAX_MANIFEST), Charsets.UTF_8))
            val remote = json.getString("version").toIntOrNull() ?: return false
            if (remote <= maxOf(bundledVersion(ctx), userVersion(ctx))) return false
            val hashes = json.optJSONObject("sha256") ?: return false
            val names = hashes.keys().asSequence().toList()
            if (names.isEmpty() || names.size > 50) return false
            if (!names.all { isSafeName(it) && SHA_HEX.matches(hashes.getString(it)) }) return false

            val staging = File(ctx.filesDir, "web-staging")
            staging.deleteRecursively()
            staging.mkdirs()
            val stagingRoot = staging.canonicalPath + File.separator
            for (name in names) {
                val data = fetch(BASE_RAW_URL + name, MAX_FILE)
                if (sha256(data) != hashes.getString(name)) { staging.deleteRecursively(); return false }
                val dest = File(staging, name)
                if (!dest.canonicalPath.startsWith(stagingRoot)) { staging.deleteRecursively(); return false }
                dest.parentFile?.mkdirs()
                dest.writeBytes(data)
            }
            File(staging, "version.txt").writeText(remote.toString())

            val live = File(ctx.filesDir, "web")
            val old = File(ctx.filesDir, "web-old")
            old.deleteRecursively()
            if (live.exists() && !live.renameTo(old)) { staging.deleteRecursively(); return false }
            if (!staging.renameTo(live)) { old.renameTo(live); staging.deleteRecursively(); return false }
            old.deleteRecursively()
            return true
        } catch (e: Exception) {
            // Sin internet o descarga inválida: se sigue con la versión actual
            File(ctx.filesDir, "web-staging").deleteRecursively()
            return false
        }
    }
}
