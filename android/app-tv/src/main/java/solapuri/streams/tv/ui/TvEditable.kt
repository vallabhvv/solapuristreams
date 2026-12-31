package solapuri.streams.tv.ui

import android.os.SystemClock
import android.view.KeyEvent
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import solapuri.streams.core.designsystem.StreamsThemeExtras

/** The box that was left with the keyboard's Next key, and when. Main thread only. */
private val left = object {
    var box: Any? = null
    var at = 0L
}

/**
 * Wraps a text field for the remote: moving onto it only highlights it; the keyboard opens when OK is pressed.
 * Leaving the field (D-pad away) ends editing. [field] receives the modifier to put on the text field.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TvEditable(modifier: Modifier = Modifier, shape: androidx.compose.ui.graphics.Shape = RoundedCornerShape(6.dp), field: @Composable (Modifier) -> Unit) {
    var editing by remember { mutableStateOf(false) }
    var highlighted by remember { mutableStateOf(false) }
    val fieldFocus = remember { FocusRequester() }
    val hadFocus = remember { booleanArrayOf(false) }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    val ring = StreamsThemeExtras.current.focusRing
    LaunchedEffect(editing) {
        if (editing) {
            runCatching { fieldFocus.requestFocus() }
            keyboard?.show()
        }
    }
    // Closing the keyboard ends editing: the box is highlighted again, and every arrow leaves it.
    val boxFocus = remember { FocusRequester() }
    val typing = WindowInsets.isImeVisible
    val typingNow by rememberUpdatedState(typing)
    val typed = remember { booleanArrayOf(false) }
    LaunchedEffect(typing) {
        if (typing) {
            typed[0] = true
            return@LaunchedEffect
        }
        // Going on to the next box (the keyboard's Next key) the keyboard is away for a moment: not closed.
        delay(500)
        if (typed[0] && editing) {
            editing = false
            runCatching { boxFocus.requestFocus() }
        }
        typed[0] = false
    }
    Box(
        modifier
            .then(if (highlighted) Modifier.border(2.dp, ring, shape) else Modifier)
            .onFocusChanged {
                highlighted = it.isFocused
                // The keyboard's Next key came from another box: go on typing in this one.
                if (it.isFocused && left.box !== fieldFocus && SystemClock.uptimeMillis() - left.at < 400) editing = true
            }
            .onPreviewKeyEvent { e ->
                val k = e.nativeKeyEvent
                val ok = k.keyCode == KeyEvent.KEYCODE_DPAD_CENTER || k.keyCode == KeyEvent.KEYCODE_ENTER || k.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
                val vertical = k.keyCode == KeyEvent.KEYCODE_DPAD_UP || k.keyCode == KeyEvent.KEYCODE_DPAD_DOWN
                if (editing && vertical) {
                    // No keyboard on screen (a real one is used): the text field would keep the key for its cursor.
                    if (k.action == KeyEvent.ACTION_DOWN) focusManager.moveFocus(if (k.keyCode == KeyEvent.KEYCODE_DPAD_UP) FocusDirection.Up else FocusDirection.Down)
                    true
                } else if (!editing && ok) {
                    if (k.action == KeyEvent.ACTION_UP) editing = true
                    true
                } else {
                    false
                }
            }
            .focusRequester(boxFocus)
            .focusProperties { canFocus = !editing }
            .focusable(),
    ) {
        field(
            Modifier
                .focusRequester(fieldFocus)
                .focusProperties { canFocus = editing }
                .onFocusChanged {
                    if (it.isFocused) hadFocus[0] = true
                    else if (hadFocus[0]) {
                        hadFocus[0] = false
                        editing = false
                        // With the keyboard on screen the arrows belong to it, so only its Next key moves on.
                        if (typingNow) { left.box = fieldFocus; left.at = SystemClock.uptimeMillis() }
                    }
                },
        )
    }
}
