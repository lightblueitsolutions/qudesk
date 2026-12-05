package com.qudesk.tv

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Reopens the board after a power cut (03 §12, "after a power cut it reopens on its own"). */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == "android.intent.action.QUICKBOOT_POWERON") {
            context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
}
