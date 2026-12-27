package solapuri.streams.brand

import solapuri.streams.brand.solapuristreams.R
import solapuri.streams.core.designsystem.BrandTokens

/**
 * Brand contract. Every brand module exposes `solapuri.streams.brand.Brand` with the same members,
 * so app code stays brand-neutral and the brand is chosen by the `brand` product flavor.
 */
object Brand {
    const val ID: String = "solapuristreams"
    const val DISPLAY_NAME: String = "Solapuri Streams"

    /** Website shown in the app. Empty: no website is shown anywhere. */
    const val WEBSITE: String = ""

    /** The words before the website (start animation, adding a playlist). */
    const val WEBSITE_INVITE: String = ""

    /** Tagline, shown under the name in the start animation. */
    const val TAGLINE: String = "Your World of Entertainment, One App."

    /** In-app logo (placeholder from the 128 px logo; replace with original artwork). */
    val logoRes: Int = R.drawable.brand_logo

    /** Colour tokens: Dusty Amethyst (design system "Prime Time", 2026-12-03). */
    val tokens: BrandTokens = BrandTokens.DustyAmethyst
}
