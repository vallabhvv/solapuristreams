package solapuri.streams.core.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import solapuri.streams.core.model.PlayerMode

private val Context.settingsStore: DataStore<Preferences> by preferencesDataStore(name = "settings")

/** Small app settings. The parental PIN is stored only as a salted PBKDF2 hash (see [PinHasher]). */
class SettingsRepository(context: Context) {
    private val store = context.applicationContext.settingsStore

    val activePlaylistId: Flow<Long?> = store.data.map { it[ACTIVE_PLAYLIST] }

    suspend fun setActivePlaylist(id: Long?) {
        store.edit { prefs -> if (id == null) prefs.remove(ACTIVE_PLAYLIST) else prefs[ACTIVE_PLAYLIST] = id }
    }

    val playerMode: Flow<PlayerMode> = store.data.map { prefs ->
        prefs[PLAYER_MODE]?.let { runCatching { PlayerMode.valueOf(it) }.getOrNull() } ?: PlayerMode.BUILT_IN
    }

    suspend fun setPlayerMode(mode: PlayerMode) {
        store.edit { it[PLAYER_MODE] = mode.name }
    }

    val pinRecord: Flow<String?> = store.data.map { it[PIN_RECORD] }

    suspend fun pinRecordNow(): String? = pinRecord.first()

    suspend fun setPinRecord(record: String?) {
        store.edit { prefs -> if (record == null) prefs.remove(PIN_RECORD) else prefs[PIN_RECORD] = record }
    }

    private companion object {
        val ACTIVE_PLAYLIST = longPreferencesKey("active_playlist_id")
        val PLAYER_MODE = stringPreferencesKey("player_mode")
        val PIN_RECORD = stringPreferencesKey("parental_pin_record")
    }
}
