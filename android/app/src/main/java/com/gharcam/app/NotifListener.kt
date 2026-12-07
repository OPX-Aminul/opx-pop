package com.gharcam.app

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.UUID

/**
 * ফোনে যেসব নোটিফিকেশন আসে (যেমন দরজার মোশন সেন্সর অ্যাপের অ্যালার্ট) সেগুলো
 * সার্ভারে পাঠিয়ে দেয়, যাতে অ্যাডমিন প্যানেল থেকে ৫ দিনের হিস্ট্রি ও লাইভ দেখা যায়।
 *
 * চালু করতে: Settings → Notification access → ঘর ক্যামেরা চালু করুন।
 */
class NotifListener : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        // নিজের অ্যাপের নোটিফিকেশন (ফোরগ্রাউন্ড সার্ভিস) বাদ
        if (sbn.packageName == packageName) return

        val notification = sbn.notification ?: return
        val extras = notification.extras ?: return

        // চলমান (ongoing) নোটিফিকেশন বাদ দিলে তালিকা পরিষ্কার থাকে
        if (notification.flags and Notification.FLAG_ONGOING_EVENT != 0) return

        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val big = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
        val text = (big ?: extras.getCharSequence(Notification.EXTRA_TEXT)?.toString())
            ?.toString()
            ?.trim()
            .orEmpty()

        if (title.isEmpty() && text.isEmpty()) return

        val app = appLabel(sbn.packageName)
        val postedAt = if (sbn.postTime > 0) sbn.postTime else System.currentTimeMillis()
        val id = UUID.nameUUIDFromBytes((sbn.key + "|" + postedAt).toByteArray()).toString()

        val item = JSONObject()
            .put("id", id)
            .put("package", sbn.packageName)
            .put("app", app)
            .put("title", title.take(300))
            .put("body", text.take(2000))
            .put("postedAt", postedAt)

        NotifQueue.add(this, item)
        NotifQueue.flushAsync(this)
        AppLog.add("নোটিফিকেশন: $app — ${title.ifBlank { text }.take(60)}")

        maybeMotionCapture(sbn.packageName, app, title, text)
    }

    /**
     * মোশন সেন্সর/দরজার অ্যালার্ট এলে সাথে সাথে ক্যামেরা দিয়ে ছবি তুলে গ্যালারিতে পাঠায়।
     * Cooldown দেওয়া আছে যাতে একই মোশনে ১০০টা ছবি না ওঠে।
     */
    private fun maybeMotionCapture(pkg: String, app: String, title: String, text: String) {
        val prefs = Prefs(this)
        if (!prefs.motionCapture) return

        val filter = prefs.motionFilter.trim()
        if (filter.isNotEmpty()) {
            val haystack = "$pkg $app $title $text".lowercase()
            if (!haystack.contains(filter.lowercase())) return
        }

        val now = System.currentTimeMillis()
        val cooldownMs = prefs.motionCooldownSec.coerceIn(5, 3600) * 1000L
        if (now - prefs.lastMotionCapture < cooldownMs) return
        prefs.lastMotionCapture = now

        try {
            ContextCompat.startForegroundService(this, CamService.intent(this, CamService.ACTION_CAPTURE))
        } catch (e: Exception) {
            AppLog.add("মোশন ক্যাপচার শুরু হয়নি: ${e.message}")
        }
    }

    private fun appLabel(pkg: String): String = try {
        val pm = packageManager
        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
    } catch (e: Exception) {
        pkg
    }
}
