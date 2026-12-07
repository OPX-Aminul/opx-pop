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
        get() = sp.getString("label", "আমার ফোন") ?: "আমার ফোন"
        set(value) = sp.edit().putString("label", value).apply()

    var autoStart: Boolean
        get() = sp.getBoolean("autostart", true)
        set(value) = sp.edit().putBoolean("autostart", value).apply()

    val isConfigured: Boolean
        get() = serverUrl.startsWith("http") && deviceToken.isNotBlank()
}
