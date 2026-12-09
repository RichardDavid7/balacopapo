package com.backspace.core.voice

/**
 * Wrapper JNI para o RNNoise neural nativo da Xiph.Org (48 kHz / 480 samples por frame de 10 ms).
 * Aceita e retorna samples normalizados em [-1.0, 1.0]; a escala int16 interna é feita no C.
 */
internal class NativeRnnoise private constructor(
    private var handle: Long,
) : AutoCloseable {
    val frameSize: Int = FRAME_SIZE

    fun processFrame(input: FloatArray, output: FloatArray): Float {
        val h = handle
        if (h == 0L || input.size < FRAME_SIZE || output.size < FRAME_SIZE) return 1.0f
        return nativeProcessFrame(h, input, output)
    }

    override fun close() {
        val h = handle
        if (h != 0L) {
            handle = 0L
            nativeDestroy(h)
        }
    }

    companion object {
        const val FRAME_SIZE = 480

        private val libraryLoaded: Boolean by lazy {
            runCatching {
                System.loadLibrary("balacopapo_rnnoise")
                true
            }.getOrDefault(false)
        }

        fun create(): NativeRnnoise? {
            if (!libraryLoaded) return null
            val ptr = runCatching { nativeCreate() }.getOrDefault(0L)
            return if (ptr != 0L) NativeRnnoise(ptr) else null
        }

        @JvmStatic
        private external fun nativeCreate(): Long

        @JvmStatic
        private external fun nativeProcessFrame(handle: Long, input: FloatArray, output: FloatArray): Float

        @JvmStatic
        private external fun nativeDestroy(handle: Long)
    }
}
