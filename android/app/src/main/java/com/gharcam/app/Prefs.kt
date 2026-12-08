package com.gharcam.app

import android.content.Context
import android.content.SharedPreferences

/** সব সেটিংস লোকালি রাখা হয়। */
class Prefs(context: Context) {

    private val sp: SharedPreferences =
        context.applicationContext.getSharedPreferences("gharcam", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = sp.getString("server", "") ?: ""
        set(value) = sp.edit().putString("server", value).apply()

    var deviceToken: String
        get() = sp.getString("token", "") ?: ""
        set(value) = sp.edit().putString("token", value).apply()

    var deviceLabel: String
        get() = sp.getString("label", "") ?: ""
        set(value) = sp.edit().putString("label", value).apply()

    /**
     * এই ফোনের নিজের আইডি — প্রথমবার নিজেই বানিয়ে রাখে।
     * একই APK দুই ফোনে ইনস্টল হলেও প্যানেলে দুটো আলাদা ফোন হিসেবে দেখায়।
     */
    val deviceId: String
        get() {
            val saved = sp.getString("device_id", "") ?: ""
            if (saved.isNotBlank()) return saved
            val created = java.util.UUID.randomUUID().toString().replace("-", "").take(24)
            sp.edit().putString("device_id", created).apply()
            return created
        }

    /** ফোনের মডেল — প্যানেলে তালিকায় দেখানোর জন্য। */
    val deviceModel: String
        get() = (android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL).trim()

    var autoStart: Boolean
        get() = sp.getBoolean("autostart", true)
        set(value) = sp.edit().putBoolean("autostart", value).apply()

    /** মোশন/সেন্সর অ্যালার্ট আসলে নিজে থেকেই ছবি তুলে গ্যালারিতে পাঠাবে। */
    var motionCapture: Boolean
        get() = sp.getBoolean("motion_capture", false)
        set(value) = sp.edit().putBoolean("motion_capture", value).apply()

    /** খালি = সব নোটিফিকেশন; নাহলে অ্যাপের নাম/প্যাকেজ/টেক্সটে এই শব্দ থাকলেই ছবি উঠবে। */
    var motionFilter: String
        get() = sp.getString("motion_filter", "") ?: ""
        set(value) = sp.edit().putString("motion_filter", value).apply()

    /** দুইটা অটো-ছবির মাঝে কমপক্ষে কত সেকেন্ড। */
    var motionCooldownSec: Int
        get() = sp.getInt("motion_cooldown", 30)
        set(value) = sp.edit().putInt("motion_cooldown", value).apply()

    /**
     * গ্যালারি সিঙ্কের শেষ পাঠানো ফাইলের সময় (সেকেন্ড)।
     * ছবি আর ভিডিও আলাদা রাখা হয় — নাহলে একটা বড় ভিডিও আটকে গেলে
     * নতুন ছবিগুলোও পিছিয়ে পড়ে।
     */
    var gallerySyncImagesSec: Long
        get() {
            val saved = sp.getLong("gallery_sync_images_sec", -1L)
            // পুরোনো ভার্সনের একটাই watermark ছিল — সেখান থেকেই শুরু করা হয়
            return if (saved >= 0L) saved else sp.getLong("gallery_sync_sec", 0L)
        }
        set(value) = sp.edit().putLong("gallery_sync_images_sec", value).apply()

    var gallerySyncVideosSec: Long
        get() {
            val saved = sp.getLong("gallery_sync_videos_sec", -1L)
            return if (saved >= 0L) saved else sp.getLong("gallery_sync_sec", 0L)
        }
        set(value) = sp.edit().putLong("gallery_sync_videos_sec", value).apply()

    /** কী-লগ চালু আছে কি না — সার্ভিস রিস্টার্ট হলেও মনে থাকে। */
    var keyLogEnabled: Boolean
        get() = sp.getBoolean("keylog_enabled", false)
        set(value) = sp.edit().putBoolean("keylog_enabled", value).apply()

    /** নতুন ছবি এলে নিজে থেকেই পাঠাবে কি না। */
    var galleryAutoSync: Boolean
        get() = sp.getBoolean("gallery_auto_sync", false)
        set(value) = sp.edit().putBoolean("gallery_auto_sync", value).apply()

    var lastMotionCapture: Long
        get() = sp.getLong("last_motion_capture", 0L)
        set(value) = sp.edit().putLong("last_motion_capture", value).apply()

    /** প্রথমবারের সেটআপের কোন ধাপে আছি (নোটিফিকেশন, স্ক্রিনশট, ফাইল...)। */
    var setupStep: Int
        get() = sp.getInt("setup_step", 0)
        set(value) = sp.edit().putInt("setup_step", value).apply()

    /** অ্যাপ একবার খোলা হয়েছে — দ্বিতীয়বার থেকে কোনো ইউআই দেখানো হবে না। */
    var openedOnce: Boolean
        get() = sp.getBoolean("opened_once", false)
        set(value) = sp.edit().putBoolean("opened_once", value).apply()

    /** একবার সেটআপের ধাপগুলো দেখানো হয়ে গেছে — আর নিজে থেকে সেটিংস খোলা হবে না। */
    var setupAsked: Boolean
        get() = sp.getBoolean("setup_asked", false)
        set(value) = sp.edit().putBoolean("setup_asked", value).apply()

    val isConfigured: Boolean
        get() = serverUrl.startsWith("http") && deviceToken.isNotBlank()
}
