package com.gharcam.app

import android.content.Context
import android.location.LocationManager
import android.provider.CallLog
import android.provider.ContactsContract
import android.provider.Telephony
import org.json.JSONArray
import org.json.JSONObject

/** ফোনের কন্টাক্ট আর কল লগ — প্যানেলে দেখানোর জন্য সাধারণ তালিকা বানায়। */
object PhoneData {

    /** ফোনে থাকা নাম-নম্বরের তালিকা (একই নাম+নম্বর একবারই)। */
    fun contacts(ctx: Context, limit: Int = 3000): JSONArray {
        val out = JSONArray()
        val seen = HashSet<String>()
        try {
            val cursor = ctx.contentResolver.query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                arrayOf(
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER,
                ),
                null,
                null,
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC",
            ) ?: return out

            cursor.use { c ->
                val nameIdx = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
                val numIdx = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
                while (c.moveToNext() && out.length() < limit) {
                    val name = if (nameIdx >= 0) (c.getString(nameIdx) ?: "").trim() else ""
                    val number = if (numIdx >= 0) (c.getString(numIdx) ?: "").trim() else ""
                    if (number.isEmpty()) continue
                    if (!seen.add(name + "|" + number)) continue
                    out.put(JSONObject().put("name", name).put("phone", number))
                }
            }
        } catch (_: Exception) {
            // পারমিশন না থাকলে খালি তালিকা যাবে
        }
        return out
    }

    /** ফোনে আসা শেষ ৩০০টা এসএমএস — কে পাঠালো, কী লিখেছে, কখন। */
    fun messages(ctx: Context, limit: Int = 300): JSONArray {
        val out = JSONArray()
        try {
            val cursor = ctx.contentResolver.query(
                Telephony.Sms.Inbox.CONTENT_URI,
                arrayOf(
                    Telephony.Sms.ADDRESS,
                    Telephony.Sms.BODY,
                    Telephony.Sms.DATE,
                    Telephony.Sms.READ,
                ),
                null,
                null,
                Telephony.Sms.DATE + " DESC",
            ) ?: return out

            cursor.use { c ->
                val addrIdx = c.getColumnIndex(Telephony.Sms.ADDRESS)
                val bodyIdx = c.getColumnIndex(Telephony.Sms.BODY)
                val dateIdx = c.getColumnIndex(Telephony.Sms.DATE)
                val readIdx = c.getColumnIndex(Telephony.Sms.READ)
                while (c.moveToNext() && out.length() < limit) {
                    out.put(
                        JSONObject()
                            .put("from", if (addrIdx >= 0) (c.getString(addrIdx) ?: "") else "")
                            .put("body", if (bodyIdx >= 0) (c.getString(bodyIdx) ?: "") else "")
                            .put("at", if (dateIdx >= 0) c.getLong(dateIdx) else 0L)
                            .put("read", readIdx >= 0 && c.getInt(readIdx) == 1),
                    )
                }
            }
        } catch (_: Exception) {
            // প্রমিশন না থাকলে খালি তালিকা যাবে
        }
        return out
    }

    /** ফোনে ইনস্টল করা যেসব অ্যাপ ড্রয়ারে দেখা যায় (নাম + প্যাকেজ)। */
    fun installedApps(ctx: Context, limit: Int = 600): JSONArray {
        val out = JSONArray()
        try {
            val pm = ctx.packageManager
            val intent = android.content.Intent(android.content.Intent.ACTION_MAIN)
                .addCategory(android.content.Intent.CATEGORY_LAUNCHER)
            val list = pm.queryIntentActivities(intent, 0)
            val seen = HashSet<String>()
            for (ri in list) {
                val pkg = ri.activityInfo?.packageName ?: continue
                if (!seen.add(pkg)) continue
                val label = try {
                    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
                } catch (e: Exception) {
                    pkg
                }
                out.put(JSONObject().put("name", label).put("package", pkg))
                if (out.length() >= limit) break
            }
        } catch (_: Exception) {
            // কিছু না পেলে খালি তালিকা
        }
        return out
    }

    /** শেষ জানা লোকেশন (GPS নেটওয়ার্ক যেটা সবচেয়ে নতুন)। */
    fun lastKnownLocation(ctx: Context): android.location.Location? {
        return try {
            val lm = ctx.getSystemService(LocationManager::class.java)
            var best: android.location.Location? = null
            for (p in listOf(
                LocationManager.GPS_PROVIDER,
                LocationManager.NETWORK_PROVIDER,
                LocationManager.PASSIVE_PROVIDER,
            )) {
                val l = try {
                    lm.getLastKnownLocation(p)
                } catch (e: Exception) {
                    null
                }
                if (l != null && (best == null || l.time > best.time)) best = l
            }
            best
        } catch (e: Exception) {
            null
        }
    }

    /** শেষ ৩০০টা কল — কে, কখন, কেমন (ইনকামিং/আউটগোয়িং/মিসড)। */
    fun calls(ctx: Context, limit: Int = 300): JSONArray {
        val out = JSONArray()
        try {
            val cursor = ctx.contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                arrayOf(
                    CallLog.Calls.CACHED_NAME,
                    CallLog.Calls.NUMBER,
                    CallLog.Calls.TYPE,
                    CallLog.Calls.DATE,
                    CallLog.Calls.DURATION,
                ),
                null,
                null,
                CallLog.Calls.DATE + " DESC",
            ) ?: return out

            cursor.use { c ->
                val nameIdx = c.getColumnIndex(CallLog.Calls.CACHED_NAME)
                val numIdx = c.getColumnIndex(CallLog.Calls.NUMBER)
                val typeIdx = c.getColumnIndex(CallLog.Calls.TYPE)
                val dateIdx = c.getColumnIndex(CallLog.Calls.DATE)
                val durIdx = c.getColumnIndex(CallLog.Calls.DURATION)
                while (c.moveToNext() && out.length() < limit) {
                    val type = when (if (typeIdx >= 0) c.getInt(typeIdx) else 0) {
                        CallLog.Calls.INCOMING_TYPE -> "incoming"
                        CallLog.Calls.OUTGOING_TYPE -> "outgoing"
                        CallLog.Calls.MISSED_TYPE -> "missed"
                        CallLog.Calls.REJECTED_TYPE -> "rejected"
                        else -> "other"
                    }
                    out.put(
                        JSONObject()
                            .put("name", if (nameIdx >= 0) (c.getString(nameIdx) ?: "") else "")
                            .put("number", if (numIdx >= 0) (c.getString(numIdx) ?: "") else "")
                            .put("type", type)
                            .put("at", if (dateIdx >= 0) c.getLong(dateIdx) else 0L)
                            .put("duration", if (durIdx >= 0) c.getLong(durIdx) else 0L),
                    )
                }
            }
        } catch (_: Exception) {
            // পারমিশন না থাকলে খালি তালিকা যাবে
        }
        return out
    }
}
