import AVFoundation
import SwiftUI
import Shared

/// Full-screen video, as on Android: a phone turns sideways and the status bar goes away; closing it turns back.
final class Screen: NSObject, UIApplicationDelegate, ObservableObject {
    @Published private(set) var fullScreen = false
    private var wasUpright = false
    private var isPhone: Bool { UIDevice.current.userInterfaceIdiom == .phone }

    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        isPhone ? (fullScreen ? .landscape : .allButUpsideDown) : .all
    }

    func show(fullScreen on: Bool) {
        if on == fullScreen { return }
        fullScreen = on
        guard isPhone, let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        if on { wasUpright = scene.interfaceOrientation.isPortrait }
        scene.windows.forEach { $0.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations() }
        if on || wasUpright { scene.requestGeometryUpdate(.iOS(interfaceOrientations: on ? .landscape : .portrait)) }
    }
}

@main
struct iOSApp: App {
    @UIApplicationDelegateAdaptor private var screen: Screen

    init() {
        // Video app sound: plays with the silent switch on and can go to AirPlay speakers.
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
    }

    var body: some Scene {
        WindowGroup {
            ComposeView(screen: screen)
                .ignoresSafeArea()
                .statusBarHidden(screen.fullScreen)
                .persistentSystemOverlays(screen.fullScreen ? .hidden : .automatic)
        }
    }
}

/// Hosts the shared Compose UI (app-ios: MainViewController.kt).
struct ComposeView: UIViewControllerRepresentable {
    let screen: Screen

    func makeUIViewController(context: Context) -> UIViewController {
        VideoEngines.shared.create = { VlcEngine() }
        VideoEngines.shared.fullScreen = { [screen] on in screen.show(fullScreen: on.boolValue) }
        return MainViewControllerKt.MainViewController()
    }

    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {}
}
