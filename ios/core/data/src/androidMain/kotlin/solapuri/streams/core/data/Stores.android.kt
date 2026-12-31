package solapuri.streams.core.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.CoroutineScope

// Same DataStore files as always ("settings", "options" under files/datastore).
private val Context.settingsStore: DataStore<Preferences> by preferencesDataStore(name = "settings")
private val Context.optionsStore: DataStore<Preferences> by preferencesDataStore(name = "options")

/** Small texts in the app's own SharedPreferences file [name]. */
internal class PrefsTextStore(context: Context, name: String) : TextStore {
    private val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
    override fun get(key: String): String? = prefs.getString(key, null)
    override fun put(key: String, value: String) {
        prefs.edit().putString(key, value).commit()
    }
}

fun SettingsRepository(context: Context): SettingsRepository = SettingsRepository(context.applicationContext.settingsStore)

fun OptionsRepository(context: Context, scope: CoroutineScope): OptionsRepository =
    OptionsRepository(context.applicationContext.optionsStore, scope)