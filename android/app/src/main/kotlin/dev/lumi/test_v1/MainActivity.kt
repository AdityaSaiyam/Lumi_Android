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
        "location" to permissionState(Manifest.permission.ACCESS_COARSE_LOCATION)
    )
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode == 81) {
            if (results.isNotEmpty()) permissions.forEach { prefs.edit().putBoolean(it, true).apply() }
            permissionReply?.success(state())
            permissionReply = null
            notifyAvailability()
        }
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        gaze?.start()
        notifyAvailability()
    }

    override fun onPause() {
        resumed = false
        audio.stop()
        notifyAvailability()
        gaze?.stop()
        super.onPause()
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
                            "available" to available()))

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
                            requestPermissions(arrayOf(permission), 81)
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
                        notifyAvailability()
                        result.success(state())
                    }
                    "activate" -> { voiceActive = true; notifyAvailability(); result.success(null) }
                    "history" -> result.success(history.turns(false))
                    "clear" -> { history.writableDatabase.delete("turns", null, null); result.success(null) }
                    "online" -> {
                        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
                        result.success(cm.activeNetwork != null)
                    }
                    "faceReady" -> {
                        val current = face
                        if (current == null) result.success(false) else current.ready(result)
                    }
                    "reloadFace" -> { face?.reload(); result.success(null) }
                    "emerge" -> { face?.emerge(); result.success(null) }
                    else -> result.notImplemented()
                }
            } catch (e: Exception) { result.error("APP", e.message, null) }
        }
        flutterEngine.platformViewsController.registry.registerViewFactory(
            "lumi-face", object : PlatformViewFactory(null) {
                override fun create(context: Context, id: Int, args: Any?): PlatformView {
                    val view = FaceView(context)
                    face = view
                    view.voice(snapshot)
                    val sensor = GazeSensors(context, { view.getView().display?.rotation ?: 0 }, view::setGaze)
                    gaze?.stop()
                    gaze = sensor
                    if (resumed) sensor.start()
                    view.onDispose = {
                        if (face === view) face = null
                        sensor.stop()
                        if (gaze === sensor) gaze = null
                    }
                    return view
                }
            }
        )
    }
}

private class FaceView(context: Context) : PlatformView {
    private var state = JSONArray()
    fun voice(value: JSONArray) {
        state = value
        web.evaluateJavascript("window.lumiVoiceSnapshot=$state;window.setLumiVoice?.(...window.lumiVoiceSnapshot)", null)
    }
    fun reload() = web.reload()
    fun ready(result: MethodChannel.Result) = web.evaluateJavascript("Boolean(window.lumiRendered)") { result.success(it == "true") }
    fun emerge() = web.evaluateJavascript("""document.querySelector('#viewport').animate([
        {opacity:0,scale:'.9',filter:'blur(12px)'},{opacity:1,scale:'1',filter:'blur(0)'}
    ],{delay:1450,duration:1200,fill:'backwards',easing:'ease-out'})""", null)
    private val web = WebView(context).apply {
        setBackgroundColor(Color.TRANSPARENT)
        settings.javaScriptEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) { if (url == "https://lumi.invalid/index.html") voice(state) }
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
    fun setGaze(x: Float, y: Float) {
        web.evaluateJavascript("window.setLumiGaze?.($x,$y)", null)
    }
    override fun dispose() {
        onDispose()
        web.destroy()
    }
}
