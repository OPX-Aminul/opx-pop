package com.gharcam.app

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityService.ScreenshotResult
import android.accessibilityservice.AccessibilityService.TakeScreenshotCallback
import android.graphics.Bitmap
import android.os.Build
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayOutputStream
import kotlin.coroutines.resume

/**
 * স্ক্রিনশট নেওয়ার জন্য ছোট একটা অ্যাক্সেসিবিলিটি সার্ভিস।
 *
 * Android 11 (API 30) থেকে AccessibilityService নিজেই পর্দার ছবি তুলতে পারে —
 * MediaProjection-এর মতো বারবার "শেয়ার করবেন?" ডায়ালগ লাগে না। ফোনের সেটিংসে
 * একবার "ঘর ক্যামেরা" চালু করলেই রিস্টার্টের পরেও নিজে থেকেই কাজ করে।
 */
class ScreenService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        AppLog.add("স্ক্রিনশট চালু হয়েছে ✅")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // ইভেন্ট লাগে না — শুধু স্ক্রিনশট নেওয়ার ক্ষমতা দরকার
    }

    override fun onInterrupt() {}

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    private suspend fun grab(): ByteArray? {
        if (Build.VERSION.SDK_INT < 30) return null
        return suspendCancellableCoroutine { cont ->
            try {
                takeScreenshot(Display.DEFAULT_DISPLAY, mainExecutor, object : TakeScreenshotCallback {
                    override fun onSuccess(result: ScreenshotResult) {
                        val bytes = try {
                            val bmp = Bitmap.wrapHardwareBuffer(result.hardwareBuffer, result.colorSpace)
                            val stream = ByteArrayOutputStream()
                            bmp?.compress(Bitmap.CompressFormat.JPEG, 90, stream)
                            bmp?.recycle()
                            stream.toByteArray()
                        } catch (e: Exception) {
                            null
                        } finally {
                            try {
                                result.hardwareBuffer.close()
                            } catch (_: Exception) {
                            }
                        }
                        if (cont.isActive) cont.resume(bytes)
                    }

                    override fun onFailure(errorCode: Int) {
                        if (cont.isActive) cont.resume(null)
                    }
                })
            } catch (e: Exception) {
                if (cont.isActive) cont.resume(null)
            }
        }
    }

    companion object {
        @Volatile
        var instance: ScreenService? = null
            private set

        /** সেটিংসে স্ক্রিনশট চালু করা আছে কি না। */
        val enabled: Boolean
            get() = instance != null

        /** পর্দার ছবি তুলে JPEG বাইট দেয়; না পারলে null। */
        suspend fun capture(timeoutMs: Long = 30_000): ByteArray? {
            val svc = instance ?: return null
            return withTimeoutOrNull(timeoutMs) { svc.grab() }
        }
    }
}
