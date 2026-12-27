package solapuri.streams.brand

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.res.painterResource
import solapuri.streams.brand.solapuristreams.R

/** In-app logo (placeholder from the 128 px logo; replace with original artwork). */
val Brand.logoRes: Int get() = R.drawable.brand_logo

@Composable
actual fun brandLogo(): Painter = painterResource(R.drawable.brand_logo)
