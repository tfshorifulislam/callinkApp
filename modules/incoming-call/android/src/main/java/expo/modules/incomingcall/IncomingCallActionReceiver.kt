package expo.modules.incomingcall

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class IncomingCallActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action != IncomingCallManager.ACTION_BROADCAST_DECLINE) {
      return
    }
    val callId = intent.getStringExtra(IncomingCallPayload.EXTRA_CALL_ID)?.trim().orEmpty()
    if (callId.isEmpty()) return
    val isGroup = intent.getBooleanExtra(IncomingCallPayload.EXTRA_IS_GROUP, false)

    val pendingResult = goAsync()
    IncomingCallManager.handleDecline(context.applicationContext, callId, isGroup, pendingResult)
  }
}
