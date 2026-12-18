package dev.lumi.test_v1

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.view.Surface
import kotlin.math.abs
import kotlin.math.exp

/** Motion is expressed in device coordinates, then rotated into screen space. */
internal class GazeSensors(
    context: Context,
    private val rotation: () -> Int,
    private val send: (Float, Float) -> Unit
) : SensorEventListener {
    private val sensors = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val neutral = FloatArray(2)
    private val tilt = FloatArray(2)
    private var accelTime = 0L
    private var gyroTime = 0L
    private var sentTime = 0L
    private var gyroX = 0f
    private var gyroY = 0f
    private var lastX = 0f
    private var lastY = 0f

    fun start() {
        stop()
        for (type in listOf(Sensor.TYPE_ACCELEROMETER, Sensor.TYPE_GYROSCOPE)) {
            sensors.getDefaultSensor(type)?.let { sensors.registerListener(this, it, 20_000) }
        }
    }

    fun stop() {
        sensors.unregisterListener(this)
        accelTime = 0L
        gyroTime = 0L
        sentTime = 0L
        tilt.fill(0f)
        gyroX = 0f
        gyroY = 0f
        if (lastX != 0f || lastY != 0f) send(0f, 0f)
        lastX = 0f
        lastY = 0f
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    override fun onSensorChanged(event: SensorEvent) {
        val time = event.timestamp
        val v = event.values
        if (event.sensor.type == Sensor.TYPE_ACCELEROMETER) {
            // The slow reference follows a held pose so the eyes settle to center.
            val dt = ((time - accelTime) * 1e-9).coerceIn(0.0, 0.1)
            for (axis in 0..1) {
                val sample = -v[axis] / SensorManager.GRAVITY_EARTH
                if (accelTime == 0L) neutral[axis] = sample
                neutral[axis] += (sample - neutral[axis]) * (1 - exp(-dt / 0.65)).toFloat()
                val target = (sample - neutral[axis]) * 3.8f
                tilt[axis] += (target - tilt[axis]) * (1 - exp(-dt / 0.07)).toFloat()
            }
            accelTime = time
        } else {
            gyroX = v[1] * 0.52f
            gyroY = -v[0] * 0.52f
            gyroTime = time
        }
        if (time - sentTime < 30_000_000L) return
        sentTime = time
        val fresh = time - gyroTime in 0L..100_000_000L
        val x = soften(tilt[0] + if (fresh) gyroX else 0f)
        val y = soften(tilt[1] + if (fresh) gyroY else 0f)
        val (sx, sy) = when (rotation()) {
            Surface.ROTATION_90 -> y to -x
            Surface.ROTATION_180 -> -x to -y
            Surface.ROTATION_270 -> -y to x
            else -> x to y
        }
        if (abs(sx-lastX) >= .004f || abs(sy-lastY) >= .004f ||
            (sx == 0f && lastX != 0f) || (sy == 0f && lastY != 0f)) {
            send(sx, sy)
            lastX = sx
            lastY = sy
        }
    }

    private fun soften(value: Float): Float {
        val magnitude = ((abs(value) - 0.035f) / 0.965f).coerceIn(0f, 1f)
        return if (value < 0f) -magnitude else magnitude
    }
}
