package com.gharcam.app

import android.content.Context
import org.json.JSONArray
import java.util.concurrent.Executors

/**
 * ফোনে আসা নোটিফিকেশন প্রথমে লোকালি জমা হয়, তারপর সার্ভারে ব্যাচ আকারে যায়।
 * ইন্টারনেট না থাকলেও নোটিফিকেশন হারায় না (সর্বশেষ ২০০টা রাখা হয়)।
 */
object NotifQueue {

    private const val PREFS = "gharcam_notifq"
    private const val KEY = "queue"
    private const val MAX = 200
    private const val BATCH = 40

    private val executor = Executors.newSingleThreadExecutor()

    @Synchronized
    private fun read(ctx: Context): JSONArray {
        val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]") ?: "[]"
        return try {
            JSONArray(raw)
        } catch (e: Exception) {
            JSONArray()
        }
    }

    @Synchronized
    private fun write(ctx: Context, arr: JSONArray) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY, arr.toString())
            .apply()
    }

    @Synchronized
    fun add(ctx: Context, item: org.json.JSONObject) {
        val arr = read(ctx)
        arr.put(item)
        while (arr.length() > MAX) arr.remove(0)
        write(ctx, arr)
    }

    fun pendingCount(ctx: Context): Int = read(ctx).length()

    /** ব্যাকগ্রাউন্ড থ্রেডে সার্ভারে পাঠানোর চেষ্টা করে। */
    fun flushAsync(ctx: Context) {
        val app = ctx.applicationContext
        executor.execute {
            try {
                flush(app)
            } catch (e: Exception) {
                AppLog.add("নোটিফিকেশন আপলোড ব্যর্থ: ${e.message}")
            }
        }
    }

    @Synchronized
    private fun flush(ctx: Context) {
        val prefs = Prefs(ctx)
        if (!prefs.isConfigured) return

        val arr = read(ctx)
        if (arr.length() == 0) return

        val n = minOf(arr.length(), BATCH)
        val batch = JSONArray()
        for (i in 0 until n) batch.put(arr.getJSONObject(i))

        val api = Api(ctx, prefs)
        if (!api.pushNotifications(batch)) return

        val rest = JSONArray()
        for (i in n until arr.length()) rest.put(arr.getJSONObject(i))
        write(ctx, rest)
    }
}
