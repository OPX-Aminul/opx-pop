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

    /** কিউয়ের জন্য আলাদা লক — নেটওয়ার্কের সময় এই লক ধরে রাখা হয় না। */
    private val lock = Any()

    private fun read(ctx: Context): JSONArray {
        val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]") ?: "[]"
        return try {
            JSONArray(raw)
        } catch (e: Exception) {
            JSONArray()
        }
    }

    private fun write(ctx: Context, arr: JSONArray) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY, arr.toString())
            .apply()
    }

    fun add(ctx: Context, item: org.json.JSONObject) {
        synchronized(lock) {
            val arr = read(ctx)
            arr.put(item)
            while (arr.length() > MAX) arr.remove(0)
            write(ctx, arr)
        }
    }

    fun pendingCount(ctx: Context): Int = synchronized(lock) { read(ctx).length() }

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

    private fun flush(ctx: Context) {
        val prefs = Prefs(ctx)
        if (!prefs.isConfigured) return

        // ১) লক নিয়ে শুধু ব্যাচটা কপি করি (নেটওয়ার্ক এখানে নয়)
        val batch = JSONArray()
        val sentIds = HashSet<String>()
        synchronized(lock) {
            val arr = read(ctx)
            if (arr.length() == 0) return
            val n = minOf(arr.length(), BATCH)
            for (i in 0 until n) {
                val item = arr.getJSONObject(i)
                batch.put(item)
                sentIds.add(item.optString("id"))
            }
        }

        // ২) লক ছাড়া সার্ভারে পাঠাই — নোটিফিকেশন আসতে থাকলেও আটকে থাকে না
        val api = Api(ctx, prefs)
        if (!api.pushNotifications(batch)) return

        // ৩) যেগুলো গেছে শুধু সেগুলোই বাদ দিই (এর মধ্যে নতুন যোগ হলেও হারায় না)
        synchronized(lock) {
            val arr = read(ctx)
            val rest = JSONArray()
            for (i in 0 until arr.length()) {
                val item = arr.getJSONObject(i)
                if (!sentIds.contains(item.optString("id"))) rest.put(item)
            }
            write(ctx, rest)
        }
    }
}
