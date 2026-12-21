package app.rokafa.anytime

import org.junit.Assert.*
import org.junit.Test

class HapticsTest {
    @Test fun rapidInputDoesNotRepeatFeedback() {
        val gate = CueGate()
        assertTrue(gate.accept(Cue.SELECT, 0))
        assertFalse(gate.accept(Cue.SELECT, 119))
        assertTrue(gate.accept(Cue.SELECT, 120))
        assertFalse(gate.accept(Cue.CONFIRM, 160))
        assertTrue(gate.accept(Cue.CONFIRM, 200))
        assertFalse(gate.accept(Cue.CONFIRM, 599))
        assertTrue(gate.accept(Cue.CONFIRM, 600))
        assertTrue(gate.accept(Cue.REJECT, 700))
        assertFalse(gate.accept(Cue.REJECT, 720))
    }
}
