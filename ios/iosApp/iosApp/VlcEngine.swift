import UIKit
import MobileVLCKit
import Shared

/// Tells the engine when its size changes (turning the phone, full screen, Multiview windows).
private final class EngineView: UIView {
    var onLayout: (() -> Void)?
    override func layoutSubviews() {
        super.layoutSubviews()
        onLayout?()
    }
}

/// MobileVLCKit (libVLC 3) behind the shared player's `VideoEngine` (core/player, VideoEngine.kt).
/// Plays what Apple's player cannot: raw MPEG-TS live channels, MKV/AVI, AC3/E-AC3/DTS audio.
final class VlcEngine: NSObject, VideoEngine, VLCMediaPlayerDelegate {
    private let root = EngineView()
    /// VLC draws in here: the whole view, or a smaller part of it ("Reduced").
    private let surface = UIView()
    private let player = VLCMediaPlayer()
    private weak var listener: VideoEngineListener?
    /// Opening and stopping wait for the network and the old stream: never on the main thread.
    private let work = DispatchQueue(label: "vlc-engine", qos: .userInitiated)
    /// Events of the previous stream still arrive while the next one opens; they are not about the new one.
    private var accepting = false
    private var openings = 0
    /// The last picture of the previous stream, kept until the new stream's first frame (set-top-box zapping).
    private var held: UIView?
    private var sawFrame = false
    /// The last streams, kept alive: VLC goes on reading the cookies of the one before while it ends.
    private var recent: [VLCMedia] = []
    private var muted = false
    private var volume: Int32 = 100
    private var mode = "normal"
    private var aspect: UnsafeMutablePointer<CChar>?
    private var crop: UnsafeMutablePointer<CChar>?

    var view: UIView { root }

    override init() {
        super.init()
        root.backgroundColor = .black
        root.clipsToBounds = true
        surface.backgroundColor = .black
        root.addSubview(surface)
        root.onLayout = { [weak self] in self?.applyAspect() }
        player.drawable = surface
        player.delegate = self
    }

    deinit {
        // The player ends in the background: its streams stay until then.
        let kept = recent
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { _ = kept.count }
        free(aspect)
        free(crop)
    }

    func setListener(listener: VideoEngineListener?) {
        self.listener = listener
    }

    func open(url: String, headers: [String: String], startMs: Int64, options: [String]) {
        guard let address = URL(string: url) else {
            listener?.onError(message: "Invalid address")
            return
        }
        holdPicture()
        let media = VLCMedia(url: address)
        for (name, value) in headers {
            switch name.lowercased() {
            case "user-agent": media.addOption(":http-user-agent=\(value)")
            case "referer": media.addOption(":http-referrer=\(value)")
            case "cookie":
                for cookie in value.split(separator: ";") {
                    _ = media.storeCookie(cookie.trimmingCharacters(in: .whitespaces), forHost: address.host ?? "", path: "/")
                }
            default: break // libVLC 3 sends no other headers
            }
        }
        // VLC only replaces the previous stream's cookies when the new one has some, and reads freed memory otherwise:
        // a cookie for no server gives every stream its own (empty) store.
        _ = media.storeCookie("none=1", forHost: "none.invalid", path: "/")
        recent = recent.suffix(3) + [media]
        options.forEach { media.addOption($0) }
        if startMs > 0 { media.addOption(":start-time=\(Double(startMs) / 1000)") }
        sawFrame = false
        accepting = false
        openings += 1
        let opening = openings
        listener?.onOpening()
        work.async { [weak self, player] in
            player.stop()
            player.media = media
            player.play()
            DispatchQueue.main.async {
                if self?.openings == opening { self?.accepting = true }
            }
        }
    }

    /// A snapshot of the current picture over the video; removed at the first new frame, or after 3 s.
    private func holdPicture() {
        if held != nil { return } // quick zapping: the last real picture stays
        guard sawFrame, let snapshot = root.snapshotView(afterScreenUpdates: false) else { return }
        snapshot.frame = root.bounds
        snapshot.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        root.addSubview(snapshot)
        held = snapshot
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self, weak snapshot] in
            guard let self, let snapshot, self.held === snapshot else { return }
            UIView.animate(withDuration: 0.3, animations: { snapshot.alpha = 0 }, completion: { _ in
                if self.held === snapshot { self.releasePicture() }
            })
        }
    }

    private func releasePicture() {
        held?.removeFromSuperview()
        held = nil
    }

    func play() { player.play() }
    func pause() { player.pause() }

    func stop() {
        releasePicture()
        openings += 1
        accepting = false
        sawFrame = false
        work.async { [player] in player.stop() }
    }

    func seekTo(positionMs: Int64) {
        player.time = VLCTime(number: NSNumber(value: positionMs))
    }

    func positionMs() -> Int64 { accepting ? Int64(player.time.intValue) : 0 }

    func durationMs() -> Int64 { accepting ? Int64(player.media?.length.intValue ?? 0) : 0 }

    func isPlaying() -> Bool { accepting && player.isPlaying }

    // VLC lists "Disable" with number -1 among the tracks: the app has its own "Off".
    private func audio() -> [(id: Int32, name: String)] { tracks(player.audioTrackIndexes, player.audioTrackNames) }
    private func subtitles() -> [(id: Int32, name: String)] { tracks(player.videoSubTitlesIndexes, player.videoSubTitlesNames) }

    private func tracks(_ ids: [Any]?, _ names: [Any]?) -> [(id: Int32, name: String)] {
        let numbers = (ids as? [NSNumber]) ?? []
        let texts = (names as? [String]) ?? []
        return zip(numbers, texts).map { (id: $0.int32Value, name: $1) }.filter { $0.id >= 0 }
    }

    func audioTracks() -> [String] { audio().map { $0.name } }

    func currentAudio() -> Int32 {
        Int32(audio().firstIndex { $0.id == player.currentAudioTrackIndex } ?? -1)
    }

    func selectAudio(index: Int32) {
        let list = audio()
        if index >= 0 && Int(index) < list.count { player.currentAudioTrackIndex = list[Int(index)].id }
    }

    func subtitleTracks() -> [String] { subtitles().map { $0.name } }

    func currentSubtitle() -> Int32 {
        Int32(subtitles().firstIndex { $0.id == player.currentVideoSubTitleIndex } ?? -1)
    }

    func selectSubtitle(index: Int32) {
        let list = subtitles()
        player.currentVideoSubTitleIndex = index >= 0 && Int(index) < list.count ? list[Int(index)].id : -1
    }

    func setMuted(muted: Bool) {
        self.muted = muted
        applySound()
    }

    func setVolume(level: Float) {
        volume = Int32((max(0, min(1, level)) * 100).rounded())
        applySound()
    }

    /// VLC forgets both when a stream starts (there is no sound output before): set again then.
    private func applySound() {
        player.audio?.isMuted = muted
        player.audio?.volume = volume
    }

    func setRate(rate: Float) { player.rate = rate }

    func setAudioDelayMs(ms: Int32) { player.currentAudioPlaybackDelay = Int(ms) * 1000 }

    func info() -> EngineInfo {
        var size = player.videoSize
        var fps = 0.0
        var videoCodec = ""
        var audioCodec = ""
        var channels: Int32 = 0
        var rate: Int32 = 0
        for case let track as [String: Any] in player.media?.tracksInformation ?? [] {
            let type = track[VLCMediaTracksInformationType] as? String
            let code = (track[VLCMediaTracksInformationCodec] as? NSNumber)?.uint32Value ?? 0
            if type == VLCMediaTracksInformationTypeVideo {
                if size == .zero {
                    size = CGSize(width: (track[VLCMediaTracksInformationVideoWidth] as? NSNumber)?.intValue ?? 0,
                                  height: (track[VLCMediaTracksInformationVideoHeight] as? NSNumber)?.intValue ?? 0)
                }
                let top = (track[VLCMediaTracksInformationFrameRate] as? NSNumber)?.doubleValue ?? 0
                let bottom = (track[VLCMediaTracksInformationFrameRateDenominator] as? NSNumber)?.doubleValue ?? 0
                if top > 0 && bottom > 0 { fps = top / bottom }
                videoCodec = VLCMedia.codecName(forFourCC: code, trackType: VLCMediaTracksInformationTypeVideo)
            } else if type == VLCMediaTracksInformationTypeAudio && audioCodec.isEmpty {
                channels = (track[VLCMediaTracksInformationAudioChannelsNumber] as? NSNumber)?.int32Value ?? 0
                rate = (track[VLCMediaTracksInformationAudioRate] as? NSNumber)?.int32Value ?? 0
                audioCodec = VLCMedia.codecName(forFourCC: code, trackType: VLCMediaTracksInformationTypeAudio)
            }
        }
        let counts = player.media?.statistics
        return EngineInfo(width: Int32(size.width), height: Int32(size.height), fps: fps, videoCodec: videoCodec, audioCodec: audioCodec,
                          channels: channels, sampleRate: rate, shown: counts?.displayedPictures ?? 0, lost: counts?.lostPictures ?? 0)
    }

    // MARK: Display modes (the ids of Android's list, see IosPlayer.ASPECTS)

    func setAspect(mode: String) {
        self.mode = mode
        applyAspect()
    }

    /// Again after every change of the view's or the picture's size: both shapes are part of the sums.
    private func applyAspect() {
        let bounds = root.bounds
        guard bounds.width > 0, bounds.height > 0 else { return }
        surface.frame = mode == "reduced" ? bounds.insetBy(dx: bounds.width * 0.05, dy: bounds.height * 0.05) : bounds
        let screen = "\(Int(bounds.width)):\(Int(bounds.height))"
        var ratio: String?
        var part: String?
        switch mode {
        case "full": ratio = screen
        case "zoom": part = screen
        case "zoom235": part = band(2.35, bounds)
        case "r43": ratio = "4:3"
        case "r169": ratio = "16:9"
        case "r235": ratio = "235:100"
        default: break
        }
        free(aspect); aspect = ratio.map { strdup($0) }
        free(crop); crop = part.map { strdup($0) }
        player.videoAspectRatio = aspect
        player.videoCropGeometry = crop
    }

    /// The part of the picture that fills the screen from a wide film's band (without its black bars), as "WxH+X+Y".
    private func band(_ shape: CGFloat, _ bounds: CGRect) -> String? {
        let size = player.videoSize
        guard size.width > 0, size.height > 0 else { return nil }
        let height = min(size.height, size.width / shape)
        let width = min(size.width, height * bounds.width / bounds.height)
        return "\(Int(width))x\(Int(height))+\(Int((size.width - width) / 2))+\(Int((size.height - height) / 2))"
    }

    // MARK: VLCMediaPlayerDelegate

    func mediaPlayerStateChanged(_ aNotification: Notification) {
        guard accepting else { return }
        switch player.state {
        case .opening: listener?.onOpening()
        case .buffering: listener?.onBuffering(buffering: !player.isPlaying)
        case .playing:
            applySound()
            listener?.onPlaying(playing: true)
        case .paused: listener?.onPlaying(playing: false)
        case .ended: listener?.onEnded() // not .stopped: switching channels stops the old stream
        case .error: listener?.onError(message: "Playback error")
        case .esAdded: listener?.onTracks()
        default: break
        }
    }

    func mediaPlayerTimeChanged(_ aNotification: Notification) {
        guard accepting else { return }
        listener?.onBuffering(buffering: false)
        if !sawFrame && (player.hasVideoOut || player.media?.tracksInformation.isEmpty == false) {
            sawFrame = true
            releasePicture()
            applySound()
            applyAspect()
            listener?.onFirstFrame()
        }
    }
}
