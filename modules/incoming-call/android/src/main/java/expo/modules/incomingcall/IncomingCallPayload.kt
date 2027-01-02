package expo.modules.incomingcall

import android.content.Intent
import android.os.Bundle

data class IncomingCallPayload(
  val callId: String,
  val conversationId: String,
  val callType: String,
  val isGroup: Boolean,
  val callerId: String,
  val callerName: String,
  val callerUsername: String?,
  val callerAvatarUrl: String?,
  val conversationName: String?,
  val action: String = ACTION_SHOW,
  val reason: String? = null,
) {
  fun toEventMap(overrideAction: String = action): Map<String, Any?> = mapOf(
    "action" to overrideAction,
    "callId" to callId,
    "conversationId" to conversationId,
    "callType" to callType,
    "isGroup" to isGroup,
    "callerId" to callerId,
    "callerName" to callerName,
    "callerUsername" to callerUsername,
    "callerAvatarUrl" to callerAvatarUrl,
    "conversationName" to conversationName,
    "reason" to reason,
  )

  fun toBundle(overrideAction: String = action): Bundle = Bundle().apply {
    putString(EXTRA_ACTION, overrideAction)
    putString(EXTRA_CALL_ID, callId)
    putString(EXTRA_CONVERSATION_ID, conversationId)
    putString(EXTRA_CALL_TYPE, callType)
    putBoolean(EXTRA_IS_GROUP, isGroup)
    putString(EXTRA_CALLER_ID, callerId)
    putString(EXTRA_CALLER_NAME, callerName)
    if (!callerUsername.isNullOrEmpty()) putString(EXTRA_CALLER_USERNAME, callerUsername)
    if (!callerAvatarUrl.isNullOrEmpty()) putString(EXTRA_CALLER_AVATAR_URL, callerAvatarUrl)
    if (!conversationName.isNullOrEmpty()) putString(EXTRA_CONVERSATION_NAME, conversationName)
    if (!reason.isNullOrEmpty()) putString(EXTRA_REASON, reason)
  }

  fun writeToIntent(intent: Intent, overrideAction: String = action): Intent =
    intent.putExtras(toBundle(overrideAction))

  companion object {
    const val ACTION_SHOW = "incoming"
    const val ACTION_ACCEPT = "accept"
    const val ACTION_DECLINE = "decline"
    const val ACTION_ENDED = "ended"

    const val EXTRA_ACTION = "qmeet_call_action"
    const val EXTRA_CALL_ID = "qmeet_call_id"
    const val EXTRA_CONVERSATION_ID = "qmeet_call_conversation_id"
    const val EXTRA_CALL_TYPE = "qmeet_call_type"
    const val EXTRA_IS_GROUP = "qmeet_call_is_group"
    const val EXTRA_CALLER_ID = "qmeet_call_caller_id"
    const val EXTRA_CALLER_NAME = "qmeet_call_caller_name"
    const val EXTRA_CALLER_USERNAME = "qmeet_call_caller_username"
    const val EXTRA_CALLER_AVATAR_URL = "qmeet_call_caller_avatar_url"
    const val EXTRA_CONVERSATION_NAME = "qmeet_call_conversation_name"
    const val EXTRA_REASON = "qmeet_call_reason"

    fun fromIntent(intent: Intent?): IncomingCallPayload? {
      if (intent == null) return null
      val callId = intent.getStringExtra(EXTRA_CALL_ID)?.trim().orEmpty()
      if (callId.isEmpty()) return null
      val action = intent.getStringExtra(EXTRA_ACTION)?.trim().takeUnless { it.isNullOrEmpty() } ?: ACTION_SHOW
      return IncomingCallPayload(
        callId = callId,
        conversationId = intent.getStringExtra(EXTRA_CONVERSATION_ID)?.trim().orEmpty(),
        callType = if (intent.getStringExtra(EXTRA_CALL_TYPE) == "video") "video" else "audio",
        isGroup = intent.getBooleanExtra(EXTRA_IS_GROUP, false),
        callerId = intent.getStringExtra(EXTRA_CALLER_ID)?.trim().orEmpty(),
        callerName = intent.getStringExtra(EXTRA_CALLER_NAME)?.trim().takeUnless { it.isNullOrEmpty() } ?: "beeSky User",
        callerUsername = intent.getStringExtra(EXTRA_CALLER_USERNAME)?.trim().takeUnless { it.isNullOrEmpty() },
        callerAvatarUrl = intent.getStringExtra(EXTRA_CALLER_AVATAR_URL)?.trim().takeUnless { it.isNullOrEmpty() },
        conversationName = intent.getStringExtra(EXTRA_CONVERSATION_NAME)?.trim().takeUnless { it.isNullOrEmpty() },
        action = action,
        reason = intent.getStringExtra(EXTRA_REASON)?.trim().takeUnless { it.isNullOrEmpty() },
      )
    }

    fun fromPushData(data: Map<String, String>): IncomingCallPayload? {
      val callId = data["callId"]?.trim().orEmpty()
      if (callId.isEmpty()) return null
      val isGroupRaw = data["isGroup"]?.trim()?.lowercase()
      return IncomingCallPayload(
        callId = callId,
        conversationId = data["conversationId"]?.trim().orEmpty(),
        callType = if (data["callType"] == "video") "video" else "audio",
        isGroup = isGroupRaw == "true" || isGroupRaw == "1",
        callerId = data["callerId"]?.trim().orEmpty(),
        callerName = data["callerName"]?.trim().takeUnless { it.isNullOrEmpty() } ?: "beeSky User",
        callerUsername = data["callerUsername"]?.trim().takeUnless { it.isNullOrEmpty() },
        callerAvatarUrl = data["callerAvatarUrl"]?.trim().takeUnless { it.isNullOrEmpty() || it == "null" },
        conversationName = data["conversationName"]?.trim().takeUnless { it.isNullOrEmpty() },
        action = ACTION_SHOW,
      )
    }
  }
}
