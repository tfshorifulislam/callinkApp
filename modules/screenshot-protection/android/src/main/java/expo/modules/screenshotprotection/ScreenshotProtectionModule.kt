package expo.modules.screenshotprotection

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ScreenshotProtectionModule : Module() {
  private val manager by lazy { ScreenshotProtectionManager(appContext) }

  override fun definition() = ModuleDefinition {
    Name("QMeetScreenshotProtection")

    AsyncFunction("enable") { tag: String ->
      manager.enable(tag)
    }

    AsyncFunction("disable") { tag: String ->
      manager.disable(tag)
    }

    AsyncFunction<Boolean>("isProtected") {
      manager.isProtected
    }

    OnActivityEntersForeground {
      manager.syncCurrentActivity()
    }

    OnDestroy {
      manager.clearAll()
    }
  }
}
