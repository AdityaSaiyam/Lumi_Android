package dev.lumi.test_v1

import android.content.Context
import android.content.ContentValues
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

internal class LumiStore(context: Context) : SQLiteOpenHelper(context, "conversations.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE turns (id INTEGER PRIMARY KEY, event_key TEXT UNIQUE NOT NULL, transcript TEXT NOT NULL, reply TEXT NOT NULL)")
    }
    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    fun append(key: String, transcript: String, reply: String) {
        writableDatabase.insertWithOnConflict("turns", null, ContentValues().apply {
            put("event_key", key)
            put("transcript", transcript)
            put("reply", reply)
        }, SQLiteDatabase.CONFLICT_IGNORE)
    }

    fun turns(recent: Boolean): List<Map<String, String>> {
        val rows = mutableListOf<Map<String, String>>()
        val query = "SELECT transcript, reply FROM turns ORDER BY id " + if (recent) "DESC LIMIT 6" else "ASC"
        readableDatabase.rawQuery(query, null).use { cursor ->
            while (cursor.moveToNext()) rows.add(mapOf("user" to cursor.getString(0), "assistant" to cursor.getString(1)))
        }
        return if (recent) rows.reversed() else rows
    }
}
