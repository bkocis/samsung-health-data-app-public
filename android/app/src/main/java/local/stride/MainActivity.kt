package local.stride

import android.content.Intent
import android.os.Bundle
import android.webkit.*
import android.widget.*
import androidx.activity.ComponentActivity
import com.samsung.android.sdk.health.data.HealthDataService
import com.samsung.android.sdk.health.data.error.HealthDataException
import com.samsung.android.sdk.health.data.error.ResolvablePlatformException
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.*
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private const val HOST = "appassets.androidplatform.net"

class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var status: TextView
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var shownSync = 0L
    private var syncing = false
    private val seed = registerForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    val text = contentResolver.openInputStream(uri)!!.bufferedReader().use { it.readText() }
                    val json = org.json.JSONObject(text)
                    require(json.has("days") && json.has("rides"))
                    val file = android.util.AtomicFile(java.io.File(filesDir, "seed.json"))
                    val stream = file.startWrite()
                    try { stream.write(text.toByteArray()); file.finishWrite(stream) }
                    catch (e: Exception) { file.failWrite(stream); throw e }
                }
                web.reload()
            } catch (_: Exception) { Toast.makeText(this@MainActivity, "Unable to import dashboard data", Toast.LENGTH_LONG).show() }
        }
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val toolbar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        toolbar.addView(Button(this).apply { text = "Health sync"; setOnClickListener { refresh(true) } })
        toolbar.addView(Switch(this).apply {
            text = "Hourly"
            isChecked = HealthSync.prefs(this@MainActivity).getBoolean("hourly", true)
            setOnCheckedChangeListener { _, enabled ->
                HealthSync.prefs(this@MainActivity).edit().putBoolean("hourly", enabled).apply()
                if (!enabled) HealthSync.schedule(this@MainActivity, false)
                refresh(false)
            }
        })
        toolbar.addView(Button(this).apply { text = "Import history"; setOnClickListener { seed.launch(arrayOf("application/json", "application/octet-stream", "text/*")) } })
        root.addView(toolbar)
        status = TextView(this).apply { setPadding(16, 0, 16, 10) }
        root.addView(status)
        web = WebView(this)
        root.addView(web, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
        val assets = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        web.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val uri = request.url
                if (uri.host == HOST && uri.path == "/assets/data.json") {
                    return try { WebResourceResponse("application/json", "UTF-8", HealthSync.dashboard(this@MainActivity).toString().byteInputStream()) }
                    catch (_: Exception) { WebResourceResponse("application/json", "UTF-8", 500, "Read error", emptyMap(), null) }
                }
                return assets.shouldInterceptRequest(uri)
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (request.isForMainFrame && uri.scheme == "https" && uri.host != HOST) {
                    try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: Exception) { }
                }
                return true
            }
        }
        web.loadUrl("https://$HOST/assets/index.html")
        scope.launch { while (true) { delay(30_000); showLatest() } }
    }
    override fun onResume() { super.onResume(); refresh(false) }
    override fun onDestroy() { scope.cancel(); web.destroy(); super.onDestroy() }

    private fun showLatest() {
        val last = HealthSync.prefs(this).getLong("last", 0L)
        if (last != shownSync) { shownSync = last; web.reload() }
    }
    private fun refresh(interactive: Boolean) {
        if (syncing) return
        syncing = true
        scope.launch {
            try {
                val store = HealthDataService.getStore(applicationContext)
                var granted = store.getGrantedPermissions(HealthSync.requestedPermissions)
                if (interactive && !granted.containsAll(HealthSync.requestedPermissions)) {
                    granted = store.requestPermissions(HealthSync.requestedPermissions, this@MainActivity)
                }
                if (!granted.containsAll(HealthSync.basePermissions)) {
                    HealthSync.schedule(this@MainActivity, false)
                    status.text = "Tap Health sync and allow steps and exercise in Samsung Health."
                    return@launch
                }
                val prefs = HealthSync.prefs(this@MainActivity)
                val hourly = prefs.getBoolean("hourly", true)
                HealthSync.schedule(this@MainActivity, hourly)
                if (interactive || System.currentTimeMillis() - prefs.getLong("last", 0L) > 10 * 60 * 1000) {
                    status.text = "Reading directly from Samsung Health…"
                    withContext(Dispatchers.IO) { HealthSync.refresh(this@MainActivity, store, 27) }
                }
                showLatest()
                val time = DateTimeFormatter.ofPattern("d MMM HH:mm").withZone(ZoneId.of("Europe/Berlin"))
                    .format(Instant.ofEpochMilli(prefs.getLong("last", 0L)))
                status.text = "Checked $time Munich time · " + if (hourly) "hourly sync scheduled" else "hourly sync off"
            } catch (e: CancellationException) { throw e }
            catch (e: HealthDataException) {
                status.text = "Samsung Health unavailable (${e.errorCode ?: "SDK"}). Verify Developer Mode for Data Read."
                if (interactive && e is ResolvablePlatformException && e.hasResolution) e.resolve(this@MainActivity)
            } catch (e: Exception) { status.text = "Direct sync failed (${e.javaClass.simpleName}). Tap Health sync to retry." }
            finally { syncing = false }
        }
    }
}
