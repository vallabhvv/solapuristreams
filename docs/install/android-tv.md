<p align="center"><img src="../get-android-tv.webp" width="170" alt=""></p>

# Android TV, Google TV and Fire TV

**You need:** a TV or TV box with Android 7.0 or newer. LG and Samsung TVs do not run Android: see [LG TV](lg-tv.md) and
[Samsung TV](samsung-tv.md).

## Way 1: straight on the TV (easiest)

1. Open the TV's app store and install **Downloader** (by AFTVnews). It is free.
2. Allow it to install apps:
   - **Android TV and Google TV:** **Settings > Apps > Security & restrictions > Unknown sources**, then switch on **Downloader**.
   - **Fire TV:** **Settings > My Fire TV > Developer options > Install unknown apps**, then switch on **Downloader**.

   The names differ a little between brands. If you do not find them, continue: the TV asks at step 5.
3. Open Downloader and type this address:

   ```
   github.com/vallabhvv/solapuristreams/releases/latest
   ```
4. Under **Assets**, choose **SolapuriStreams-Android-TV.apk**.
5. When the download is ready, choose **Install**.
6. Open **Solapuri Streams** from your apps and [add your playlist](README.md#add-your-playlist).

## Way 2: with a USB stick

1. On a computer, download
   [SolapuriStreams-Android-TV.apk](https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-Android-TV.apk)
   and copy it to a USB stick.
2. Put the stick in the TV and open it with a file manager app from the TV's app store.
3. Open the file and choose **Install**. Allow the file manager to install apps when the TV asks.

## Way 3: from a computer with adb

Switch on **USB debugging** (or **ADB debugging**) in the TV's developer options, then:

```
adb connect <IP address of the TV>
adb install SolapuriStreams-Android-TV.apk
```

## Update

The app offers new versions when you open it. To look yourself: **Settings > About > Check for updates**. Your playlists and settings stay.

## Remove

**Settings > Apps > Solapuri Streams > Uninstall**. This also deletes its playlists and settings.

## Problems

| What you see | What to do |
| --- | --- |
| The app opens in phone style | You installed the phone file. Remove it and install **SolapuriStreams-Android-TV.apk**. |
| Typing is slow with the remote | Use the Google TV app on your phone as a keyboard. In the form, the arrow key of the on-screen keyboard jumps to the next field. |
| "App not installed" | The TV is out of storage. Remove apps you do not use and try again. |

[All install guides](README.md)
