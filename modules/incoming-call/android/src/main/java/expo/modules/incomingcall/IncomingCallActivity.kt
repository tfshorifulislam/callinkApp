package expo.modules.incomingcall

import android.app.KeyguardManager
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.util.concurrent.Executors

class IncomingCallActivity : AppCompatActivity() {
  private val ioExecutor = Executors.newSingleThreadExecutor()
  private var payload: IncomingCallPayload? = null
  private var avatarImageView: ImageView? = null
  private var avatarInitialsView: TextView? = null
  private var actionHandled = false

  override fun onCreate(savedInstanceState: Bundle?) {
    configureLockScreenWindow()
    super.onCreate(savedInstanceState)

    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          // Ignore accidental hardware Back presses while an incoming call rings.
        }
      },
    )

    val initialPayload = IncomingCallPayload.fromIntent(intent)
    if (initialPayload == null || IncomingCallManager.getActiveCallIfMatching(initialPayload.callId) == null) {
      finishAndRemoveTaskSafely()
      return
    }
    payload = initialPayload
    IncomingCallManager.registerActivity(this)

    buildCallUi(initialPayload)
    loadCallerAvatar(initialPayload)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    val nextPayload = IncomingCallPayload.fromIntent(intent)
    if (nextPayload == null) {
      finishAndRemoveTaskSafely()
      return
    }
    if (IncomingCallManager.getActiveCallIfMatching(nextPayload.callId) == null) {
      finishAndRemoveTaskSafely()
      return
    }
    actionHandled = false
    payload = nextPayload
    buildCallUi(nextPayload)
    loadCallerAvatar(nextPayload)
  }

  override fun onDestroy() {
    IncomingCallManager.unregisterActivity(this)
    ioExecutor.shutdownNow()
    super.onDestroy()
  }

  fun updateCallerAvatar(bitmap: Bitmap) {
    val img = avatarImageView ?: return
    val initials = avatarInitialsView
    img.setImageBitmap(bitmap)
    img.visibility = View.VISIBLE
    if (initials != null) {
      initials.visibility = View.GONE
    }
  }

  fun finishAndRemoveTaskSafely() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
      finishAndRemoveTask()
    } else {
      finish()
    }
  }

  private fun configureLockScreenWindow() {
    WindowCompat.setDecorFitsSystemWindows(window, false)
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT
    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
          WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
      )
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
  }

  private fun buildCallUi(call: IncomingCallPayload) {
    val splashBg = Color.parseColor("#17232C")
    val primaryColor = Color.parseColor("#BFD535")
    val primaryDarkFg = Color.parseColor("#17232C")
    val endRed = Color.parseColor("#E53935")

    val root = FrameLayout(this).apply {
      setBackgroundColor(splashBg)
    }

    val container = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(24), dp(24), dp(24), dp(32))
    }

    ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      container.setPadding(
        dp(24) + bars.left,
        dp(24) + bars.top,
        dp(24) + bars.right,
        dp(32) + bars.bottom,
      )
      insets
    }

    // Top badge (matches AudioCallOverlay / VideoCallOverlay)
    val topColumn = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(0, dp(8), 0, 0)
    }

    if (call.callType == "video") {
      val videoBadge = TextView(this).apply {
        text = if (call.isGroup) "GROUP VIDEO CALL" else "VIDEO CALL"
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        letterSpacing = 0.09f
        setPadding(dp(14), dp(8), dp(14), dp(8))
        background = GradientDrawable().apply {
          setColor(Color.argb(31, 255, 255, 255))
          cornerRadius = dp(20).toFloat()
        }
      }
      topColumn.addView(videoBadge)
    } else {
      val brandBadge = TextView(this).apply {
        text = "beeSky"
        setTextColor(primaryColor)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        letterSpacing = 0.16f
      }
      val typeSubtitle = TextView(this).apply {
        text = if (call.isGroup) "Group audio call" else "Audio call"
        setTextColor(Color.parseColor("#94A3B8"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.NORMAL)
        val lp = LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.WRAP_CONTENT,
          LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = dp(8) }
        layoutParams = lp
      }
      topColumn.addView(brandBadge)
      topColumn.addView(typeSubtitle)
    }

    container.addView(
      topColumn,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ),
    )

    // Center caller info
    val centerColumn = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setPadding(dp(16), 0, dp(16), 0)
    }

    val ringSize = dp(128)
    val avatarSize = dp(116)
    val avatarRing = FrameLayout(this).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.TRANSPARENT)
        setStroke(dp(2), Color.argb(89, 191, 213, 53))
      }
    }

    val initialsView = TextView(this).apply {
      text = computeInitials(call.callerName)
      gravity = Gravity.CENTER
      setTextColor(primaryColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 38f)
      typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.parseColor("#26343D"))
      }
    }
    avatarInitialsView = initialsView

    val imageView = ImageView(this).apply {
      scaleType = ImageView.ScaleType.CENTER_CROP
      visibility = View.GONE
    }
    avatarImageView = imageView

    val innerParams = FrameLayout.LayoutParams(avatarSize, avatarSize, Gravity.CENTER)
    avatarRing.addView(initialsView, innerParams)
    avatarRing.addView(imageView, innerParams)

    centerColumn.addView(
      avatarRing,
      LinearLayout.LayoutParams(ringSize, ringSize).apply {
        bottomMargin = dp(24)
      },
    )

    val nameView = TextView(this).apply {
      text = call.callerName
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 27f)
      typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      gravity = Gravity.CENTER
      maxLines = 2
      ellipsize = TextUtils.TruncateAt.END
    }
    centerColumn.addView(
      nameView,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply { topMargin = dp(4) },
    )

    if (!call.callerUsername.isNullOrBlank()) {
      val handleView = TextView(this).apply {
        text = "@${call.callerUsername}"
        setTextColor(Color.parseColor("#8696A0"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        gravity = Gravity.CENTER
      }
      centerColumn.addView(
        handleView,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.WRAP_CONTENT,
          LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = dp(8) },
      )
    }

    val statusText = when {
      call.isGroup && call.callType == "video" -> "Incoming group video call"
      call.isGroup -> "Incoming group audio call"
      call.callType == "video" -> "Incoming video call"
      else -> "Incoming audio call"
    }
    val statusView = TextView(this).apply {
      text = statusText
      setTextColor(Color.parseColor("#AAB7BE"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      gravity = Gravity.CENTER
    }
    centerColumn.addView(
      statusView,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply { topMargin = dp(10) },
    )

    container.addView(
      centerColumn,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        0,
        1f,
      ),
    )

    // Bottom incoming action buttons (Decline / Accept)
    val controlsRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      setPadding(0, 0, 0, dp(12))
    }

    val declineColumn = buildActionButton(
      bgColor = endRed,
      iconDrawable = PhoneIconDrawable(Color.WHITE, hangup = true),
      labelText = "Decline",
      accessibilityLabel = "Decline call",
    ) {
      onDeclinePressed(call)
    }

    val spacer = View(this)

    val acceptColumn = buildActionButton(
      bgColor = primaryColor,
      iconDrawable = if (call.callType == "video") {
        VideoIconDrawable(primaryDarkFg)
      } else {
        PhoneIconDrawable(primaryDarkFg, hangup = false)
      },
      labelText = "Accept",
      accessibilityLabel = if (call.callType == "video") "Accept video call" else "Accept call",
    ) {
      onAcceptPressed(call)
    }

    val buttonContainer = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      addView(declineColumn)
      addView(spacer, LinearLayout.LayoutParams(0, 1, 1f))
      addView(acceptColumn)
    }

    controlsRow.addView(
      buttonContainer,
      LinearLayout.LayoutParams(dp(260), LinearLayout.LayoutParams.WRAP_CONTENT),
    )

    container.addView(
      controlsRow,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ),
    )

    root.addView(
      container,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT,
      ),
    )
    setContentView(root)
  }

  private fun buildActionButton(
    bgColor: Int,
    iconDrawable: Drawable,
    labelText: String,
    accessibilityLabel: String,
    onClick: () -> Unit,
  ): LinearLayout {
    val column = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
    }

    val circleSize = dp(68)
    val button = FrameLayout(this).apply {
      contentDescription = accessibilityLabel
      isClickable = true
      isFocusable = true
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(bgColor)
      }
      val iconView = ImageView(this@IncomingCallActivity).apply {
        setImageDrawable(iconDrawable)
        scaleType = ImageView.ScaleType.FIT_CENTER
      }
      val iconSize = dp(28)
      addView(iconView, FrameLayout.LayoutParams(iconSize, iconSize, Gravity.CENTER))
      setOnClickListener { onClick() }
    }

    val label = TextView(this).apply {
      text = labelText
      setTextColor(Color.parseColor("#D4DDE2"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      gravity = Gravity.CENTER
    }

    column.addView(button, LinearLayout.LayoutParams(circleSize, circleSize))
    column.addView(
      label,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply { topMargin = dp(12) },
    )
    return column
  }

  private fun onAcceptPressed(call: IncomingCallPayload) {
    if (actionHandled) return
    actionHandled = true

    val launchMainAndFinish = {
      val mainIntent = IncomingCallManager.acceptFromActivity(applicationContext, call)
      try {
        startActivity(mainIntent)
      } catch (_: Throwable) {
      }
      finishAndRemoveTaskSafely()
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val keyguardManager = getSystemService(KeyguardManager::class.java)
      if (keyguardManager?.isKeyguardLocked == true) {
        keyguardManager.requestDismissKeyguard(
          this,
          object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() {
              runOnUiThread { launchMainAndFinish() }
            }

            override fun onDismissCancelled() {
              runOnUiThread { actionHandled = false }
            }

            override fun onDismissError() {
              runOnUiThread { launchMainAndFinish() }
            }
          },
        )
        return
      }
    }

    launchMainAndFinish()
  }

  private fun onDeclinePressed(call: IncomingCallPayload) {
    if (actionHandled) return
    actionHandled = true
    IncomingCallManager.handleDecline(applicationContext, call.callId, call.isGroup)
    finishAndRemoveTaskSafely()
  }

  private fun loadCallerAvatar(call: IncomingCallPayload) {
    val resolved = IncomingCallManager.resolveAvatarUrl(this, call.callerAvatarUrl) ?: return
    ioExecutor.execute {
      val bitmap = IncomingCallManager.downloadCircularAvatar(resolved) ?: return@execute
      runOnUiThread {
        if (!isFinishing && !isDestroyed && payload?.callId == call.callId) {
          updateCallerAvatar(bitmap)
        }
      }
    }
  }

  private fun computeInitials(name: String): String {
    val parts = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2)
    if (parts.isEmpty()) return "Q"
    return parts.joinToString("") { it.first().uppercaseChar().toString() }
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()
}

private class PhoneIconDrawable(
  private val color: Int,
  private val hangup: Boolean,
) : Drawable() {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    this.color = this@PhoneIconDrawable.color
    style = Paint.Style.FILL
  }

  override fun draw(canvas: Canvas) {
    val w = bounds.width().toFloat()
    val h = bounds.height().toFloat()
    if (w <= 0f || h <= 0f) return

    canvas.save()
    if (hangup) {
      // Horizontal curved phone handset pointing down.
      val cx = w / 2f
      val cy = h * 0.56f
      val arcRect = RectF(w * 0.08f, h * 0.28f, w * 0.92f, h * 0.95f)
      val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = this@PhoneIconDrawable.color
        style = Paint.Style.STROKE
        strokeWidth = w * 0.16f
        strokeCap = Paint.Cap.ROUND
      }
      canvas.drawArc(arcRect, 205f, 130f, false, strokePaint)
      canvas.drawCircle(w * 0.20f, cy, w * 0.12f, paint)
      canvas.drawCircle(w * 0.80f, cy, w * 0.12f, paint)
      canvas.rotate(0f, cx, cy)
    } else {
      // Classic diagonal phone receiver pointing up-right.
      val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = this@PhoneIconDrawable.color
        style = Paint.Style.STROKE
        strokeWidth = w * 0.16f
        strokeCap = Paint.Cap.ROUND
      }
      val path = Path().apply {
        moveTo(w * 0.25f, h * 0.26f)
        quadTo(w * 0.20f, h * 0.78f, w * 0.74f, h * 0.75f)
      }
      canvas.drawPath(path, strokePaint)
      canvas.drawCircle(w * 0.28f, h * 0.26f, w * 0.12f, paint)
      canvas.drawCircle(w * 0.74f, h * 0.72f, w * 0.12f, paint)
    }
    canvas.restore()
  }

  override fun setAlpha(alpha: Int) {
    paint.alpha = alpha
  }

  override fun setColorFilter(colorFilter: ColorFilter?) {
    paint.colorFilter = colorFilter
  }

  @Deprecated("Deprecated in Java")
  override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
}

private class VideoIconDrawable(
  private val color: Int,
) : Drawable() {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    this.color = this@VideoIconDrawable.color
    style = Paint.Style.FILL
  }

  override fun draw(canvas: Canvas) {
    val w = bounds.width().toFloat()
    val h = bounds.height().toFloat()
    if (w <= 0f || h <= 0f) return

    val body = RectF(w * 0.10f, h * 0.24f, w * 0.66f, h * 0.76f)
    canvas.drawRoundRect(body, w * 0.12f, w * 0.12f, paint)

    val lens = Path().apply {
      moveTo(w * 0.68f, h * 0.40f)
      lineTo(w * 0.90f, h * 0.27f)
      lineTo(w * 0.90f, h * 0.73f)
      lineTo(w * 0.68f, h * 0.60f)
      close()
    }
    canvas.drawPath(lens, paint)
  }

  override fun setAlpha(alpha: Int) {
    paint.alpha = alpha
  }

  override fun setColorFilter(colorFilter: ColorFilter?) {
    paint.colorFilter = colorFilter
  }

  @Deprecated("Deprecated in Java")
  override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
}
