package expo.modules.incomingcall

import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat

class IncomingCallRingtoneService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var mediaPlayer: MediaPlayer? = null
  private var audioFocusRequest: AudioFocusRequest? = null
  private var vibrator: Vibrator? = null
  private var currentCallId: String? = null
  private val timeoutRunnable = Runnable {
    IncomingCallManager.dismissIncomingCall(applicationContext, currentCallId)
    stopSelfSafely()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      startForegroundCompat(buildMinimalStopNotification())
      stopSelfSafely()
      return START_NOT_STICKY
    }

    val payload = IncomingCallPayload.fromIntent(intent)
    if (payload == null) {
      startForegroundCompat(buildMinimalStopNotification())
      stopSelfSafely()
      return START_NOT_STICKY
    }

    currentCallId = payload.callId
    IncomingCallManager.ensureIncomingCallChannel(applicationContext)
    val notification = IncomingCallManager.buildIncomingCallNotification(
      applicationContext,
      payload,
      avatarBitmap = IncomingCallManager.getCachedAvatar(payload.callId),
    )

    if (!startForegroundCompat(notification)) {
      IncomingCallManager.notifyFallbackNotification(applicationContext, payload)
      handler.removeCallbacks(timeoutRunnable)
      stopRingingAudioAndVibration()
      stopSelf()
      return START_NOT_STICKY
    }

    startRingingAudioAndVibration()
    wakeScreenBrieflyIfOff()
    IncomingCallManager.refreshAvatarAsync(applicationContext, payload)

    handler.removeCallbacks(timeoutRunnable)
    handler.postDelayed(timeoutRunnable, IncomingCallManager.CALL_TIMEOUT_MS)

    return START_NOT_STICKY
  }

  private fun startForegroundCompat(notification: Notification): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(
          IncomingCallManager.INCOMING_NOTIFICATION_INT_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
        )
      } else {
        startForeground(IncomingCallManager.INCOMING_NOTIFICATION_INT_ID, notification)
      }
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun buildMinimalStopNotification(): Notification {
    IncomingCallManager.ensureIncomingCallChannel(applicationContext)
    val smallIconRes = applicationContext.resources.getIdentifier(
      "notification_icon",
      "drawable",
      applicationContext.packageName,
    ).takeIf { it != 0 } ?: applicationContext.applicationInfo.icon
    return NotificationCompat.Builder(applicationContext, IncomingCallManager.INCOMING_CHANNEL_ID)
      .setSmallIcon(smallIconRes)
      .setContentTitle("Incoming call")
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setSilent(true)
      .build()
  }

  override fun onDestroy() {
    handler.removeCallbacks(timeoutRunnable)
    stopRingingAudioAndVibration()
    super.onDestroy()
  }

  private fun stopSelfSafely() {
    handler.removeCallbacks(timeoutRunnable)
    stopRingingAudioAndVibration()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    stopSelf()
  }

  private fun startRingingAudioAndVibration() {
    stopRingingAudioAndVibration()

    val ringtoneMode = IncomingCallManager.getRingtoneMode(applicationContext)
    val audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val ringerMode = audioManager?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL

    val shouldPlaySound = ringtoneMode == "loud" || ringerMode == AudioManager.RINGER_MODE_NORMAL
    val shouldVibrate = ringtoneMode == "loud" || ringerMode != AudioManager.RINGER_MODE_SILENT

    if (shouldPlaySound) {
      val volume = if (ringtoneMode == "loud") 1.0f else 0.85f
      val toneUri = IncomingCallManager.resolveRingtoneUri(applicationContext)
      val attrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioManager != null) {
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
          .setAudioAttributes(attrs)
          .build()
        audioFocusRequest = req
        try {
          audioManager.requestAudioFocus(req)
        } catch (_: Throwable) {
        }
      }

      try {
        val player = MediaPlayer().apply {
          setAudioAttributes(attrs)
          setDataSource(applicationContext, toneUri)
          isLooping = true
          setVolume(volume, volume)
          prepare()
          start()
        }
        mediaPlayer = player
      } catch (_: Throwable) {
        // Fallback to default system ringtone URI if custom URI fails to prepare.
        try {
          val defaultUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
          if (defaultUri != null && defaultUri != toneUri) {
            val fallback = MediaPlayer().apply {
              setAudioAttributes(attrs)
              setDataSource(applicationContext, defaultUri)
              isLooping = true
              setVolume(volume, volume)
              prepare()
              start()
            }
            mediaPlayer = fallback
          }
        } catch (_: Throwable) {
        }
      }
    }

    if (shouldVibrate) {
      try {
        val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          val manager = getSystemService(VibratorManager::class.java)
          manager?.defaultVibrator
        } else {
          @Suppress("DEPRECATION")
          getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
        vibrator = vib
        val pattern = longArrayOf(0L, 500L, 350L, 500L, 800L)
        if (vib != null) {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vib.vibrate(VibrationEffect.createWaveform(pattern, 0))
          } else {
            @Suppress("DEPRECATION")
            vib.vibrate(pattern, 0)
          }
        }
      } catch (_: Throwable) {
      }
    }
  }

  private fun stopRingingAudioAndVibration() {
    mediaPlayer?.let { player ->
      try {
        if (player.isPlaying) player.stop()
      } catch (_: Throwable) {
      }
      try {
        player.release()
      } catch (_: Throwable) {
      }
    }
    mediaPlayer = null

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      audioFocusRequest?.let { req ->
        val audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        try {
          audioManager?.abandonAudioFocusRequest(req)
        } catch (_: Throwable) {
        }
      }
      audioFocusRequest = null
    }

    vibrator?.let { vib ->
      try {
        vib.cancel()
      } catch (_: Throwable) {
      }
    }
    vibrator = null
  }

  @Suppress("DEPRECATION")
  private fun wakeScreenBrieflyIfOff() {
    try {
      val powerManager = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
      if (powerManager.isInteractive) return
      val wakeLock = powerManager.newWakeLock(
        PowerManager.SCREEN_BRIGHT_WAKE_LOCK or
          PowerManager.ACQUIRE_CAUSES_WAKEUP or
          PowerManager.ON_AFTER_RELEASE,
        "QMeet:IncomingCallScreenWake",
      )
      wakeLock.setReferenceCounted(false)
      wakeLock.acquire(3_500L)
    } catch (_: Throwable) {
    }
  }

  companion object {
    const val ACTION_START = "expo.modules.incomingcall.SERVICE_START"
    const val ACTION_STOP = "expo.modules.incomingcall.SERVICE_STOP"

    fun start(context: Context, payload: IncomingCallPayload): Boolean {
      val appContext = context.applicationContext
      val intent = Intent(appContext, IncomingCallRingtoneService::class.java).apply {
        action = ACTION_START
      }
      payload.writeToIntent(intent, IncomingCallPayload.ACTION_SHOW)
      return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          appContext.startForegroundService(intent)
        } else {
          appContext.startService(intent)
        }
        true
      } catch (_: Throwable) {
        false
      }
    }

    fun stop(context: Context) {
      val appContext = context.applicationContext
      try {
        appContext.stopService(Intent(appContext, IncomingCallRingtoneService::class.java))
      } catch (_: Throwable) {
      }
    }
  }
}
