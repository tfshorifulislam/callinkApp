package expo.modules.screenshotprotection

import android.app.Activity
import android.view.WindowManager
import expo.modules.kotlin.AppContext

/**
 * Thread-safe, tag-counted manager for `WindowManager.LayoutParams.FLAG_SECURE`
 * on the current Android Activity window.
 *
 * Each protected caller/screen uses a distinct tag so transitioning directly
 * between two protected conversations does not briefly clear FLAG_SECURE while
 * the previous screen blurs or unmounts.
 */
class ScreenshotProtectionManager(
  private val appContext: AppContext?
) {
  private val lock = Any()
  private val activeTags = mutableSetOf<String>()

  private val currentActivityOrNull: Activity?
    get() = appContext?.currentActivity

  val isProtected: Boolean
    get() = synchronized(lock) { activeTags.isNotEmpty() }

  fun enable(tag: String) {
    synchronized(lock) {
      activeTags.add(tag)
    }
    currentActivityOrNull?.let(::syncWindowFlag)
  }

  fun disable(tag: String) {
    synchronized(lock) {
      activeTags.remove(tag)
    }
    currentActivityOrNull?.let(::syncWindowFlag)
  }

  fun syncCurrentActivity() {
    currentActivityOrNull?.let(::syncWindowFlag)
  }

  fun clearAll() {
    synchronized(lock) {
      activeTags.clear()
    }
    currentActivityOrNull?.let(::syncWindowFlag)
  }

  private fun syncWindowFlag(activity: Activity) {
    activity.runOnUiThread {
      if (activity.isFinishing || activity.isDestroyed) {
        return@runOnUiThread
      }
      val window = activity.window ?: return@runOnUiThread
      // Read the latest desired state at UI-thread execution time so stale
      // queued runnables cannot overwrite a newer enable/disable transition.
      val shouldProtect = synchronized(lock) { activeTags.isNotEmpty() }
      if (shouldProtect) {
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      } else {
        window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
    }
  }
}
