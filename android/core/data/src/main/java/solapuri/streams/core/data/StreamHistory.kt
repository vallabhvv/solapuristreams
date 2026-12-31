package solapuri.streams.core.data

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import solapuri.streams.core.model.StreamLink

/**
 * The single streams played (Settings › Other › Single stream › Save history), newest first. Stored encrypted: an
 * address or cookie is often a login. Not part of backups for the same reason.
 */
class StreamHistory(context: Context, private val vault: CredentialVault, private val options: OptionsRepository, private val scope: CoroutineScope) {
    private val prefs = context.getSharedPreferences("stream_history", Context.MODE_PRIVATE)
    private val _items = MutableStateFlow<List<StreamLink>>(emptyList())
    val items: StateFlow<List<StreamLink>> = _items.asStateFlow()

    init {
        scope.launch(Dispatchers.IO) {
            val stored = prefs.getString(KEY, null)?.let { runCatching { StreamLink.read(vault.decrypt(it)) }.getOrNull() }.orEmpty()
            _items.update { played -> (played + stored).distinctBy { it.address } }
        }
    }

    fun add(link: StreamLink) {
        if (!options.options.value.bool(Opt.STREAM_HISTORY)) return
        change { list -> (listOf(link.copy(playedAt = System.currentTimeMillis())) + list.filterNot { it.address == link.address }).take(MAX) }
    }

    fun remove(link: StreamLink) = change { list -> list - link }

    fun clear() = change { emptyList() }

    private fun change(edit: (List<StreamLink>) -> List<StreamLink>) {
        _items.update(edit)
        scope.launch(Dispatchers.IO) { synchronized(prefs) { prefs.edit().putString(KEY, vault.encrypt(StreamLink.write(_items.value))).commit() } }
    }

    private companion object {
        const val KEY = "links"
        const val MAX = 100
    }
}

/** A link to one stream was given where a playlist is expected. */
internal const val ONE_STREAM = "This is a link to one stream, not a playlist. Open it with Single stream."
