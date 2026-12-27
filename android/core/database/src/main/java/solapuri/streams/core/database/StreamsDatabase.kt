package solapuri.streams.core.database

import android.content.Context
import androidx.room.AutoMigration
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

/**
 * Schema history (exported to `core/database/schemas`):
 * - v1 (Phase 1): playlists, catalogue, favourites, progress.
 * - v2 (Phase 2): programme, epg_source, locked_category tables; playlist.serverTimezone. Automatic migration.
 * - v3: media_job table (downloads and recordings). Automatic migration.
 * - v4: category_pref table (Manage groups: hidden groups, manual order). Automatic migration.
 * - v5: channel_order and reminder tables. Automatic migration.
 * - v6: no schema change; channel numbers become 1–N in each playlist's order (unique per playlist) instead of the
 *   provider's numbers, which can repeat. [MIGRATION_5_6].
 */
@Database(
    entities = [
        CategoryPrefEntity::class,
        ChannelOrderEntity::class,
        ReminderEntity::class,
        MediaJobEntity::class,
        PlaylistEntity::class,
        CategoryEntity::class,
        ChannelEntity::class,
        MovieEntity::class,
        SeriesEntity::class,
        EpisodeEntity::class,
        FavoriteEntity::class,
        ProgressEntity::class,
        ProgrammeEntity::class,
        EpgSourceEntity::class,
        LockedCategoryEntity::class,
    ],
    version = 6,
    exportSchema = true,
    autoMigrations = [AutoMigration(from = 1, to = 2), AutoMigration(from = 2, to = 3), AutoMigration(from = 3, to = 4), AutoMigration(from = 4, to = 5)],
)
abstract class StreamsDatabase : RoomDatabase() {
    abstract fun categoryPrefs(): CategoryPrefDao
    abstract fun allPlaylists(): AllPlaylistsDao
    abstract fun channelOrder(): ChannelOrderDao
    abstract fun reminders(): ReminderDao
    abstract fun mediaJobs(): MediaJobDao
    abstract fun playlists(): PlaylistDao
    abstract fun categories(): CategoryDao
    abstract fun channels(): ChannelDao
    abstract fun movies(): MovieDao
    abstract fun series(): SeriesDao
    abstract fun episodes(): EpisodeDao
    abstract fun userData(): UserDataDao
    abstract fun programmes(): ProgrammeDao
    abstract fun epgSources(): EpgSourceDao
    abstract fun lockedCategories(): LockedCategoryDao
    abstract fun maintenance(): MaintenanceDao

    companion object {
        const val NAME = "streams.db"

        /** Existing channels get the new numbering at once (new syncs number them the same way). */
        val MIGRATION_5_6 = object : androidx.room.migration.Migration(5, 6) {
            override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
                db.execSQL("UPDATE channel SET number = sortOrder + 1")
            }
        }

        fun create(context: Context): StreamsDatabase =
            Room.databaseBuilder(context.applicationContext, StreamsDatabase::class.java, NAME).addMigrations(MIGRATION_5_6).build()
    }
}
