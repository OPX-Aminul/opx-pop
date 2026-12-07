package com.gharcam.app

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

/**
 * চুরি-সুরক্ষা: অ্যাপটা ডিভাইস অ্যাডমিন হিসেবে চালু থাকলে ফোন থেকে সাধারণভাবে
 * আনইনস্টল করা যায় না — আগে সেটিংসে গিয়ে অ্যাডমিন বন্ধ করতে হয়।
 * কেউ বন্ধ করলে সাথে সাথে সার্ভারে খবর যায়, প্যানেলে লাল সতর্কবার্তা দেখায়।
 */
class AdminReceiver : DeviceAdminReceiver() {

    override fun onDisableRequested(context: Context, intent: Intent): CharSequence =
        "⚠️ এই অ্যাডমিন বন্ধ করলে চুরি হলে ফোনটা খুঁজে পাওয়ার সুবিধাটা থাকবে না।"

    override fun onEnabled(context: Context, intent: Intent) {
        notifyServer(context, "admin_on")
    }

    override fun onDisabled(context: Context, intent: Intent) {
        notifyServer(context, "admin_off")
    }

    /** নেটওয়ার্ক কল মেইন থ্রেডে নয় — ছোট চাইল্ড থ্রেডে, ব্যর্থ হলেও অ্যাপ ভাঙে না। */
    private fun notifyServer(context: Context, event: String) {
        Thread {
            try {
                val prefs = Prefs(context)
                if (prefs.serverUrl.isBlank() || prefs.deviceToken.isBlank()) return@Thread
                Api(context, prefs).alert(event)
            } catch (_: Exception) {
                // সার্ভারে পৌঁছাতে না পারলেও ফোনের কাজ থামে না
            }
        }.start()
    }
}
