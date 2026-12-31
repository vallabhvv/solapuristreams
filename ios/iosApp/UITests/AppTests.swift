import XCTest

/// Uses the installed app like a person: taps what is written on the screen and takes a picture of every page
/// (tools/ci/ui-tests.sh installs the app first and starts tools/mock-xtream/stream_lab.py). The tests run in the
/// order of their names and go on with what the one before left in the app.
class Robot: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "app.solapuristreams.player")
    static let lab = "http://127.0.0.1:8090"

    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    func element(_ text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", text)).firstMatch
    }

    func starting(_ text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ OR value BEGINSWITH %@", text, text)).firstMatch
    }

    @discardableResult
    func see(_ text: String, _ seconds: TimeInterval = 15, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let e = starting(text)
        if !e.waitForExistence(timeout: seconds) {
            shot("missing-" + name.filter { $0.isLetter || $0.isNumber || $0 == "_" })
            XCTFail("Not on the screen: \(text)", file: file, line: line)
        }
        return e
    }

    func tap(_ text: String, _ seconds: TimeInterval = 15, file: StaticString = #filePath, line: UInt = #line) {
        let exact = element(text)
        let e = exact.waitForExistence(timeout: min(seconds, 3)) ? exact : see(text, seconds, file: file, line: line)
        // By its place: Compose does not tell the test runner which elements can be hit.
        e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    /// A row further down in a list: iOS only reports what is on the screen.
    func find(_ text: String, file: StaticString = #filePath, line: UInt = #line) {
        if starting(text).waitForExistence(timeout: 5) { return }
        for step in 0..<16 { // down, then up again
            let down = step < 6
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: down ? 0.8 : 0.62))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: down ? 0.62 : 0.8)))
            if starting(text).waitForExistence(timeout: 1) { return }
        }
        see(text, 1, file: file, line: line)
    }

    func choose(_ text: String, file: StaticString = #filePath, line: UInt = #line) {
        find(text, file: file, line: line)
        // A row half under the tab bar: up a little, else the tap opens another tab.
        for _ in 0..<3 where starting(text).frame.midY > app.frame.height * 0.8 {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.75))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.6)))
            sleep(1)
        }
        // Or half under the bar with the group's name, which goes back to the groups.
        let bar = starting("Categories")
        for _ in 0..<3 where bar.exists && starting(text).frame.midY < bar.frame.maxY + 6 {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.62))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.72)))
            sleep(1)
        }
        tap(text, 5, file: file, line: line)
        // A busy Mac can make a long press of it, which opens the channel's menu.
        if element("Watch").waitForExistence(timeout: 1) { tap("Watch") }
    }

    /// The full-screen player's controls, just shown: the ones on screen go by themselves first (a tap could cross that).
    func controls() {
        _ = element("Channels").waitForNonExistence(timeout: 12)
        tapAt(0.5, 0.4)
        _ = element("Channels").waitForExistence(timeout: 3)
    }

    /// A button of the player's row; the last ones are reached by moving the row.
    func option(_ text: String, file: StaticString = #filePath, line: UInt = #line) {
        controls()
        // The page behind the player has buttons with the same names; the row is at the bottom.
        let bottom = app.frame.height * 0.7
        if text != "Settings", let e = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", text)).allElementsBoundByIndex.first(where: { $0.frame.midY > bottom }) {
            e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            return
        }
        let y = element("Lock").frame.midY
        let corner = app.coordinate(withNormalizedOffset: .zero)
        for _ in 0..<2 {
            corner.withOffset(CGVector(dx: app.frame.width * 0.85, dy: y)).press(forDuration: 0.05, thenDragTo: corner.withOffset(CGVector(dx: app.frame.width * 0.15, dy: y)))
        }
        if text == "Settings" { // the last one, after "Options"
            let options = see("Options", 3, file: file, line: line).frame
            corner.withOffset(CGVector(dx: options.midX + 68, dy: options.midY)).tap()
        } else {
            tap(text, file: file, line: line)
        }
    }

    func tapAt(_ x: CGFloat, _ y: CGFloat) {
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap()
    }

    /// Compose's text boxes are text views for iOS, named by their label. Without [label]: the page puts the cursor in itself.
    func type(_ text: String, into label: String? = nil, file: StaticString = #filePath, line: UInt = #line) {
        if let label { tap(label, file: file, line: line) }
        if !app.keyboards.firstMatch.waitForExistence(timeout: 5) { tap(label ?? "Channels, movies, series", file: file, line: line) }
        app.typeText(text)
    }

    func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    /// Starts the app; without a playlist (an earlier test failed, or ran elsewhere) the lab's is added first.
    func open(fresh: Bool = false) {
        app.launch()
        if fresh { return }
        if starting("Add your playlist").waitForExistence(timeout: 4) { addPlaylist(Robot.lab + "/lab.m3u", name: "Lab") }
        seeStartPage(60)
    }

    func addPlaylist(_ url: String, name: String) {
        tap("M3U link", 25)
        if !element("Playlist URL").waitForExistence(timeout: 3) { tap("M3U link") } // the start animation was still over it
        type(name, into: "Name (optional)")
        type(url, into: "Playlist URL")
        tap("Playlist URL") // the button may be under the keyboard: out of the way with it
        app.typeText("\n")
        tap("Add playlist")
    }

    /// The start page: "Quick access" is the iPhone's heading, the iPad shows the shortcuts without one.
    var startPage: XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["Quick access", "Single stream"])).firstMatch
    }

    func seeStartPage(_ seconds: TimeInterval = 30, file: StaticString = #filePath, line: UInt = #line) {
        if startPage.waitForExistence(timeout: seconds) { return }
        shot("missing-" + name.filter { $0.isLetter || $0.isNumber || $0 == "_" })
        XCTFail("Not on the start page", file: file, line: line)
    }

    func home() {
        for _ in 0..<5 {
            if startPage.waitForExistence(timeout: 2) { return }
            let way = element("Home").exists ? element("Home") : element("Back")
            if way.exists { way.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() } else { tapAt(0.05, 0.08) }
        }
        seeStartPage()
    }

    /// Live TV with every channel (an iPhone shows the groups first).
    func liveTv() {
        tap("Live TV", 20)
        if element("All channels").waitForExistence(timeout: 5) { tap("All channels") }
    }

    /// An iPhone shows the channel above the list first; an iPad held upright opens the player at once.
    func fullScreen() {
        if element("Full screen").waitForExistence(timeout: 5) { tap("Full screen") }
    }
}

final class AppTests: Robot {
    func test01_firstStart() {
        open(fresh: true)
        shot("01-start-animation")
        see("Play a single stream", 20)
        shot("02-first-screen")
        tap("Play a single stream")
        see("Media stream URL")
        shot("03-single-stream")
        // One stream is not a playlist.
        tap("Back")
        addPlaylist(Robot.lab + "/dash/manifest.mpd", name: "Wrong")
        see("This is a link to one stream")
        shot("04-one-stream-is-no-playlist")
        app.terminate()
        open()
        shot("05-home")
    }

    func test02_liveTvAndPlayer() {
        open()
        liveTv()
        sleep(2)
        shot("10-live-tv-playlist-card")
        tap("Interlaced 1080i", 20)
        sleep(6)
        shot("11-preview-interlaced")
        fullScreen()
        sleep(3)
        shot("12-player-interlaced")
        option("Display")
        sleep(1)
        shot("13-display-mode-card")
        tap("Zoom")
        sleep(1)
        shot("14-display-zoom")
        tap("Normal")
        sleep(1)
        shot("15-display-normal")
        tapAt(0.5, 0.15) // beside the card: it closes
        sleep(1)
        option("Settings")
        see("Playback")
        sleep(1)
        shot("16-settings-beside-video")
        tap("Close settings")
        sleep(1)
        option("Multiview")
        see("Add channel", 10)
        sleep(2)
        shot("17-multiview-first-window")
        tap("Add channel")
        tap("Two languages", 10)
        tap("Add")
        tap("Link without ending", 10)
        sleep(7)
        shot("18-multiview-three")
        tap("Back")
    }

    func test03_everyStream() {
        open()
        liveTv()
        for (n, name) in ["Cookie HLS", "Link without ending", "DASH stream", "Busy at first"].enumerated() {
            choose(name)
            sleep(9)
            shot("2\(n)-stream-\(name.replacingOccurrences(of: " ", with: "-"))")
        }
        choose("Protected")
        see("This stream is protected", 10)
        shot("25-protected")
        choose("Refused 403")
        see("The stream could not be played", 25)
        shot("26-refused")
        choose("Off air")
        see("No signal", 30)
        shot("27-off-air")
    }

    func test04_tracksAndReconnect() {
        open()
        liveTv()
        choose("Two languages")
        sleep(5)
        fullScreen()
        sleep(2)
        option("Audio")
        sleep(1)
        shot("30-audio-tracks")
        app.terminate()
        open()
        liveTv()
        choose("Breaks after 8 seconds")
        sleep(4)
        fullScreen()
        sleep(16) // it broke meanwhile and plays again
        shot("31-after-the-break")
        XCTAssertFalse(starting("The stream could not be played").exists)
        // Closed: upright again, on Live TV with the channel going on in the small window.
        controls()
        tap("Close player")
        XCTAssertTrue(element("Close player").waitForNonExistence(timeout: 10), "the player stays")
        see("Full screen", 15)
        see("Breaks after 8 seconds", 5)
        sleep(2)
        shot("32-back-on-live-tv")
    }

    func test05_searchAndDetails() {
        open()
        tap("Search", 20)
        type("avngers endgam")
        see("Avengers Endgame", 10)
        sleep(2)
        shot("40-search-misspelt")
        tap("Avengers Endgame")
        see("Play", 10)
        sleep(1)
        shot("41-movie-page")
        tap("Download")
        sleep(3)
        shot("42-downloading")
        tap("Pause", 10)
        see("Paused", 10)
        shot("43-download-paused")
        tap("Resume")
        see("Downloaded", 120)
        shot("44-downloaded")
        tap("Back")
        see("Avengers Endgame", 10) // back in the search, with its results
        shot("45-back-in-search")
        tap("Avengers Endgame")
        tap("Play", 10)
        sleep(40) // long enough for "Continue watching"
        shot("46-movie-playing")
        app.terminate() // watched to its end it would rightly leave "Continue watching"
    }

    func test06_otherPages() {
        open()
        seeStartPage(20)
        tap("Movies")
        sleep(3)
        shot("50-movies")
        home()
        tap("Series")
        sleep(2)
        shot("51-series")
        home()
        tap("Catch-up")
        tap("Interlaced 1080i", 15)
        sleep(2)
        shot("52-catch-up")
        tap("Interlaced 1080i show", 10)
        sleep(6)
        shot("53-catch-up-playing")
        app.terminate()
        open()
        seeStartPage(20)
        tap("Downloads")
        sleep(1)
        shot("54-downloads")
        tap("Back")
        home()
        tap("Settings")
        see("General")
        shot("55-settings")
        tap("Playback")
        sleep(1)
        shot("56-settings-playback")
    }

    func test07_guideAndTurning() {
        open()
        seeStartPage(20)
        tap("TV Guide")
        sleep(3)
        shot("60-guide-upright")
        app.terminate()
        open()
        liveTv()
        choose("Plain channel")
        sleep(5)
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(5)
        shot("61-turned-sideways")
        XCUIDevice.shared.orientation = .portrait
        sleep(4)
        shot("62-turned-back")
    }

    func test08_everythingStillThereAfterRestart() {
        open()
        app.swipeUp()
        see("Continue watching", 25)
        shot("70-home-after-restart")
    }
}

/// The version that is live (0.1.7) with a playlist, a favourite, a film begun and one saved; then the new one over it.
final class UpdateTests: Robot {
    func test1_fillTheOldVersion() {
        open()
        shot("old-home")
        liveTv()
        choose("Interlaced 1080i")
        sleep(4)
        tap("Add to favourites", 5)
        sleep(1)
        shot("old-favourite")
    }

    func test2_oldVersionFilms() {
        open()
        tap("Search", 20)
        type("avengers")
        tap("Avengers Endgame", 10)
        tap("Download", 10)
        see("Downloaded", 120)
        shot("old-downloaded")
        // 0.1.7 has a sign in front of the word.
        app.descendants(matching: .button).matching(NSPredicate(format: "label ENDSWITH 'Play'")).firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        sleep(45)
        shot("old-film")
        app.terminate()
    }

    func test3_newVersionHasEverything() {
        open(fresh: true)
        seeStartPage(30)
        shot("new-home")
        XCTAssertFalse(element("M3U link").exists, "the playlist is gone")
        tap("Downloads")
        see("1 saved", 10)
        shot("new-downloads")
        app.terminate()
        open(fresh: true)
        seeStartPage(30)
        app.swipeUp()
        see("Continue watching", 10)
        shot("new-continue-watching")
        app.terminate()
        open(fresh: true)
        liveTv()
        choose("Interlaced 1080i")
        sleep(5)
        shot("new-favourite")
        XCTAssertTrue(starting("Remove from favourites").waitForExistence(timeout: 5), "the favourite is gone")
    }

    /// The address is in the Keychain: updating the playlist needs it.
    func test4_newVersionUpdatesThePlaylist() {
        open(fresh: true)
        seeStartPage(30)
        tap("Settings")
        tap("Playlists")
        tap("Update all playlists")
        sleep(5)
        see("M3U playlist · updated", 30)
        shot("new-updated")
    }
}

/// How fast it is, the same steps for the old and the new version on the same Mac (the numbers are in the log as SPEED).
final class SpeedTests: Robot {
    private func note(_ what: String, _ from: Date) {
        NSLog("SPEED %@ %.2f", what, Date().timeIntervalSince(from))
    }

    func test1_import100000() {
        open(fresh: true)
        addPlaylist(Robot.lab + "/big.m3u", name: "Big")
        let t = Date()
        see("Importing", 30)
        let tapped = Date()
        tap("Settings")
        if starting("General").waitForExistence(timeout: 20) { note("settings-while-importing", tapped) }
        home()
        // Gone twice in a row: the line also changes between two steps of the import.
        var gone = 0
        while gone < 2 && Date().timeIntervalSince(t) < 400 {
            gone = starting("Importing").exists ? 0 : gone + 1
            sleep(1)
        }
        note("import-100000", t)
        XCTAssertEqual(gone, 2, "still importing")
        shot("speed-imported")
    }

    func test1b_update100000() {
        open()
        tap("Search", 20) // any page with the update button
        tap("Update playlist", 10)
        let t = Date()
        see("Importing", 30)
        var gone = 0
        while gone < 2 && Date().timeIntervalSince(t) < 400 {
            gone = starting("Importing").exists ? 0 : gone + 1
            sleep(1)
        }
        note("update-100000", t)
        XCTAssertEqual(gone, 2, "still updating")
    }

    func test2_launch() {
        open()
        let options = XCTMeasureOptions()
        options.iterationCount = 5
        measure(metrics: [XCTApplicationLaunchMetric(waitUntilResponsive: true)], options: options) { app.launch() }
    }

    func test2_toHome() {
        open()
        for _ in 0..<5 {
            app.terminate()
            let t = Date()
            app.launch()
            seeStartPage(30)
            note("start-to-home", t)
        }
    }

    func test3_searchAndScroll() {
        open()
        tap("Search", 20)
        for query in ["ch 0999", "1", "9"] {
            type(query)
            let t = Date()
            see(query == "1" ? "CH 09991" : query == "9" ? "CH 099919" : "CH 0999", 30)
            note("search", t)
        }
        shot("speed-search")
        app.terminate()
        open()
        let t = Date()
        liveTv()
        see("CH 0", 20)
        note("open-list", t)
        for _ in 0..<3 {
            let s = Date()
            for _ in 0..<5 { app.swipeUp(velocity: .fast) }
            note("five-swipes", s)
        }
        shot("speed-list")
        XCTAssertTrue(starting("CH ").waitForExistence(timeout: 2), "empty rows stay")
    }
}

/// Half an hour of changing channels; ui-tests.sh writes down the memory meanwhile.
final class ZapTests: Robot {
    func test_changingChannels() {
        open()
        liveTv()
        let end = Date().addingTimeInterval(1800)
        var n = 0
        while Date() < end {
            choose(["Interlaced 1080i", "Cookie HLS", "Link without ending"][n % 3])
            n += 1
            sleep(4)
        }
        NSLog("SPEED channel-changes %d", n)
        shot("after-the-channel-changes")
    }
}
