package expo.modules.incomingcall

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.internal.featureflags.ReactNativeNewArchitectureFeatureFlags
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

object IncomingCallManager {
  const val INCOMING_CHANNEL_ID = "calls_fullscreen_v4"
  const val INCOMING_FALLBACK_CHANNEL_ID = "calls_fullscreen_fallback_v4"
  const val INCOMING_NOTIFICATION_INT_ID = 10042
  const val ACTION_BROADCAST_DECLINE = "expo.modules.incomingcall.ACTION_DECLINE"
  const val ACTION_LAUNCH_ACCEPT = "expo.modules.incomingcall.ACTION_ACCEPT"
  const val CALL_TIMEOUT_MS = 48_000L
  private const val HEADLESS_TASK_NAME = "QMeetCallActionTask"
  private const val PREFS_NAME = "qmeet_incoming_call_prefs"
  private const val PREF_API_BASE_URL = "api_base_url"
  private const val PREF_RINGTONE_MODE = "ringtone_mode"

  private val lock = Any()
  private val endedCallIds = object : LinkedHashMap<String, Long>(64, 0.75f, false) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Long>?): Boolean = size > 100
  }
  private val acceptedCallIds = object : LinkedHashMap<String, Long>(64, 0.75f, false) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Long>?): Boolean = size > 100
  }

  private var activeCall: IncomingCallPayload? = null
  private var activeAvatarCallId: String? = null
  private var activeAvatarBitmap: Bitmap? = null
  private var pendingAction: IncomingCallPayload? = null
  private var activeActivityRef: WeakReference<IncomingCallActivity>? = null
  private var activeModuleRef: WeakReference<QMeetCallModule>? = null
  private var isObservingModule = false
  private var isCallUiReady = false

  private val ioExecutor = Executors.newSingleThreadExecutor()
  private val mainHandler = Handler(Looper.getMainLooper())

  fun setCallModule(module: QMeetCallModule?, observing: Boolean) {
    synchronized(lock) {
      activeModuleRef = module?.let { WeakReference(it) }
      isObservingModule = observing && module != null
      if (!observing) {
        isCallUiReady = false
      }
    }
  }

  fun setCallUiReady(ready: Boolean) {
    synchronized(lock) {
      isCallUiReady = ready
    }
  }

  fun registerActivity(activity: IncomingCallActivity) {
    synchronized(lock) {
      activeActivityRef = WeakReference(activity)
    }
  }

  fun unregisterActivity(activity: IncomingCallActivity) {
    synchronized(lock) {
      if (activeActivityRef?.get() === activity) {
        activeActivityRef = null
      }
    }
  }

  fun syncRuntimeConfig(context: Context, apiBaseUrl: String?, ringtoneMode: String?) {
    val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    prefs.edit().apply {
      if (!apiBaseUrl.isNullOrBlank()) {
        putString(PREF_API_BASE_URL, apiBaseUrl.trim().trimEnd('/'))
      }
      if (!ringtoneMode.isNullOrBlank()) {
        putString(PREF_RINGTONE_MODE, ringtoneMode.trim())
      }
    }.apply()
  }

  fun getRingtoneMode(context: Context): String {
    val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    return if (prefs.getString(PREF_RINGTONE_MODE, "normal") == "loud") "loud" else "normal"
  }

  fun resolveRingtoneUri(appContext: Context): Uri {
    val rawId = appContext.resources.getIdentifier("incoming_call_tone", "raw", appContext.packageName)
    if (rawId != 0) {
      return Uri.parse("android.resource://${appContext.packageName}/$rawId")
    }
    val metroId = appContext.resources.getIdentifier(
      "assets_sounds_incomingcalltone",
      "raw",
      appContext.packageName,
    )
    if (metroId != 0) {
      return Uri.parse("android.resource://${appContext.packageName}/$metroId")
    }
    return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
  }

  fun isAppInForeground(): Boolean = try {
    ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
  } catch (_: Throwable) {
    false
  }

  fun canUseFullScreenIntent(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      return true
    }
    val manager = context.getSystemService(NotificationManager::class.java) ?: return false
    return try {
      manager.canUseFullScreenIntent()
    } catch (_: Throwable) {
      true
    }
  }

  fun openFullScreenIntentSettings(context: Context): Boolean {
    val appContext = context.applicationContext
    val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
        data = Uri.fromParts("package", appContext.packageName, null)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    } else {
      Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
        putExtra(Settings.EXTRA_APP_PACKAGE, appContext.packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    return try {
      appContext.startActivity(intent)
      true
    } catch (_: Throwable) {
      false
    }
  }

  fun canDrawOverlays(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
    return try {
      Settings.canDrawOverlays(context.applicationContext)
    } catch (_: Throwable) {
      false
    }
  }

  fun openOverlaySettings(context: Context): Boolean {
    val appContext = context.applicationContext
    val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).apply {
        data = Uri.fromParts("package", appContext.packageName, null)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    } else {
      return false
    }
    return try {
      appContext.startActivity(intent)
      true
    } catch (_: Throwable) {
      false
    }
  }

  fun handleIncomingCallPush(context: Context, data: Map<String, String>) {
    val payload = IncomingCallPayload.fromPushData(data) ?: return
    val appContext = context.applicationContext

    if (isEndedOrStale(payload.callId, data["sentAt"])) {
      return
    }

    if (isAppInForeground()) {
      val delivered = emitEventIfObserving(payload.toEventMap(IncomingCallPayload.ACTION_SHOW))
      if (!delivered) {
        synchronized(lock) {
          pendingAction = payload.copy(action = IncomingCallPayload.ACTION_SHOW)
        }
      }
      return
    }

    showIncomingCallNotification(appContext, payload)
  }

  fun showIncomingCallFromJs(context: Context, payload: IncomingCallPayload) {
    val appContext = context.applicationContext
    if (isEndedOrStale(payload.callId, null)) {
      return
    }
    showIncomingCallNotification(appContext, payload)
  }

  fun handleCallEndedPush(context: Context, data: Map<String, String>) {
    val callId = data["callId"]?.trim().takeUnless { it.isNullOrEmpty() }
    val reason = data["reason"]?.trim().takeUnless { it.isNullOrEmpty() } ?: "ended"
    val appContext = context.applicationContext

    dismissIncomingCall(appContext, callId)
    if (callId != null) {
      emitEventIfObserving(
        mapOf(
          "action" to IncomingCallPayload.ACTION_ENDED,
          "callId" to callId,
          "conversationId" to (data["conversationId"] ?: ""),
          "reason" to reason,
        )
      )
    }
  }

  fun dismissIncomingCall(context: Context, callId: String?) {
    val appContext = context.applicationContext
    val activityToClose: IncomingCallActivity?
    synchronized(lock) {
      if (!callId.isNullOrEmpty()) {
        endedCallIds[callId] = System.currentTimeMillis()
        if (pendingAction?.callId == callId && pendingAction?.action == IncomingCallPayload.ACTION_SHOW) {
          pendingAction = null
        }
        val current = activeCall
        if (current != null && current.callId != callId) {
          return
        }
      }
      activeCall = null
      activeAvatarCallId = null
      activeAvatarBitmap = null
      activityToClose = activeActivityRef?.get()
    }

    IncomingCallRingtoneService.stop(appContext)
    try {
      NotificationManagerCompat.from(appContext).cancel(INCOMING_NOTIFICATION_INT_ID)
    } catch (_: Throwable) {
    }

    if (activityToClose != null) {
      mainHandler.post {
        if (!activityToClose.isFinishing && !activityToClose.isDestroyed) {
          activityToClose.finishAndRemoveTaskSafely()
        }
      }
    }
  }

  fun getActiveCallIfMatching(callId: String): IncomingCallPayload? = synchronized(lock) {
    activeCall?.takeIf { it.callId == callId }
  }

  fun getCachedAvatar(callId: String): Bitmap? = synchronized(lock) {
    if (activeAvatarCallId == callId) activeAvatarBitmap else null
  }

  fun consumePendingAction(clearCallId: String? = null): IncomingCallPayload? = synchronized(lock) {
    val current = pendingAction ?: return@synchronized null
    if (clearCallId != null && current.callId != clearCallId) {
      return@synchronized null
    }
    pendingAction = null
    current
  }

  fun clearPendingAction(callId: String?) {
    synchronized(lock) {
      if (callId == null || pendingAction?.callId == callId) {
        pendingAction = null
      }
    }
  }

  fun handleIntent(context: Context, intent: Intent?) {
    if (intent == null) return
    val payload = IncomingCallPayload.fromIntent(intent) ?: return
    val action = intent.getStringExtra(IncomingCallPayload.EXTRA_ACTION) ?: return

    intent.removeExtra(IncomingCallPayload.EXTRA_ACTION)
    intent.removeExtra(IncomingCallPayload.EXTRA_CALL_ID)

    if (action == IncomingCallPayload.ACTION_ACCEPT) {
      dispatchAcceptOnce(context.applicationContext, payload)
    }
  }

  private fun dispatchAcceptOnce(appContext: Context, payload: IncomingCallPayload) {
    synchronized(lock) {
      if (acceptedCallIds.containsKey(payload.callId)) {
        return
      }
      acceptedCallIds[payload.callId] = System.currentTimeMillis()
    }
    prepareAcceptState(appContext, payload)
    val delivered = emitEventIfObserving(payload.toEventMap(IncomingCallPayload.ACTION_ACCEPT))
    if (!delivered) {
      synchronized(lock) {
        pendingAction = payload.copy(action = IncomingCallPayload.ACTION_ACCEPT)
      }
    }
  }

  fun buildMainActivityAcceptIntent(context: Context, payload: IncomingCallPayload): Intent {
    val appContext = context.applicationContext
    val mainIntent = Intent().apply {
      setClassName(appContext.packageName, "${appContext.packageName}.MainActivity")
      action = ACTION_LAUNCH_ACCEPT
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_SINGLE_TOP or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    }
    payload.writeToIntent(mainIntent, IncomingCallPayload.ACTION_ACCEPT)
    return mainIntent
  }

  fun acceptFromActivity(context: Context, payload: IncomingCallPayload): Intent {
    val appContext = context.applicationContext
    dispatchAcceptOnce(appContext, payload)
    return buildMainActivityAcceptIntent(appContext, payload)
  }

  fun handleDecline(
    context: Context,
    callId: String,
    isGroup: Boolean,
    pendingResult: BroadcastReceiver.PendingResult? = null,
  ) {
    val appContext = context.applicationContext
    val currentPayload = synchronized(lock) { activeCall }
    val conversationId = currentPayload?.takeIf { it.callId == callId }?.conversationId.orEmpty()

    dismissIncomingCall(appContext, callId)

    val canUseMountedUi = synchronized(lock) { isCallUiReady && isObservingModule && activeModuleRef?.get() != null }
    if (canUseMountedUi) {
      val emitted = emitEventIfObserving(
        mapOf(
          "action" to IncomingCallPayload.ACTION_DECLINE,
          "callId" to callId,
          "conversationId" to conversationId,
          "isGroup" to isGroup,
        )
      )
      if (emitted) {
        pendingResult?.finish()
        return
      }
    }

    runHeadlessDeclineTask(appContext, callId, isGroup, pendingResult)
  }

  private fun prepareAcceptState(appContext: Context, payload: IncomingCallPayload) {
    dismissIncomingCall(appContext, payload.callId)
  }

  private fun isEndedOrStale(callId: String, sentAtRaw: String?): Boolean {
    synchronized(lock) {
      if (endedCallIds.containsKey(callId)) return true
      val existing = activeCall
      if (existing != null && existing.callId == callId) return true
    }
    val sentAt = sentAtRaw?.toLongOrNull()
    if (sentAt != null && System.currentTimeMillis() - sentAt > CALL_TIMEOUT_MS + 10_000L) {
      return true
    }
    return false
  }

  private fun emitEventIfObserving(eventMap: Map<String, Any?>): Boolean {
    val module = synchronized(lock) {
      if (!isObservingModule) null else activeModuleRef?.get()
    } ?: return false

    return try {
      module.sendCallActionEvent(eventMap)
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun showIncomingCallNotification(appContext: Context, payload: IncomingCallPayload) {
    synchronized(lock) {
      if (endedCallIds.containsKey(payload.callId)) return
      if (activeCall?.callId == payload.callId) return
      activeCall = payload
      activeAvatarCallId = payload.callId
      activeAvatarBitmap = null
    }

    val startedService = IncomingCallRingtoneService.start(appContext, payload)
    if (!startedService) {
      notifyFallbackNotification(appContext, payload)
      refreshAvatarAsync(appContext, payload, useFallbackChannel = true)
    }

    // If user explicitly granted "Display over other apps" on Android < 15,
    // Android permits direct Activity launch even while screen is unlocked.
    // Otherwise rely strictly on Notification fullScreenIntent per BAL rules.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM && canDrawOverlays(appContext)) {
      val activityIntent = Intent(appContext, IncomingCallActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_NO_USER_ACTION or
          Intent.FLAG_ACTIVITY_SINGLE_TOP
      }
      payload.writeToIntent(activityIntent, IncomingCallPayload.ACTION_SHOW)
      try {
        appContext.startActivity(activityIntent)
      } catch (_: Throwable) {
      }
    }
  }

  fun refreshAvatarAsync(
    appContext: Context,
    payload: IncomingCallPayload,
    useFallbackChannel: Boolean = false,
  ) {
    val resolvedAvatarUrl = resolveAvatarUrl(appContext, payload.callerAvatarUrl) ?: return
    ioExecutor.execute {
      val bitmap = downloadCircularAvatar(resolvedAvatarUrl) ?: return@execute
      val stillActive = synchronized(lock) {
        if (activeCall?.callId != payload.callId || endedCallIds.containsKey(payload.callId)) {
          false
        } else {
          activeAvatarCallId = payload.callId
          activeAvatarBitmap = bitmap
          true
        }
      }
      if (!stillActive) return@execute

      val updatedNotification = buildIncomingCallNotification(
        appContext,
        payload,
        avatarBitmap = bitmap,
        channelId = if (useFallbackChannel) INCOMING_FALLBACK_CHANNEL_ID else INCOMING_CHANNEL_ID,
      )
      try {
        NotificationManagerCompat.from(appContext).notify(INCOMING_NOTIFICATION_INT_ID, updatedNotification)
      } catch (_: Throwable) {
      }

      activeActivityRef?.get()?.let { activity ->
        mainHandler.post {
          if (!activity.isFinishing && !activity.isDestroyed) {
            activity.updateCallerAvatar(bitmap)
          }
        }
      }
    }
  }

  fun notifyFallbackNotification(appContext: Context, payload: IncomingCallPayload) {
    ensureFallbackChannel(appContext)
    val notification = buildIncomingCallNotification(
      appContext,
      payload,
      avatarBitmap = getCachedAvatar(payload.callId),
      channelId = INCOMING_FALLBACK_CHANNEL_ID,
    ).apply {
      flags = flags or Notification.FLAG_INSISTENT
    }
    try {
      NotificationManagerCompat.from(appContext).notify(INCOMING_NOTIFICATION_INT_ID, notification)
    } catch (_: Throwable) {
    }
  }

  fun buildIncomingCallNotification(
    appContext: Context,
    payload: IncomingCallPayload,
    avatarBitmap: Bitmap?,
    channelId: String = INCOMING_CHANNEL_ID,
  ): Notification {
    val activityIntent = Intent(appContext, IncomingCallActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_NO_USER_ACTION or
        Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    payload.writeToIntent(activityIntent, IncomingCallPayload.ACTION_SHOW)

    val fullScreenPendingIntent = PendingIntent.getActivity(
      appContext,
      101,
      activityIntent,
      pendingIntentFlags(),
    )

    val acceptIntent = buildMainActivityAcceptIntent(appContext, payload)
    val acceptPendingIntent = PendingIntent.getActivity(
      appContext,
      102,
      acceptIntent,
      pendingIntentFlags(),
    )

    val declineIntent = Intent(appContext, IncomingCallActionReceiver::class.java).apply {
      action = ACTION_BROADCAST_DECLINE
      putExtra(IncomingCallPayload.EXTRA_CALL_ID, payload.callId)
      putExtra(IncomingCallPayload.EXTRA_IS_GROUP, payload.isGroup)
    }
    val declinePendingIntent = PendingIntent.getBroadcast(
      appContext,
      103,
      declineIntent,
      pendingIntentFlags(),
    )

    val smallIconRes = resolveSmallIconRes(appContext)
    val personBuilder = Person.Builder()
      .setName(payload.callerName)
      .setImportant(true)
    if (avatarBitmap != null) {
      personBuilder.setIcon(IconCompat.createWithBitmap(avatarBitmap))
    }

    val incomingLabel = when {
      payload.isGroup && payload.callType == "video" -> "Incoming group video call"
      payload.isGroup -> "Incoming group audio call"
      payload.callType == "video" -> "Incoming video call"
      else -> "Incoming audio call"
    }

    val builder = NotificationCompat.Builder(appContext, channelId)
      .setSmallIcon(smallIconRes)
      .setContentTitle(payload.callerName)
      .setContentText(incomingLabel)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setColor(0xFF1D9BF0.toInt())
      .setOngoing(true)
      .setAutoCancel(false)
      .setOnlyAlertOnce(avatarBitmap != null)
      .setTimeoutAfter(CALL_TIMEOUT_MS)
      .setContentIntent(fullScreenPendingIntent)
      .setFullScreenIntent(fullScreenPendingIntent, true)
      .setStyle(
        NotificationCompat.CallStyle.forIncomingCall(
          personBuilder.build(),
          declinePendingIntent,
          acceptPendingIntent,
        )
      )

    val largeIconBitmap = avatarBitmap ?: resolveAppIconBitmap(appContext)
    if (largeIconBitmap != null) {
      builder.setLargeIcon(largeIconBitmap)
    }

    return builder.build()
  }

  fun ensureIncomingCallChannel(appContext: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = appContext.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(INCOMING_CHANNEL_ID) != null) return

    // IncomingCallRingtoneService owns looping MediaPlayer audio and Vibrator
    // synchronously across normal/loud modes, so keep this channel silent to
    // prevent overlapping dings.
    val channel = NotificationChannel(
      INCOMING_CHANNEL_ID,
      "Incoming Calls (Full Screen)",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Full-screen incoming voice and video call alerts"
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setBypassDnd(true)
      enableVibration(false)
      setSound(null, null)
    }

    try {
      manager.createNotificationChannel(channel)
    } catch (_: Throwable) {
    }
  }

  private fun ensureFallbackChannel(appContext: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = appContext.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(INCOMING_FALLBACK_CHANNEL_ID) != null) return

    val soundUri = resolveRingtoneUri(appContext)
    val audioAttrs = AudioAttributes.Builder()
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
      .build()

    val channel = NotificationChannel(
      INCOMING_FALLBACK_CHANNEL_ID,
      "Incoming Calls (Fallback)",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Incoming call notifications when foreground ringtone service is unavailable"
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setBypassDnd(true)
      enableVibration(true)
      vibrationPattern = longArrayOf(0L, 500L, 300L, 500L)
      setSound(soundUri, audioAttrs)
    }

    try {
      manager.createNotificationChannel(channel)
    } catch (_: Throwable) {
    }
  }

  private fun resolveAppIconBitmap(appContext: Context): Bitmap? {
    val iconRes = appContext.applicationInfo.icon
    if (iconRes == 0) return null
    return runCatching {
      val drawable = ContextCompat.getDrawable(appContext, iconRes) ?: return@runCatching null
      val size = 192
      val width = if (drawable.intrinsicWidth > 0) drawable.intrinsicWidth.coerceAtMost(size) else size
      val height = if (drawable.intrinsicHeight > 0) drawable.intrinsicHeight.coerceAtMost(size) else size
      val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      drawable.setBounds(0, 0, canvas.width, canvas.height)
      drawable.draw(canvas)
      bitmap
    }.getOrNull() ?: runCatching {
      BitmapFactory.decodeResource(appContext.resources, iconRes)
    }.getOrNull()
  }

  private fun resolveSmallIconRes(appContext: Context): Int {
    val customId = appContext.resources.getIdentifier("notification_icon", "drawable", appContext.packageName)
    if (customId != 0) return customId
    return appContext.applicationInfo.icon
  }

  private fun pendingIntentFlags(): Int =
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  fun resolveAvatarUrl(context: Context, rawUrl: String?): String? {
    val trimmed = rawUrl?.trim().orEmpty()
    if (trimmed.isEmpty() || trimmed == "null") return null
    if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
      return trimmed
    }
    val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val base = prefs.getString(PREF_API_BASE_URL, null)?.trim()?.trimEnd('/') ?: return null
    val normalized = if (trimmed.startsWith("/")) trimmed else "/$trimmed"
    return "$base$normalized"
  }

  fun downloadCircularAvatar(urlString: String): Bitmap? {
    var conn: HttpURLConnection? = null
    return try {
      val url = URL(urlString)
      conn = (url.openConnection() as? HttpURLConnection)?.apply {
        connectTimeout = 1500
        readTimeout = 1500
        instanceFollowRedirects = true
      } ?: return null

      if (conn.responseCode !in 200..299) return null
      conn.inputStream.use { stream ->
        val raw = BitmapFactory.decodeStream(stream) ?: return null
        val targetSize = 192
        val minDim = minOf(raw.width, raw.height).coerceAtLeast(1)
        val xOffset = (raw.width - minDim) / 2
        val yOffset = (raw.height - minDim) / 2
        val square = Bitmap.createBitmap(raw, xOffset, yOffset, minDim, minDim)
        val scaled = Bitmap.createScaledBitmap(square, targetSize, targetSize, true)
        if (square !== raw) square.recycle()
        if (scaled !== square) raw.recycle()

        val output = Bitmap.createBitmap(targetSize, targetSize, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val rect = Rect(0, 0, targetSize, targetSize)
        canvas.drawCircle(targetSize / 2f, targetSize / 2f, targetSize / 2f, paint)
        paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)
        canvas.drawBitmap(scaled, rect, rect, paint)
        scaled.recycle()
        output
      }
    } catch (_: Throwable) {
      null
    } finally {
      conn?.disconnect()
    }
  }

  private fun runHeadlessDeclineTask(
    appContext: Context,
    callId: String,
    isGroup: Boolean,
    pendingResult: BroadcastReceiver.PendingResult?,
  ) {
    val powerManager = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val wakeLock = try {
      powerManager?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "QMeet:IncomingCallAction")?.apply {
        setReferenceCounted(false)
        acquire(15_000L)
      }
    } catch (_: Throwable) {
      null
    }

    var broadcastFinished = false
    val finishBroadcastSafely = {
      if (!broadcastFinished) {
        broadcastFinished = true
        try {
          pendingResult?.finish()
        } catch (_: Throwable) {
        }
      }
    }

    if (pendingResult != null) {
      mainHandler.postDelayed({ finishBroadcastSafely() }, 8_500L)
    }

    mainHandler.post {
      try {
        val reactApp = appContext as? ReactApplication
        if (reactApp == null) {
          wakeLock?.let { if (it.isHeld) it.release() }
          finishBroadcastSafely()
          return@post
        }

        val bundle = Bundle().apply {
          putString("action", IncomingCallPayload.ACTION_DECLINE)
          putString("callId", callId)
          putBoolean("isGroup", isGroup)
        }
        val taskConfig = HeadlessJsTaskConfig(
          HEADLESS_TASK_NAME,
          Arguments.fromBundle(bundle),
          15_000L,
          true,
        )

        val startTaskOnContext = { reactContext: ReactContext ->
          try {
            val headlessContext = HeadlessJsTaskContext.getInstance(reactContext)
            var taskId = -1
            val listener = object : HeadlessJsTaskEventListener {
              override fun onHeadlessJsTaskStart(startedTaskId: Int) = Unit
              override fun onHeadlessJsTaskFinish(finishedTaskId: Int) {
                if (finishedTaskId == taskId) {
                  headlessContext.removeTaskEventListener(this)
                  try {
                    wakeLock?.let { if (it.isHeld) it.release() }
                  } catch (_: Throwable) {
                  }
                  finishBroadcastSafely()
                }
              }
            }
            headlessContext.addTaskEventListener(listener)
            taskId = headlessContext.startTask(taskConfig)
          } catch (_: Throwable) {
            try {
              wakeLock?.let { if (it.isHeld) it.release() }
            } catch (_: Throwable) {
            }
            finishBroadcastSafely()
          }
        }

        if (ReactNativeNewArchitectureFeatureFlags.enableBridgelessArchitecture()) {
          val reactHost = reactApp.reactHost
          val current = reactHost?.currentReactContext
          if (current != null) {
            startTaskOnContext(current)
          } else if (reactHost != null) {
            reactHost.addReactInstanceEventListener(
              object : ReactInstanceEventListener {
                override fun onReactContextInitialized(context: ReactContext) {
                  reactHost.removeReactInstanceEventListener(this)
                  startTaskOnContext(context)
                }
              }
            )
            reactHost.start()
          } else {
            wakeLock?.let { if (it.isHeld) it.release() }
            finishBroadcastSafely()
          }
        } else {
          @Suppress("DEPRECATION")
          val instanceManager = reactApp.reactNativeHost.reactInstanceManager
          val current = instanceManager.currentReactContext
          if (current != null) {
            startTaskOnContext(current)
          } else {
            instanceManager.addReactInstanceEventListener(
              object : ReactInstanceEventListener {
                override fun onReactContextInitialized(context: ReactContext) {
                  instanceManager.removeReactInstanceEventListener(this)
                  startTaskOnContext(context)
                }
              }
            )
            instanceManager.createReactContextInBackground()
          }
        }
      } catch (_: Throwable) {
        try {
          wakeLock?.let { if (it.isHeld) it.release() }
        } catch (_: Throwable) {
        }
        finishBroadcastSafely()
      }
    }
  }
}
