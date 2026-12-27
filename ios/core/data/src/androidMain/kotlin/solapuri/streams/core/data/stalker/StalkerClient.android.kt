package solapuri.streams.core.data.stalker

import okhttp3.OkHttpClient
import solapuri.streams.source.xtream.OkHttpSourceHttp

/** Android entry point, unchanged for callers: the app's OkHttp client. */
fun StalkerClient(http: OkHttpClient): StalkerClient = StalkerClient(OkHttpSourceHttp(http))
