package local.stride

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.util.AtomicFile
import com.samsung.android.sdk.health.data.HealthDataService
import com.samsung.android.sdk.health.data.HealthDataStore
import com.samsung.android.sdk.health.data.permission.AccessType
import com.samsung.android.sdk.health.data.permission.Permission
import com.samsung.android.sdk.health.data.request.DataTypes
import com.samsung.android.sdk.health.data.request.DataType
import com.samsung.android.sdk.health.data.request.DataType.ExerciseType.PredefinedExerciseType
import com.samsung.android.sdk.health.data.request.LocalTimeFilter
import com.samsung.android.sdk.health.data.request.InstantTimeFilter
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.abs

private val munich = ZoneId.of("Europe/Berlin")
private val timestamp = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSSXXX")
private val cycling = setOf(PredefinedExerciseType.BIKING, PredefinedExerciseType.MOUNTAIN_BIKING, PredefinedExerciseType.STATIONARY_BIKING)
private fun Instant.localStamp() = timestamp.format(atZone(munich))
private fun LocalDate.boundary() = atStartOfDay(munich).toInstant()
private fun JSONObject.objects(key: String): List<JSONObject> = optJSONArray(key)?.let { list ->
    (0 until list.length()).mapNotNull(list::optJSONObject)
} ?: emptyList()

object HealthSync {
    val basePermissions = setOf(Permission.of(DataTypes.STEPS, AccessType.READ), Permission.of(DataTypes.EXERCISE, AccessType.READ))
    val requestedPermissions = basePermissions + Permission.of(DataTypes.EXERCISE_LOCATION, AccessType.READ)
    private val mutex = Mutex()
    private const val JOB = 8765
    fun prefs(context: Context) = context.getSharedPreferences("samsung-sync", Context.MODE_PRIVATE)
    fun schedule(context: Context, enabled: Boolean) {
        val scheduler = context.getSystemService(JobScheduler::class.java)
        if (!enabled) scheduler.cancel(JOB)
        else if (scheduler.getPendingJob(JOB) == null) scheduler.schedule(JobInfo.Builder(JOB, ComponentName(context, SyncJob::class.java))
            .setPeriodic(Duration.ofHours(1).toMillis()).setPersisted(true).build())
    }
    private fun read(context: Context, name: String) = try {
        JSONObject(AtomicFile(File(context.filesDir, name)).readFully().toString(Charsets.UTF_8))
    } catch (_: java.io.FileNotFoundException) { JSONObject() }
    private fun write(context: Context, name: String, data: JSONObject) {
        val file = AtomicFile(File(context.filesDir, name))
        val stream = file.startWrite()
        try { stream.write(data.toString().toByteArray()); file.finishWrite(stream) }
        catch (e: Exception) { file.failWrite(stream); throw e }
    }

    @Suppress("DEPRECATION") // Route and log fields are exposed by Samsung SDK 1.1.0.
    suspend fun refresh(context: Context, store: HealthDataStore, daysBack: Long) = mutex.withLock {
        val now = Instant.now()
        val today = now.atZone(munich).toLocalDate()
        val first = today.minusDays(daysBack)
        val range = InstantTimeFilter.of(first.boundary(), now)
        val live = read(context, "samsung-live.json")
        val steps = live.optJSONObject("steps") ?: JSONObject()
        for (i in 0..daysBack) {
            val date = first.plusDays(i)
            val end = minOf(date.plusDays(1).boundary(), now)
            if (end <= date.boundary()) continue
            val filter = LocalTimeFilter.of(date.atStartOfDay(), end.atZone(munich).toLocalDateTime())
            val count = store.aggregateData(DataType.StepsType.TOTAL.requestBuilder.setLocalTimeFilter(filter).build())
                .dataList.firstOrNull()?.value
            if (count != null) steps.put(date.toString(), count) else steps.remove(date.toString())
        }
        val rides = live.objects("rides").filter { it.getString("start").take(10) < first.toString() }.toMutableList()
        var page: String? = null
        do {
            val builder = DataTypes.EXERCISE.readDataRequestBuilder.setInstantTimeFilter(range).setPageSize(25)
            page?.let { builder.setPageToken(it) }
            val response = store.readData(builder.build())
            for (record in response.dataList) {
                val sessions = record.getValue(DataType.ExerciseType.SESSIONS).orEmpty()
                for ((index, session) in sessions.withIndex()) {
                    if (session.exerciseType !in cycling || session.startTime < first.boundary()) continue
                    val distance = session.distance?.toDouble()?.takeIf { it.isFinite() && it > 0 }?.div(1000)
                    val seconds = session.duration.seconds
                    val points = session.route.orEmpty().filter { it.latitude in -90f..90f && it.longitude in -180f..180f }.sortedBy { it.timestamp }
                    val speed = session.log.orEmpty().mapNotNull { log -> log.speed?.takeIf { it.isFinite() && it >= 0 }?.let { log.timestamp to it * 3.6 } }.sortedBy { it.first }
                    rides.add(JSONObject().put("id", "samsung:${record.uid ?: session.startTime}:$index").put("start", session.startTime.localStamp())
                        .put("end", session.endTime.localStamp()).put("distanceKm", distance ?: JSONObject.NULL)
                        .put("durationSec", seconds).put("avgSpeedKmh", session.meanSpeed?.takeIf { it.isFinite() && it >= 0 }?.times(3.6) ?: JSONObject.NULL)
                        .put("points", JSONArray(sample(points, 650).map { JSONArray().put(it.latitude.toDouble()).put(it.longitude.toDouble()).put(it.timestamp.toEpochMilli()) }))
                        .put("speed", JSONArray(sample(speed, 220).map { JSONArray().put(it.first.toEpochMilli()).put(it.second) })))
                }
            }
            page = response.pageToken
        } while (!page.isNullOrEmpty())
        write(context, "samsung-live.json", JSONObject().put("steps", steps).put("rides", JSONArray(rides)))
        prefs(context).edit().putLong("last", now.toEpochMilli()).apply()
    }

    private fun <T> sample(values: List<T>, limit: Int): List<T> = if (values.size <= limit) values
        else List(limit) { i -> values[i * (values.size - 1) / (limit - 1)] }

    fun dashboard(context: Context): JSONObject {
        val seed = read(context, "seed.json")
        val live = read(context, "samsung-live.json")
        val days = seed.optJSONObject("days") ?: JSONObject()
        fun day(key: String): JSONObject = days.optJSONObject(key) ?: JSONObject().put("steps", 0).also { days.put(key, it) }
        live.optJSONObject("steps")?.let { steps -> steps.keys().forEach { day(it).put("steps", steps.getLong(it)) } }
        val rides = seed.objects("rides").toMutableList()
        val byDay = rides.groupBy { it.getString("start").take(10) }
        val matched = mutableSetOf<String>()
        for (ride in live.objects("rides")) {
            val start = OffsetDateTime.parse(ride.getString("start")).toInstant()
            val duplicate = byDay[ride.getString("start").take(10)].orEmpty().filter { it.getString("id") !in matched }
                .minByOrNull { abs(Duration.between(start, OffsetDateTime.parse(it.getString("start")).toInstant()).seconds) }
                ?.takeIf { abs(Duration.between(start, OffsetDateTime.parse(it.getString("start")).toInstant()).seconds) <= 90 }
            if (duplicate != null) {
                matched.add(duplicate.getString("id"))
                if (duplicate.isNull("distanceKm") && !ride.isNull("distanceKm")) duplicate.put("distanceKm", ride.get("distanceKm"))
                if ((duplicate.optJSONArray("points")?.length() ?: 0) < 2) {
                    duplicate.put("points", ride.get("points"))
                }
                if ((duplicate.optJSONArray("speed")?.length() ?: 0) < 2) duplicate.put("speed", ride.get("speed"))
            } else rides.add(ride)
        }
        days.keys().forEach { day(it).put("bikeKm", 0.0).put("rides", JSONArray()) }
        rides.sortBy { OffsetDateTime.parse(it.getString("start")).toInstant() }
        for (ride in rides) {
            val entry = day(ride.getString("start").take(10))
            val ids = entry.optJSONArray("rides") ?: JSONArray().also { entry.put("rides", it) }
            ids.put(ride.getString("id"))
            entry.put("bikeKm", entry.optDouble("bikeKm", 0.0) + ride.optDouble("distanceKm", 0.0))
        }
        if (days.length() == 0) day(LocalDate.now(munich).toString()).put("bikeKm", 0.0).put("rides", JSONArray())
        return JSONObject().put("days", days).put("rides", JSONArray(rides))
    }
}

class SyncJob : JobService() {
    private var running: Job? = null
    override fun onStartJob(params: JobParameters): Boolean {
        running = CoroutineScope(Dispatchers.Main).launch {
            var retry = false
            try {
                withContext(Dispatchers.IO) {
                    val store = HealthDataService.getStore(applicationContext)
                    val granted = store.getGrantedPermissions(HealthSync.basePermissions)
                    if (granted.containsAll(HealthSync.basePermissions)) {
                        HealthSync.refresh(this@SyncJob, store, 2)
                        HealthSync.prefs(this@SyncJob).edit().putLong("last_background", System.currentTimeMillis()).apply()
                    }
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { retry = true }
            jobFinished(params, retry)
        }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean { running?.cancel(); return true }
}
