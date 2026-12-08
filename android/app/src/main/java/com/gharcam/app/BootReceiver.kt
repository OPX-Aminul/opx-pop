package com.gharcam.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

/** ফোন রিস্টার্ট হলে অ্যাপ নিজে থেকে আবার চালু হয়ে যায়। */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val prefs = Prefs(context)
        if (!prefs.autoStart || !prefs.isConfigured) return
        try {
            ContextCompat.startForegroundService(
                context,
                CamService.intent(context, CamService.ACTION_START),
            )
            AppLog.add("রিস্টার্টের পর সার্ভিস চালু করা হলো")
        } catch (e: Exception) {
            // Android 12+ এ ব্যাকগ্রাউন্ড থেকে সার্ভিস শুরু করতে দেয় না — ক্র্যাশ না করে লগ রাখি
            AppLog.add("রিস্টার্টের পর সার্ভিস চালু করা যায়নি: ${e.message} — ফোনে অ্যাপটা একবার খুলুন")
        }
    }
}
