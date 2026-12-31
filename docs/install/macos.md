<p align="center"><a href="https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-Mac.dmg"><img src="../get-mac.webp" width="264" alt="Download for Mac"></a></p>

# Mac

**You need:** a Mac with Apple silicon (M1 or newer) and macOS 15 or newer. Check both in **Apple menu > About This Mac**. Macs with an
Intel processor are not supported.

## Install

1. Download [SolapuriStreams-Mac.dmg](https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-Mac.dmg) and
   open it.
2. Drag **Solapuri Streams** onto the **Applications** folder.
3. Open the app from Applications. macOS says it cannot check the app. Choose **Done**, not **Move to Bin**.

## Allow the app (once)

macOS blocks apps that are not registered with Apple through a paid developer account. You allow this one like this:

1. Open **System Settings > Privacy & Security**.
2. Scroll down to **Security**. Next to the message about Solapuri Streams, click **Open Anyway**.
3. Enter your Mac password and confirm with **Open Anyway**.

The button is there for about an hour after you tried to open the app. If it is gone, open the app again and go back. From now on the app
opens normally.

Then [add your playlist](README.md#add-your-playlist).

## Update

The app tells you when there is a new version. To look yourself: **Settings > About > Check for Updates**. Your playlists and settings
stay.

## Remove

1. Quit the app and drag it from Applications to the Bin.
2. To delete your playlists and settings too, choose **Go > Go to Folder** in Finder and delete this folder:

   ```
   ~/Library/Application Support/app.solapuristreams.player
   ```

## Problems

| What you see | What to do |
| --- | --- |
| "You can't use this version of the application with this version of macOS" | Your macOS is older than 15. Update it in **System Settings > General > Software Update**. |
| "Not supported on this Mac" | Your Mac has an Intel processor. Use the [web player](web.md) instead. |
| The app is "damaged and can't be opened" | The download is incomplete. Delete it, empty the Bin and download it again. |

Apple's own explanation: [Open a Mac app from an unknown developer](https://support.apple.com/guide/mac-help/mh40616/mac).

[All install guides](README.md)
