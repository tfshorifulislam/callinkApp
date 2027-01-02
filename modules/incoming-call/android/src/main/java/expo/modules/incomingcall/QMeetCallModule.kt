package expo.modules.incomingcall

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class QMeetCallModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("QMeetIncomingCall")

    Events("onCallAction")

    OnStartObserving {
      IncomingCallManager.setCallModule(this@QMeetCallModule, observing = true)
    }

    OnStopObserving {
      IncomingCallManager.setCallModule(null, observing = false)
    }

    OnCreate {
      val context = appContext.reactContext ?: return@OnCreate
      IncomingCallManager.handleIntent(context, appContext.currentActivity?.intent)
    }

    OnNewIntent { intent ->
      val context = appContext.reactContext ?: return@OnNewIntent
      IncomingCallManager.handleIntent(context, intent)
    }

    OnActivityEntersForeground {
      val context = appContext.reactContext ?: return@OnActivityEntersForeground
      IncomingCallManager.handleIntent(context, appContext.currentActivity?.intent)
    }

    OnDestroy {
      IncomingCallManager.setCallModule(null, observing = false)
    }

    AsyncFunction("showIncomingCall") { input: Map<String, Any?> ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      val callId = (input["callId"] as? String)?.trim().orEmpty()
      if (callId.isEmpty()) return@AsyncFunction false

      val payload = IncomingCallPayload(
        callId = callId,
        conversationId = (input["conversationId"] as? String)?.trim().orEmpty(),
        callType = if (input["callType"] == "video") "video" else "audio",
        isGroup = input["isGroup"] == true,
        callerId = (input["callerId"] as? String)?.trim().orEmpty(),
        callerName = (input["callerName"] as? String)?.trim()?.takeIf { it.isNotEmpty() } ?: "beeSky User",
        callerUsername = (input["callerUsername"] as? String)?.trim()?.takeIf { it.isNotEmpty() },
        callerAvatarUrl = (input["callerAvatarUrl"] as? String)?.trim()?.takeIf { it.isNotEmpty() },
        conversationName = (input["conversationName"] as? String)?.trim()?.takeIf { it.isNotEmpty() },
      )
      IncomingCallManager.showIncomingCallFromJs(context, payload)
      true
    }

    AsyncFunction("dismissIncomingCall") { callId: String? ->
      val context = appContext.reactContext ?: return@AsyncFunction Unit
      IncomingCallManager.dismissIncomingCall(context, callId?.trim()?.takeIf { it.isNotEmpty() })
    }

    AsyncFunction("setCallUiReady") { ready: Boolean ->
      IncomingCallManager.setCallUiReady(ready)
    }

    AsyncFunction("getPendingCallAction") {
      IncomingCallManager.consumePendingAction()?.toEventMap()
    }

    AsyncFunction("clearPendingCallAction") { callId: String? ->
      IncomingCallManager.clearPendingAction(callId?.trim()?.takeIf { it.isNotEmpty() })
    }

    AsyncFunction("canUseFullScreenIntent") {
      val context = appContext.reactContext ?: return@AsyncFunction true
      IncomingCallManager.canUseFullScreenIntent(context)
    }

    AsyncFunction("openFullScreenIntentSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      IncomingCallManager.openFullScreenIntentSettings(context)
    }

    AsyncFunction("canDrawOverlays") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      IncomingCallManager.canDrawOverlays(context)
    }

    AsyncFunction("openOverlaySettings") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      IncomingCallManager.openOverlaySettings(context)
    }

    AsyncFunction("syncRuntimeConfig") { config: Map<String, Any?> ->
      val context = appContext.reactContext ?: return@AsyncFunction Unit
      val apiBaseUrl = config["apiBaseUrl"] as? String
      val ringtoneMode = config["ringtoneMode"] as? String
      IncomingCallManager.syncRuntimeConfig(context, apiBaseUrl, ringtoneMode)
    }
  }

  fun sendCallActionEvent(eventMap: Map<String, Any?>) {
    sendEvent("onCallAction", eventMap)
  }
}
