#include <jni.h>
#include <stddef.h>
#include <stdint.h>
#include "rnnoise.h"

#define RNNOISE_FRAME_SIZE 480

JNIEXPORT jlong JNICALL
Java_com_backspace_core_voice_NativeRnnoise_nativeCreate(JNIEnv *env, jclass clazz) {
    (void)env;
    (void)clazz;
    DenoiseState *st = rnnoise_create(NULL);
    return (jlong)(uintptr_t)st;
}

JNIEXPORT jfloat JNICALL
Java_com_backspace_core_voice_NativeRnnoise_nativeProcessFrame(
    JNIEnv *env,
    jclass clazz,
    jlong handle,
    jfloatArray inputArray,
    jfloatArray outputArray
) {
    (void)clazz;
    DenoiseState *st = (DenoiseState *)(uintptr_t)handle;
    if (st == NULL || inputArray == NULL || outputArray == NULL) {
        return 1.0f;
    }

    jsize inLen = (*env)->GetArrayLength(env, inputArray);
    jsize outLen = (*env)->GetArrayLength(env, outputArray);
    if (inLen < RNNOISE_FRAME_SIZE || outLen < RNNOISE_FRAME_SIZE) {
        return 1.0f;
    }

    jfloat inBuf[RNNOISE_FRAME_SIZE];
    jfloat outBuf[RNNOISE_FRAME_SIZE];
    (*env)->GetFloatArrayRegion(env, inputArray, 0, RNNOISE_FRAME_SIZE, inBuf);

    for (int i = 0; i < RNNOISE_FRAME_SIZE; i++) {
        inBuf[i] *= 32768.0f;
    }

    float vadProb = rnnoise_process_frame(st, outBuf, inBuf);

    for (int i = 0; i < RNNOISE_FRAME_SIZE; i++) {
        float v = outBuf[i] / 32768.0f;
        if (v > 1.0f) {
            v = 1.0f;
        } else if (v < -1.0f) {
            v = -1.0f;
        }
        outBuf[i] = v;
    }

    (*env)->SetFloatArrayRegion(env, outputArray, 0, RNNOISE_FRAME_SIZE, outBuf);
    return (jfloat)vadProb;
}

JNIEXPORT void JNICALL
Java_com_backspace_core_voice_NativeRnnoise_nativeDestroy(JNIEnv *env, jclass clazz, jlong handle) {
    (void)env;
    (void)clazz;
    DenoiseState *st = (DenoiseState *)(uintptr_t)handle;
    if (st != NULL) {
        rnnoise_destroy(st);
    }
}
