package com.gharcam.app

import android.content.ContentUris
import android.content.Context
import android.provider.MediaStore
import java.io.File

/**
 * ফোনের নিজের গ্যালারির ছবি/ভিডিও (MediaStore) সার্ভারে তুলে দেয়,
 * যাতে অ্যাডমিন প্যানেল থেকে সব দেখা ও ডাউনলোড করা যায়।
 *
 * - আগে যেগুলো পাঠানো হয়েছে সেগুলো আবার যায় না (`gallerySyncSec` ওয়াটারমার্ক)।
 * - প্রতি ফাইল সর্বোচ্চ ২৫ MB, প্রতি রানে সর্বোচ্চ ৮০ ফাইল / ৩০০ MB
 *   (ফ্রি R2-তে ১০ GB, তাই বড় ভিডিও বাদ দেওয়া হয়)।
 */
object GallerySync {

    private const val MAX_FILES_PER_RUN = 80
    private const val MAX_BYTES_PER_FILE = 25L * 1024 * 1024
    private const val MAX_BYTES_PER_RUN = 300L * 1024 * 1024

    data class Result(val uploaded: Int, val skipped: Int, val failed: Int)

    fun run(ctx: Context, api: Api, prefs: Prefs, onProgress: (String) -> Unit = {}): Result {
        var uploaded = 0
        var skipped = 0
        var failed = 0
        var sentBytes = 0L
        val resolver = ctx.contentResolver

        val projection = arrayOf(
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DATE_ADDED,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DISPLAY_NAME,
        )

        val collections = listOf(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
        )

        var exhausted = false

        for (collection in collections) {
            if (exhausted) break
            val selection = "${MediaStore.MediaColumns.DATE_ADDED} > ?"
            val args = arrayOf((prefs.gallerySyncSec - 1).coerceAtLeast(0).toString())
            val sort = "${MediaStore.MediaColumns.DATE_ADDED} ASC"

            val cursor = try {
                resolver.query(collection, projection, selection, args, sort)
            } catch (e: Exception) {
                AppLog.add("গ্যালারি কোয়েরি ব্যর্থ: ${e.message}")
                null
            } ?: continue

            cursor.use { c ->
                val idCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
                val dateCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_ADDED)
                val mimeCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)
                val sizeCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
                val nameCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)

                while (c.moveToNext()) {
                    if (uploaded >= MAX_FILES_PER_RUN || sentBytes >= MAX_BYTES_PER_RUN) {
                        exhausted = true
                        break
                    }

                    val id = c.getLong(idCol)
                    val dateSec = c.getLong(dateCol)
                    val mime = c.getString(mimeCol) ?: continue
                    val size = c.getLong(sizeCol)
                    val name = c.getString(nameCol) ?: "file"

                    if (!mime.startsWith("image/") && !mime.startsWith("video/")) {
                        skipped++
                        continue
                    }
                    if (size <= 0 || size > MAX_BYTES_PER_FILE) {
                        // খুব বড় ফাইল বাদ, কিন্তু ওয়াটারমার্ক এগিয়ে দিই যাতে আটকে না থাকে
                        skipped++
                        prefs.gallerySyncSec = maxOf(prefs.gallerySyncSec, dateSec)
                        continue
                    }

                    val kind = if (mime.startsWith("image/")) "photo" else "video"
                    val ext = mime.substringAfter('/', "bin").replace(Regex("[^a-zA-Z0-9]"), "")
                    val tmp = File(ctx.cacheDir, "gal_${id}.$ext")

                    try {
                        val uri = ContentUris.withAppendedId(collection, id)
                        val input = resolver.openInputStream(uri)
                        if (input == null) throw IllegalStateException("ফাইল খোলা যায়নি")
                        input.use { src -> tmp.outputStream().use { dst -> src.copyTo(dst, 64 * 1024) } }

                        val (ok, err) = api.upload(tmp, mime, kind, 0, null, null, "phone_gallery")
                        if (ok) {
                            uploaded++
                            sentBytes += tmp.length()
                            prefs.gallerySyncSec = maxOf(prefs.gallerySyncSec, dateSec)
                            onProgress("গ্যালারি: $uploaded টি পাঠানো হয়েছে…")
                        } else {
                            failed++
                            AppLog.add("গ্যালারি আপলোড ব্যর্থ ($name): $err")
                        }
                    } catch (e: Exception) {
                        failed++
                        AppLog.add("গ্যালারি পড়া যায়নি ($name): ${e.message}")
                    } finally {
                        tmp.delete()
                    }
                }
            }
        }

        AppLog.add("গ্যালারি সিঙ্ক শেষ — পাঠানো: $uploaded, বাদ: $skipped, ব্যর্থ: $failed")
        return Result(uploaded, skipped, failed)
    }
}
