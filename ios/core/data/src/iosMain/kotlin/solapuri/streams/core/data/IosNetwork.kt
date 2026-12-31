@file:OptIn(kotlinx.cinterop.ExperimentalForeignApi::class)

package solapuri.streams.core.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import platform.Network.nw_path_get_status
import platform.Network.nw_path_monitor_create
import platform.Network.nw_path_monitor_set_queue
import platform.Network.nw_path_monitor_set_update_handler
import platform.Network.nw_path_monitor_start
import platform.Network.nw_path_status_unsatisfied
import platform.darwin.dispatch_get_main_queue

/** Whether this device has a network at all: names the reason of an error, and tells the player when to try again. */
object IosNetwork {
    private val _online = MutableStateFlow(true)
    val online: StateFlow<Boolean> = _online

    private val monitor = nw_path_monitor_create().also { m ->
        nw_path_monitor_set_update_handler(m) { path -> _online.value = nw_path_get_status(path) != nw_path_status_unsatisfied }
        nw_path_monitor_set_queue(m, dispatch_get_main_queue())
        nw_path_monitor_start(m)
    }
}
