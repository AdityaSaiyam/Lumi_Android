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
    private var permissionDenied = false
    private val lifecycleHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val closeIdle = Runnable { closeClient() }

    private fun closeClient() {
        audio.stop()
        face?.unload()
        finishAndRemoveTask()
    }

    private fun notifyAvailability() {
        lifecycleHandler.removeCallbacks(closeIdle)
        if (resumed && permissionDenied && !permitted()) lifecycleHandler.postDelayed(closeIdle, 15000)
        if (::channel.isInitialized) channel.invokeMethod("availability", resumed && permitted())
    }

    private fun permitted() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode == 81) {
            permissionDenied = !permitted()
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

    override fun getBackgroundMode() = BackgroundMode.transparent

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
                            "available" to (resumed && permitted())))
                        if (!permitted()) requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 81)
                    }
                    "capture" -> { if (resumed && permitted()) audio.start() else error("Microphone unavailable"); result.success(null) }
                    "pcm" -> { audio.enqueue(call.arguments as ByteArray); result.success(null) }
                    "stop" -> { audio.stop(); result.success(null) }
                    "view" -> {
                        snapshot = JSONArray(call.arguments as List<*>)
                        face?.voice(snapshot)
                        result.success(null)
                    }
                    "close" -> { closeClient(); result.success(null) }
                    else -> result.notImplemented()
                }
            } catch (e: Exception) { result.error("VOICE", e.message, null) }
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
    fun unload() = web.loadUrl("about:blank")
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
