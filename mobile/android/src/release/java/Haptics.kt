package app.rokafa.anytime

import android.os.Build
import android.os.SystemClock
import android.view.HapticFeedbackConstants
import android.view.View

internal enum class Cue { SELECT, CONFIRM, REJECT }

internal class CueGate {
    private var last: Long? = null
    private var previous: Cue? = null

    fun accept(cue: Cue, now: Long): Boolean {
        val interval = if (cue == Cue.SELECT) 120L else 400L
        if (last?.let { now - it < (if (previous == cue) interval else 80L) } == true) return false
        last = now
        previous = cue
        return true
    }
}

private val gate = CueGate()
internal fun View.signal(cue: Cue) {
    if (!isShown || !hasWindowFocus() || !isHapticFeedbackEnabled ||
        !gate.accept(cue, SystemClock.elapsedRealtime())) return
    val effect = if (Build.VERSION.SDK_INT >= 30) when (cue) {
        Cue.SELECT -> HapticFeedbackConstants.CLOCK_TICK
        Cue.CONFIRM -> HapticFeedbackConstants.CONFIRM
        Cue.REJECT -> HapticFeedbackConstants.REJECT
    } else when (cue) {
        Cue.SELECT -> HapticFeedbackConstants.CLOCK_TICK
        Cue.CONFIRM -> HapticFeedbackConstants.VIRTUAL_KEY
        Cue.REJECT -> HapticFeedbackConstants.LONG_PRESS
    }
    performHapticFeedback(effect)
}
