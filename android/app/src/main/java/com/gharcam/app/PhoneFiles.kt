package com.gharcam.app

import android.os.Environment
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * ফোনের ফাইল ব্রাউজার — প্যানেল থেকে ফোল্ডারের তালিকা দেখানো আর দরকারি ফাইল আনা।
 * Android 11+ এ অন্য অ্যাপের ফোল্ডার দেখতে "সব ফাইল অ্যাক্সেস" অনুমতি লাগে।
 */
object PhoneFiles {

    private const val MAX_ITEMS = 500

    /** ফোনের শেয়ার্ড স্টোরেজের গোড়া (/storage/emulated/0)। */
    fun rootPath(): String =
        Environment.getExternalStorageDirectory()?.absolutePath ?: "/storage/emulated/0"

    /** খালি পাথ হলে স্টোরেজের গোড়া ধরে নেয়। */
    fun resolve(path: String?): File {
        val raw = path?.trim().orEmpty()
        return if (raw.isEmpty()) File(rootPath()) else File(raw)
    }

    /** একটা ফোল্ডারের ভেতরের তালিকা — ফোল্ডার আগে, তারপর নাম অনুযায়ী। */
    fun listing(path: String?): JSONObject {
        val dir = resolve(path)
        val out = JSONObject().put("dir", dir.absolutePath).put("parent", parentOf(dir))

        if (!dir.exists() || !dir.isDirectory) {
            return out.put("items", JSONArray())
                .put("error", "ফোল্ডারটা পাওয়া যায়নি — ফোনে “সব ফাইল অ্যাক্সেস” দেওয়া আছে কি?")
        }

        val entries = try {
            dir.listFiles()
        } catch (e: Exception) {
            null
        }
        if (entries == null) {
            return out.put("items", JSONArray())
                .put("error", "এই ফোল্ডার পড়া যায়নি — ফোনে “সব ফাইল অ্যাক্সেস” দিন")
        }

        val sorted = entries
            .asSequence()
            .filter { !it.name.startsWith(".") }
            .sortedWith(compareBy({ !it.isDirectory }, { it.name.lowercase() }))
            .take(MAX_ITEMS)
            .toList()

        val items = JSONArray()
        for (f in sorted) {
            items.put(
                JSONObject()
                    .put("name", f.name)
                    .put("dir", f.isDirectory)
                    .put("size", if (f.isDirectory) 0L else f.length())
                    .put("at", f.lastModified()),
            )
        }
        return out.put("items", items)
    }

    /** সাব-ফোল্ডারে গেলে প্যারেন্ট; স্টোরেজের গোড়ায় পৌঁছে গেলে null। */
    fun parentOf(dir: File): String? {
        val abs = dir.absolutePath
        val root = rootPath()
        if (abs == root || abs == "/" || abs.length <= root.length) return null
        return dir.parent
    }

    /** আপলোডের জন্য MIME — না জানা থাকলে octet-stream। */
    fun mimeOf(file: File): String {
        val ext = file.extension.lowercase()
        val fromMap = try {
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
        } catch (e: Exception) {
            null
        }
        if (!fromMap.isNullOrBlank()) return fromMap
        return when (ext) {
            "log", "txt", "md", "csv" -> "text/plain"
            "json" -> "application/json"
            "zip" -> "application/zip"
            "apk" -> "application/vnd.android.package-archive"
            "pdf" -> "application/pdf"
            else -> "application/octet-stream"
        }
    }
}
