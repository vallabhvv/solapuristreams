<p align="center"><a href="https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-iOS.ipa"><img src="../get-ios.webp" width="264" alt="Download for iPhone and iPad"></a></p>

# iPhone and iPad

The app is not in the App Store. You install it from a computer with a free tool that signs it with your own Apple ID.

**You need**

- an iPhone or iPad with iOS or iPadOS 16 or newer, and its cable
- a Windows PC or a Mac
- an Apple ID. A free one is enough. A second Apple ID, made only for this, keeps your main account out of it.

**Good to know before you start:** with a free Apple ID, Apple lets an app run for **7 days**. After that you sign it again, which takes a
minute and keeps your playlists. Both tools below can do it by themselves while your computer is on. You can have 3 apps installed this way
at the same time.

## 1. Download the app

On the computer, download
[SolapuriStreams-iOS.ipa](https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-iOS.ipa). Do not unpack it.

## 2. Install it with Sideloadly (recommended)

1. **Windows only:** install [iTunes](https://www.apple.com/itunes/download/win64) and iCloud from Apple's website. The versions from the
   Microsoft Store do not work with Sideloadly: remove those first.
2. Install [Sideloadly](https://sideloadly.io) and open it.
3. Connect the iPhone or iPad with the cable, unlock it and tap **Trust**.
4. Drag `SolapuriStreams-iOS.ipa` into Sideloadly and check that your device is selected.
5. Enter your Apple ID and click **Start**. Enter the password, and the code that Apple sends you.
6. Wait for **Done**. The app is now on your device, but it does not open yet.

## 3. Allow it on the iPhone or iPad

1. **Trust yourself:** **Settings > General > VPN & Device Management**, tap your Apple ID, then **Trust**.
2. **Developer Mode:** **Settings > Privacy & Security > Developer Mode**, switch it on and restart. After the restart, confirm with
   **Turn On**. This entry only appears after step 2 of this guide.
3. Open **Solapuri Streams** and [add your playlist](README.md#add-your-playlist).

## 4. Keep it running

- **By itself:** leave Sideloadly's automatic refresh on. It signs the app again before the 7 days are over, whenever your computer is on
  and finds the device by cable or in the same Wi-Fi.
- **By hand:** connect the device and repeat step 2 with the **same Apple ID**.

Do not delete the app in between: that deletes your playlists.

## Another way: AltStore Classic

[AltStore Classic](https://faq.altstore.io) puts a small store on your device, which signs the app again over Wi-Fi.

1. Install AltServer on the computer and AltStore on the device: follow the official guide for
   [Windows](https://faq.altstore.io/altstore-classic/how-to-install-altstore-windows) or
   [Mac](https://faq.altstore.io/altstore-classic/how-to-install-altstore-macos).
2. Do step 3 of this guide ("Allow it on the iPhone or iPad").
3. On the device, open the [Releases page](https://github.com/vallabhvv/solapuristreams/releases/latest) in Safari and download
   `SolapuriStreams-iOS.ipa`.
4. In AltStore, open **My Apps**, tap **+** and choose the file.

AltStore refreshes the app while AltServer runs on a computer in the same Wi-Fi.

## Update

Download the new `.ipa` and install it over the old app, with the same tool and the same Apple ID. Your playlists stay.

## Remove

Hold the app's icon and choose **Remove App**.

## Problems

| What you see | What to do |
| --- | --- |
| "Untrusted Developer" | Do step 3.1. |
| The app asks for Developer Mode | Do step 3.2. |
| "... is no longer available" or the app closes at once | The 7 days are over. Do step 4. |
| Sideloadly does not find the device | Use another cable or USB port, unlock the device and tap **Trust**. On Windows, check that iTunes is from Apple's website. |
| "Maximum App ID limit" | A free Apple ID can sign 10 different apps in 7 days. Wait, or use another Apple ID. |
| "Cannot activate more than 3 apps" | Remove one of the other apps that you installed this way. |

Sideloadly and AltStore are made by others and are not connected to this project. Both say that they send your Apple ID and password only to
Apple.

[All install guides](README.md)
