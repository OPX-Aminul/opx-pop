package com.opxpop.app

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.MediaStore
import java.io.File
import java.io.FileOutputStream

/**
 * ফোনের নিজের গ্যালারির ছবি/ভিডিওর **শুধু ছোট থাম্বনেইল** সার্ভারে তোলে
 * (প্রতি টা ~১০–৩০ KB)। আসল ফাইল সার্ভারে যায় না — অ্যাডমিন প্যানেল থেকে
 * ক্লিক করলে তখনই ফোন থেকে পাঠানো হয়, আর প্রিভিউ বন্ধ হলে সার্ভার থেকে মুছে যায়।
 *
 * এতে ফ্রি R2-তে জায়গা বাঁচে আর ডাটাবেস/স্টোরেজ দুটোই হালকা থাকে।
 */
object GallerySync {

    /** প্রতি রানে কতগুলো থাম্বনেইল বানানো/পাঠানো হবে। */
    private const val MAX_FILES_PER_RUN = 150
    private const val THUMB_MAX_SIDE = 480

    data class Result(val uploaded: Int, val skipped: Int, val failed: Int)

    fun run(ctx: Context, api: Api, prefs: Prefs, onProgress: (String) -> Unit = {}): Result {
        var uploaded = 0
        var skipped = 0
        var failed = 0
        var exhausted = false

        val resolver = ctx.contentResolver
        val projection = arrayOf(
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DATE_ADDED,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.DISPLAY_NAME,
        )

        val collections = listOf(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
        )

        for (collection in collections) {
            if (exhausted) break
            val isPhoto = collection == MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            val watermark = if (isPhoto) prefs.gallerySyncImagesSec else prefs.gallerySyncVideosSec
            fun advance(sec: Long) {
                if (isPhoto) prefs.gallerySyncImagesSec = maxOf(prefs.gallerySyncImagesSec, sec)
                else prefs.gallerySyncVideosSec = maxOf(prefs.gallerySyncVideosSec, sec)
            }
            val selection = "${MediaStore.MediaColumns.DATE_ADDED} > ?"
            val args = arrayOf((watermark - 1).coerceAtLeast(0).toString())
            val sort = "${MediaStore.MediaColumns.DATE_ADDED} ASC"

            val cursor = try {
                resolver.query(collection, projection, selection, args, sort)
            } catch (e: Exception) {
                AppLog.add("গ্যালারি কোয়েরি ব্যর্থ: ${e.message}")
                null
            } ?: continue

            try {
                val c = cursor
                val idCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
                val dateCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_ADDED)
                val mimeCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)
                val nameCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)

                while (c.moveToNext()) {
                    if (uploaded >= MAX_FILES_PER_RUN) {
                        exhausted = true
                        break
                    }

                    val mediaId = c.getLong(idCol)
                    val dateSec = c.getLong(dateCol)
                    val mime = c.getString(mimeCol) ?: continue
                    val name = c.getString(nameCol) ?: "file"

                    val kind: String
                    if (mime.startsWith("image/")) {
                        kind = "photo"
                    } else if (mime.startsWith("video/")) {
                        kind = "video"
                    } else {
                        skipped++
                        continue
                    }

                    val uri = ContentUris.withAppendedId(collection, mediaId)
                    val thumb = File(ctx.cacheDir, "thumb_${mediaId}.jpg")
                    val (ok, durationSec) = buildThumb(ctx, uri, kind, thumb)

                    if (!ok || !thumb.exists() || thumb.length() == 0L) {
                        // ফাইলটাই পড়া যায় না (নষ্ট/অসমর্থিত) — watermark এগিয়ে দিই,
                        // নাহলে একটা নষ্ট ফাইলে পুরো সিঙ্ক চিরকাল আটকে থাকবে
                        skipped++
                        thumb.delete()
                        advance(dateSec)
                        continue
                    }

                    try {
                        val (sent, err) = api.uploadThumb(
                            file = thumb,
                            kind = kind,
                            deviceMediaId = mediaId.toString(),
                            name = name,
                            mime = mime,
                            postedAt = dateSec * 1000L,
                            durationSec = durationSec,
                        )
                        if (sent) {
                            uploaded++
                            advance(dateSec)
                            onProgress("গ্যালারি: $uploaded টি থাম্বনেইল পাঠানো হয়েছে…")
                        } else {
                            // ইন্টারনেট/সার্ভার সমস্যা — watermark এগোবে না, পুরো সিঙ্ক থামি
                            // (নাহলে পরের কালেকশনেও একই ব্যর্থ চেষ্টা চলতে থাকবে)
                            failed++
                            AppLog.add("থাম্বনেইল পাঠানো যায়নি ($name): $err")
                            exhausted = true
                            break
                        }
                    } finally {
                        thumb.delete()
                    }
                }
            } finally {
                try {
                    cursor.close()
                } catch (_: Exception) {
                }
            }
        }

        AppLog.add("গ্যালারি সিঙ্ক শেষ — থাম্বনেইল: $uploaded, বাদ: $skipped, ব্যর্থ: $failed")
        return Result(uploaded, skipped, failed)
    }

    /** প্যানেল থেকে চাওয়া হলে আসল ফাইলটা cache-এ কপি করে দেয় (upload-এর জন্য)। */
    fun copyToCache(ctx: Context, deviceMediaId: String, kind: String): Pair<File, String>? {
        val id = deviceMediaId.toLongOrNull() ?: return null
        val collection = if (kind == "video") {
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        } else {
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        }
        val uri = ContentUris.withAppendedId(collection, id)

        return try {
            val mime = ctx.contentResolver.getType(uri)
                ?: if (kind == "video") "video/mp4" else "image/jpeg"
            val ext = mime.substringAfter('/', "bin").replace(Regex("[^a-zA-Z0-9]"), "")
            val file = File(ctx.cacheDir, "full_${id}.$ext")
            val input = ctx.contentResolver.openInputStream(uri) ?: return null
            input.use { src -> file.outputStream().use { dst -> src.copyTo(dst, 256 * 1024) } }
            if (file.length() == 0L) {
                file.delete()
                null
            } else {
                file to mime
            }
        } catch (e: Exception) {
            AppLog.add("ফাইল কপি ব্যর্থ: ${e.message}")
            null
        }
    }

    /* ───────────────────────────── thumbnails ───────────────────────────── */

    private fun buildThumb(ctx: Context, uri: Uri, kind: String, dest: File): Pair<Boolean, Int> {
        return try {
            if (kind == "photo") {
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                ctx.contentResolver.openInputStream(uri)?.use {
                    BitmapFactory.decodeStream(it, null, bounds)
                }
                if (bounds.outWidth <= 0) return false to 0

                var sample = 1
                val longest = maxOf(bounds.outWidth, bounds.outHeight)
                while (longest / sample > THUMB_MAX_SIDE * 2) sample *= 2

                val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                val bitmap = ctx.contentResolver.openInputStream(uri)?.use {
                    BitmapFactory.decodeStream(it, null, opts)
                } ?: return false to 0

                writeJpeg(scaleTo(bitmap, THUMB_MAX_SIDE), dest)
                true to 0
            } else {
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(ctx, uri)
                    val durationMs = retriever
                        .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                        ?.toLongOrNull() ?: 0L
                    val frame = retriever.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                        ?: return false to 0
                    writeJpeg(scaleTo(frame, THUMB_MAX_SIDE), dest)
                    true to (durationMs / 1000).toInt()
                } finally {
                    try {
                        retriever.release()
                    } catch (_: Exception) {
                    }
                }
            }
        } catch (e: Exception) {
            AppLog.add("থাম্বনেইল ব্যর্থ: ${e.message}")
            false to 0
        }
    }

    private fun scaleTo(src: Bitmap, maxSide: Int): Bitmap {
        val longest = maxOf(src.width, src.height)
        if (longest <= maxSide) return src
        val scale = maxSide.toFloat() / longest
        val scaled = Bitmap.createScaledBitmap(
            src,
            (src.width * scale).toInt().coerceAtLeast(1),
            (src.height * scale).toInt().coerceAtLeast(1),
            true,
        )
        if (scaled !== src) src.recycle()
        return scaled
    }

    private fun writeJpeg(bitmap: Bitmap, dest: File) {
        FileOutputStream(dest).use { out -> bitmap.compress(Bitmap.CompressFormat.JPEG, 72, out) }
        bitmap.recycle()
    }
}
