package dev.lumi.test_v1

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Address
import android.location.Geocoder
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONObject
import java.net.URL
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

/** One bounded foreground acquisition per launch or change of permission. */
internal class StartupLocation(private val context: Context, private val publish: (Map<String, Any?>) -> Unit) {
    private val manager = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var listener: LocationListener? = null
    private var key: Triple<Boolean, Boolean, Boolean>? = null
    private var completed = false
    @Volatile private var generation = 0
    private val unknown = listOf("latitude", "longitude", "accuracy_meters", "city", "region",
        "country", "source", "precision", "timestamp").associateWith { null }
    var snapshot: Map<String, Any?> = unknown
        private set

    private fun stopListening() {
        listener?.let { manager.removeUpdates(it) }
        listener = null
        main.removeCallbacksAndMessages(null)
    }

    fun pause() {
        generation++
        stopListening()
        if (!completed) key = null
    }

    fun close() { pause(); worker.shutdownNow() }

    private fun allowed(permission: String) = context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
    private fun permissions(ip: Boolean) = Triple(allowed(Manifest.permission.ACCESS_FINE_LOCATION),
        allowed(Manifest.permission.ACCESS_COARSE_LOCATION), ip)

    @Suppress("DEPRECATION", "MissingPermission")
    fun refresh(ip: Boolean) {
        val access = permissions(ip)
        if (key == access) return
        pause()
        key = access
        completed = false
        snapshot = unknown
        publish(snapshot)
        val attempt = generation
        fun finish(values: Map<String, Any?>) {
            if (attempt != generation || permissions(ip) != access) return
            stopListening()
            completed = true
            snapshot = unknown + values
            publish(snapshot)
        }
        fun fallback() {
            stopListening()
            if (!ip) { finish(emptyMap()); return }
            worker.execute {
                if (generation != attempt) return@execute
                val result = runCatching {
                    val connection = URL("https://ipwho.is/").openConnection() as HttpsURLConnection
                    try {
                        connection.connectTimeout = 4000
                        connection.readTimeout = 4000
                        val json = connection.inputStream.bufferedReader().use { JSONObject(it.readText()) }
                        require(json.optBoolean("success"))
                        val lat = json.getDouble("latitude")
                        val lon = json.getDouble("longitude")
                        require(lat in -90.0..90.0 && lon in -180.0..180.0)
                        mapOf("latitude" to lat, "longitude" to lon, "source" to "ip",
                            "precision" to "approximate", "timestamp" to timestamp(System.currentTimeMillis()),
                            "city" to json.optString("city").ifBlank { null },
                            "region" to json.optString("region").ifBlank { null },
                            "country" to json.optString("country").ifBlank { null })
                    } finally { connection.disconnect() }
                }.getOrDefault(emptyMap())
                main.post { finish(result) }
            }
        }

        if (!access.second && !access.first) { fallback(); return }
        var approximate: Location? = null
        fun accept(loc: Location, precise: Boolean) {
            finish(mapOf(
                "latitude" to loc.latitude, "longitude" to loc.longitude,
                "accuracy_meters" to if (loc.hasAccuracy()) loc.accuracy.toDouble() else null,
                "precision" to if (precise) "precise" else "approximate",
                "source" to loc.provider, "timestamp" to timestamp(loc.time)))
            // Send coordinates immediately. Place names may arrive later or be unavailable.
            if (attempt != generation || permissions(ip) != access || !Geocoder.isPresent()) return
            fun place(address: Address?) {
                if (address != null) main.post {
                    if (attempt == generation && permissions(ip) == access) {
                        snapshot = snapshot + mapOf("city" to address.locality,
                            "region" to address.adminArea, "country" to address.countryName)
                        publish(snapshot)
                    }
                }
            }
            val geocoder = Geocoder(context)
            if (android.os.Build.VERSION.SDK_INT >= 33) {
                runCatching { geocoder.getFromLocation(loc.latitude, loc.longitude, 1) { place(it.firstOrNull()) } }
            } else {
                worker.execute {
                    if (generation == attempt) runCatching {
                        place(geocoder.getFromLocation(loc.latitude, loc.longitude, 1)?.firstOrNull())
                    }
                }
            }
        }
        val providers = manager.getProviders(true).filter {
            (it == "gps" && access.first) || it == "network" || it == "fused"
        }
        if (providers.isEmpty()) { fallback(); return }
        val callback = object : LocationListener {
            override fun onLocationChanged(loc: Location) {
                if (attempt != generation || completed || listener !== this ||
                    SystemClock.elapsedRealtimeNanos() - loc.elapsedRealtimeNanos > 60_000_000_000L) return
                val precise = access.first && loc.provider in listOf("gps", "fused") &&
                    loc.hasAccuracy() && loc.accuracy <= 100
                if (precise || !access.first || providers.none { it == "gps" || it == "fused" }) accept(loc, precise)
                else if (approximate == null || loc.accuracy < approximate!!.accuracy) approximate = loc
            }
            override fun onProviderDisabled(provider: String) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        }
        listener = callback
        val started = providers.map { provider ->
            runCatching { manager.requestLocationUpdates(provider, 1000L, 0f, callback, Looper.getMainLooper()) }.isSuccess
        }
        if (started.none { it }) fallback()
        else main.postDelayed({ approximate?.let { accept(it, false) } ?: fallback() }, 9000)
    }

    private fun timestamp(time: Long) = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US)
        .apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }.format(java.util.Date(time))
}
