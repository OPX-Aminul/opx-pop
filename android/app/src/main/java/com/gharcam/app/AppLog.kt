package com.gharcam.app

import java.text.SimpleDateFormat
import java.util.ArrayDeque
import java.util.Date
import java.util.Locale

/** অ্যাপের ভেতরের লগ (অ্যাক্টিভিটি ও সার্ভিস দুটোই পড়তে পারে)। */
object AppLog {

    private const val MAX = 250
    private val lines = ArrayDeque<String>()
    private val fmt = SimpleDateFormat("HH:mm:ss", Locale.US)

    @Synchronized
    fun add(message: String) {
        lines.addLast(fmt.format(Date()) + "  " + message)
        while (lines.size > MAX) lines.removeFirst()
    }

    @Synchronized
    fun text(): String = lines.joinToString("\n")

    @Synchronized
    fun clear() = lines.clear()
}

/** সার্ভিসের বর্তমান অবস্থা — অ্যাক্টিভিটি দেখায়। */
object ServiceState {
    @Volatile
    var status: String = "বন্ধ"
}
