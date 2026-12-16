package dev.lumi.test_v1

import android.annotation.SuppressLint
import android.media.*
import android.os.Handler
import android.os.Looper
import java.nio.ByteBuffer
import java.util.ArrayDeque

/** Main-thread output queue. Only frames consumed by AudioTrack advance the UI. */
internal class VoiceAudio(private val emit: (String, Any) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var recorder: AudioRecord? = null
    private var output: AudioTrack? = null
    private val pending = ArrayDeque<ByteBuffer>()
    private var head = 0L
    private var written = 0L

    private val pump = object : Runnable {
        override fun run() {
            val track = output ?: return
            while (pending.isNotEmpty()) {
                val chunk = pending.first()
                val n = track.write(chunk, chunk.remaining(), AudioTrack.WRITE_NON_BLOCKING)
                if (n < 0) { emit("audioFailed", n); return }
                written += n / 2
                if (chunk.hasRemaining()) break
                pending.removeFirst()
            }
            val position = track.playbackHeadPosition.toLong() and 0xffffffffL
            if (position != head) {
                head = position
                emit("position", head)
            }
            if (head < written || pending.isNotEmpty()) main.postDelayed(this, 12)
        }
    }

    @SuppressLint("MissingPermission")
    fun start() {
        if (recorder != null) return
        val bytes = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val input = AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, 16000,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(bytes, 4096))
        recorder = input
        try {
            input.startRecording()
            check(input.recordingState == AudioRecord.RECORDSTATE_RECORDING)
        } catch (e: Exception) { recorder = null; input.release(); throw e }
        Thread({
            val block = ByteArray(640) // 20 ms
            try {
                while (recorder === input) {
                    val n = input.read(block, 0, block.size)
                    if (n <= 0) break
                    val frame = block.copyOf(n)
                    main.post { if (recorder === input) emit("mic", frame) }
                }
            } finally {
                input.release()
                main.post { if (recorder === input) { recorder = null; emit("audioFailed", -1) } }
            }
        }, "Lumi microphone").start()
    }

    fun enqueue(pcm: ByteArray) {
        if (pcm.isEmpty()) return
        if (output == null) {
            val min = AudioTrack.getMinBufferSize(24000, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val track = AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(AudioFormat.Builder().setSampleRate(24000)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setBufferSizeInBytes(maxOf(min, 3840)).setTransferMode(AudioTrack.MODE_STREAM).build()
            output = track
            // Allow a short final chunk to play even when it doesn't fill the track.
            if (android.os.Build.VERSION.SDK_INT >= 31) track.setStartThresholdInFrames(1)
            track.play()
        }
        pending.add(ByteBuffer.wrap(pcm))
        main.removeCallbacks(pump)
        pump.run()
    }

    fun stop() {
        val input = recorder
        recorder = null
        try { input?.stop() } catch (_: IllegalStateException) {}
        main.removeCallbacks(pump)
        output?.run { pause(); flush(); release() }
        output = null
        pending.clear()
        head = 0
        written = 0
    }
}
