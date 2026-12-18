package dev.lumi.test_v1

import android.Manifest
import android.content.pm.PackageManager
import android.content.Context
import io.flutter.plugin.common.MethodChannel
import org.json.JSONArray
import org.json.JSONObject
import android.graphics.Color
import android.view.View
import android.webkit.*
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.android.FlutterActivityLaunchConfigs.BackgroundMode
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.platform.PlatformView
import io.flutter.plugin.platform.PlatformViewFactory

class MainActivity : FlutterActivity() {
    private var gaze: GazeSensors? = null
    private var resumed = false

    private val location by lazy { StartupLocation(this) { if (::channel.isInitialized) channel.invokeMethod("location", it) } }
    private fun refreshLocation() { if (resumed) location.refresh(prefs.getBoolean("ip_location_enabled", false)) }
    private var covered = false
    private var faceReady: Boolean? = null
    private var readyReply: MethodChannel.Result? = null
    private fun updateRendering() {
        face?.active(resumed && !covered)
        if (resumed && !covered) gaze?.start() else gaze?.stop()
    }

    private var face: FaceView? = null
    private var snapshot = JSONArray(listOf("Calm", "Calm", ""))
    private lateinit var channel: MethodChannel
    private val audio = VoiceAudio { method, value -> channel.invokeMethod(method, value) }
    private val prefs by lazy { getSharedPreferences("lumina", MODE_PRIVATE) }
    private val history by lazy { LumiStore(this) }
    private var permissionReply: MethodChannel.Result? = null
    private var voiceActive = false
    private fun granted(name: String) = checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED
    private fun permitted() = granted(Manifest.permission.RECORD_AUDIO)
    private fun available() = resumed && voiceActive && permitted() &&
        prefs.getBoolean("onboarding_completed", false) && prefs.getBoolean("auto_listen_enabled", true)
    private fun notifyAvailability() {
        if (!available()) audio.stop()
        if (::channel.isInitialized) channel.invokeMethod("availability", available())
    }

    private fun permissionState(permission: String) = when {
        granted(permission) -> "Granted"
        prefs.getBoolean(permission, false) && !shouldShowRequestPermissionRationale(permission) -> "Blocked"
        else -> "Off"
    }
    private fun state() = mapOf(
        "completed" to (prefs.getBoolean("onboarding_completed", false) && prefs.getInt("onboarding_version", 0) >= 1),
        "page" to prefs.getInt("onboarding_page", 0),
        "auto" to prefs.getBoolean("auto_listen_enabled", true),
        "ip" to prefs.getBoolean("ip_location_enabled", false),
        "mic" to permissionState(Manifest.permission.RECORD_AUDIO),
        "location" to when {
            granted(Manifest.permission.ACCESS_FINE_LOCATION) -> "Precise"
            granted(Manifest.permission.ACCESS_COARSE_LOCATION) -> "Approximate"
            else -> permissionState(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
    )
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode == 81) {
            if (results.isNotEmpty()) permissions.forEach { prefs.edit().putBoolean(it, true).apply() }
            refreshLocation()
            permissionReply?.success(state())
            permissionReply = null
            notifyAvailability()
        }
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        refreshLocation()
        updateRendering()
        notifyAvailability()
    }

    override fun onPause() {
        resumed = false
        audio.stop()
        notifyAvailability()
        updateRendering()
        location.pause()
        super.onPause()
    }

    override fun onDestroy() {
        location.close()
        history.close()
        super.onDestroy()
    }

    override fun getBackgroundMode() = BackgroundMode.opaque

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                window.insetsController?.hide(android.view.WindowInsets.Type.systemBars())
            } else {
                @Suppress("DEPRECATION")
                window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            }
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        channel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "lumi/voice")
        channel.setMethodCallHandler { call, result ->
            try {
                when (call.method) {
                    "setup" -> {
                        val config = assets.open("lumi/settings.json").bufferedReader().use { JSONObject(it.readText()) }
                        result.success(mapOf("url" to config.getString("server_url"),
                            "emotions" to config.getJSONObject("settings").getJSONObject("emotions").keys().asSequence().toList(),
                            "location" to location.snapshot, "available" to available()))

                    }
                    "capture" -> { if (available()) audio.start() else error("Microphone unavailable"); result.success(null) }
                    "pcm" -> { audio.enqueue(call.arguments as ByteArray); result.success(null) }
                    "stop" -> { audio.stop(); result.success(null) }
                    "view" -> {
                        snapshot = JSONArray(call.arguments as List<*>)
                        face?.voice(snapshot)
                        result.success(null)
                    }
                    "recent" -> result.success(history.turns(true))
                    "append" -> {
                        val args = call.arguments as List<*>
                        history.append(args[0] as String, args[1] as String, args[2] as String)
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            } catch (e: Exception) { result.error("VOICE", e.message, null) }
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "lumi/app").setMethodCallHandler { call, result ->
            try {
                when (call.method) {
                    "state" -> result.success(state())
                    "permission" -> {
                        val permission = if (call.arguments == "mic") Manifest.permission.RECORD_AUDIO else Manifest.permission.ACCESS_COARSE_LOCATION
                        if (granted(permission) || permissionReply != null) result.success(state())
                        else {
                            permissionReply = result
                            requestPermissions(if (call.arguments == "mic") arrayOf(permission) else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, permission), 81)
                        }
                    }
                    "appSettings" -> {
                        startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            android.net.Uri.parse("package:" + packageName)))
                        result.success(null)
                    }
                    "github" -> {
                        startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,
                            android.net.Uri.parse("https://github.com/AdityaSaiyam/Lumi_Android")))
                        result.success(null)
                    }
                    "page" -> { prefs.edit().putInt("onboarding_page", call.arguments as Int).apply(); result.success(null) }
                    "complete" -> { prefs.edit().putBoolean("onboarding_completed", true).putInt("onboarding_version", 1).apply(); result.success(null) }
                    "auto", "ip" -> {
                        val key = if (call.method == "auto") "auto_listen_enabled" else "ip_location_enabled"
                        prefs.edit().putBoolean(key, call.arguments as Boolean).apply()
                        if (call.method == "ip") refreshLocation()
                        notifyAvailability()
                        result.success(state())
                    }
                    "activate" -> { face?.activate(); voiceActive = true; notifyAvailability(); result.success(null) }
                    "history" -> result.success(history.turns(false))
                    "clear" -> { history.writableDatabase.delete("turns", null, null); result.success(null) }
                    "online" -> {
                        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
                        result.success(cm.activeNetwork != null)
                    }
                    "faceReady" -> {
                        readyReply?.success(false)
                        if (faceReady != null) { readyReply = null; result.success(faceReady) } else readyReply = result
                    }
                    "covered" -> { covered = call.arguments == true; updateRendering(); result.success(null) }
                    "reloadFace" -> { faceReady = null; face?.reload(); result.success(null) }
                    "emerge" -> { face?.emerge(); result.success(null) }
                    else -> result.notImplemented()
                }
            } catch (e: Exception) { result.error("APP", e.message, null) }
        }
        flutterEngine.platformViewsController.registry.registerViewFactory(
            "lumi-face", object : PlatformViewFactory(null) {
                override fun create(context: Context, id: Int, args: Any?): PlatformView {
                    faceReady = null
                    val view = FaceView(context) { source, ready ->
                        if (source === face) {
                            faceReady = ready
                            if (ready != null) { readyReply?.success(ready); readyReply = null }
                        }
                    }
                    face = view
                    view.voice(snapshot)
                    val sensor = GazeSensors(context, { view.getView().display?.rotation ?: 0 }, view::setGaze)
                    gaze?.stop()
                    gaze = sensor
                    updateRendering()
                    view.onDispose = {
                        if (face === view) { face = null; faceReady = null; readyReply?.success(false); readyReply = null }
                        sensor.stop()
                        if (gaze === sensor) gaze = null
                    }
                    return view
                }
            }
        )
    }
}

private class FaceView(context: Context, val readiness: (FaceView, Boolean?) -> Unit) : PlatformView {
    private var state = JSONArray()
    fun voice(value: JSONArray) {
        state = value
        web.evaluateJavascript("window.lumiVoiceSnapshot=$state;window.setLumiVoice?.(...window.lumiVoiceSnapshot)", null)
    }
    fun reload() = web.reload()
    private var enabled = true
    fun active(value: Boolean) {
        enabled = value
        if(value) web.onResume()
        web.evaluateJavascript("window.lumiActive=$value;window.setLumiActive?.($value)", null)
        if(!value) web.onPause()
    }
    fun activate() = web.evaluateJavascript("window.revealLumi?.(true)", null)
    fun emerge() = web.evaluateJavascript("""window.revealLumi?.(false);document.querySelector('#viewport').animate([
        {opacity:0,scale:'.9',filter:'blur(12px)'},{opacity:1,scale:'1',filter:'blur(0)'}
    ],{delay:1450,duration:1200,fill:'backwards',easing:'ease-out'})""", null)
    private val web = WebView(context).apply {
        setBackgroundColor(Color.TRANSPARENT)
        settings.javaScriptEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) { if (url == "https://lumi.invalid/index.html") { voice(state); active(enabled) } }
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val uri = request.url
                val path = uri.path.orEmpty().removePrefix("/")
                if (uri.host == "lumi.invalid" && path.matches(Regex("[A-Za-z0-9_./-]+")) && ".." !in path) {
                    val mime = when (path.substringAfterLast('.')) {
                        "html" -> "text/html"
                        "ttf" -> "font/ttf"
                        "js" -> "application/javascript"
                        "json" -> "application/json"
                        else -> "application/octet-stream"
                    }
                    try {
                        return WebResourceResponse(mime, "UTF-8", context.assets.open("lumi/$path"))
                    } catch (_: java.io.FileNotFoundException) { }
                }
                return WebResourceResponse("text/plain", "UTF-8", 404, "Missing", emptyMap(), null)
            }
        }
        webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if (message.sourceId() == "https://lumi.invalid/face.js") {
                    when (message.message()) {
                        "Lumi GPU ready" -> readiness(this@FaceView, true)
                        "Lumi GPU lost" -> readiness(this@FaceView, null)
                        "Lumi GPU failed" -> readiness(this@FaceView, false)
                    }
                }
                if (message.message().startsWith("Lumi animation FPS")) {
                    android.util.Log.i("LumiRender", message.message())
                }
                return super.onConsoleMessage(message)
            }
        }
        loadUrl("https://lumi.invalid/index.html")
    }
    override fun getView(): View = web
    var onDispose: () -> Unit = {}
    private var gazePending = false
    private var latestX = 0f
    private var latestY = 0f
    private var disposed = false

    fun setGaze(x: Float, y: Float) {
        latestX = x
        latestY = y
        if (gazePending || disposed) return
        gazePending = true
        web.evaluateJavascript("window.setLumiGaze?.($x,$y)") {
            gazePending = false
            if (latestX != x || latestY != y) setGaze(latestX, latestY)
        }
    }
    override fun dispose() {
        disposed = true
        onDispose()
        (web.parent as? android.view.ViewGroup)?.removeView(web)
        web.destroy()
    }
}
