package com.sparkyapps.sparkyfitness.backgroundwater

import android.content.Context
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONObject

/** The server's answer to a request made while the app is closed. */
class SparkyResponse(val status: Int, val body: String?) {
    val ok: Boolean get() = status in 200..299
    val expired: Boolean get() = status == 401 || status == 403
}

/** The stored login, or null while no server is signed in. */
fun sparkyConfig(context: Context): JSONObject? =
    BackgroundWaterStore.load(context)?.let {
        try {
            JSONObject(it)
        } catch (e: Exception) {
            null
        }
    }

/**
 * One request with the login [BackgroundWaterStore] keeps, for the water,
 * fasting and medication actions. Null when the server could not be reached.
 * Blocking: call it off the main thread.
 */
fun sparkyRequest(
    config: JSONObject,
    method: String,
    path: String,
    body: JSONObject? = null,
): SparkyResponse? = try {
    val connection = URL(config.getString("baseUrl") + path).openConnection() as HttpURLConnection
    try {
        connection.requestMethod = method
        connection.connectTimeout = 15000
        connection.readTimeout = 15000
        // A redirect would resend the configured headers (a proxy credential
        // can live in one) to another host; a 3xx fails instead.
        connection.instanceFollowRedirects = false
        val headers = config.getJSONObject("headers")
        for (name in headers.keys()) {
            connection.setRequestProperty(name, headers.getString(name))
        }
        if (body != null) {
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        }
        val status = connection.responseCode
        val text = if (status in 200..299) {
            try {
                connection.inputStream.bufferedReader().use { it.readText() }
            } catch (e: Exception) {
                null
            }
        } else {
            null
        }
        SparkyResponse(status, text)
    } finally {
        connection.disconnect()
    }
} catch (e: Exception) {
    null
}
