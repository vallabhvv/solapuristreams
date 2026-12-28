# Install on Android TV, Google TV or Fire TV

It takes about 10 minutes. There are two ways:

- **[Way 1: only the TV](#way-1-only-the-tv).** You type one web address with the remote.
- **[Way 2: with a USB stick](#way-2-with-a-usb-stick).** No typing on the TV. Good if someone else prepares the stick.

**Is it the right TV?** This is for TVs and TV boxes with Android TV, Google TV or Fire TV: for example Sony, TCL, Xiaomi, and many
others. For LG see [LG TV](lg-tv.md), for Samsung see [Samsung TV](samsung-tv.md).

On the remote you only need the **arrows**, **OK** (the middle button), **Back** and **Home**.

## Way 1: only the TV

1. Press **Home**, open the app store of the TV and search for **Downloader**. Take the one by **AFTVnews**. It is free. Install it and
   open it.
2. If it asks to use your files, choose **Allow**.
3. Go to the address box, press **OK** and type:

   ```
   github.com/vallabhvv/solapuristreams/releases/latest
   ```

   Then choose **Go**. *Tip: with the Google TV app on your phone, you can type on the phone instead.*
4. Go down to **Assets** and choose **SolapuriStreams-Android-TV.apk**. Take the one with **TV** in its name.
5. When the download is finished, choose **Install**, and go on with [the marked buttons](#press-the-marked-buttons).

## Way 2: with a USB stick

**On a computer:**

1. Click this button and save the file on a USB stick:

   <a href="https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-Android-TV.apk"><img src="../get-android-tv.webp" width="264" alt="Download for Android TV"></a>

**On the TV:**

2. Press **Home**, open the app store of the TV, search for **File Manager +** and install it. It is free.
3. Put the USB stick in the TV and open **File Manager +**. Choose the USB stick.
4. Choose **SolapuriStreams-Android-TV.apk**, and go on with the marked buttons.

## Press the marked buttons

The pictures show File Manager +. With Downloader it looks almost the same, with the name **Downloader**.

**1.** Choose **Install**.

<img src="steps/tv-install.webp" width="430" alt="The file's details. Choose Install.">

**2.** The first time, the TV says that it is not allowed. Choose **Settings**.

<img src="steps/tv-settings.webp" width="430" alt="Your TV is not allowed to install unknown apps. Choose Settings.">

**3.** Find the name of the app you are using (**File Manager +** or **Downloader**) and switch it on. Then press **Back** on the remote.

<img src="steps/tv-switch.webp" width="330" alt="Install unknown apps. Switch on the app you are using.">

**4.** "Do you want to install this app?" Choose **Install**. *If you do not see this question, open the file again.*

<img src="steps/tv-install-again.webp" width="430" alt="Do you want to install this app? Choose Install.">

**5.** "App installed". Choose **Done**.

<img src="steps/tv-done.webp" width="430" alt="App installed. Choose Done.">

## Open the app

There is no "Open" button. Press **Home**, go to **Apps** and choose **Solapuri Streams**.

*Tip: hold **OK** on its icon and choose **Add to favorites** or **Move**, to put it in the first row.*

## Add your playlist (only once)

The app starts empty. You need three things from your TV provider. Write them down before you start:

1. the **server address** (it starts with `http`)
2. your **username**
3. your **password**

Go to a box and press **OK**: the keyboard opens. When a box is ready, choose the **arrow key** at the bottom right of the keyboard to go to
the next one. At the end, choose **Add playlist**.

This is the hardest part. If typing with the remote is difficult, ask someone in the family to do it once: the app remembers it.

---

## If something goes wrong

| What you see | What to do |
| --- | --- |
| The app looks like a phone app | You took the wrong file. Remove it and take **SolapuriStreams-Android-TV.apk**. |
| "App not installed" | The TV is full. Remove apps that you do not use and try again. |
| "Wrong username or password" | Check every letter. Capital letters count: `Demo` is not the same as `demo`. |
| You cannot find the switch of step 3 | Android TV, Google TV: **Settings > Apps > Security & Restrictions > Unknown sources**. Fire TV: **Settings > My Fire TV > Developer options > Install unknown apps**. |
| The app is not in the first row | Press **Home**, go to **Apps** and look at the end of the list. |

## Later

- **New version:** the app offers it when you open it. Choose **Update Now**. Your playlist stays. The first time, the TV asks you to allow it.
- **Remove it:** **Settings > Apps > Solapuri Streams > Uninstall**. This also deletes your playlist.

<details>
<summary>For experts: install from a computer with adb</summary>

Switch on **USB debugging** (or **ADB debugging**) in the TV's developer options, then:

```
adb connect <IP address of the TV>
adb install SolapuriStreams-Android-TV.apk
```

</details>

The app works with Android 7.0 or newer.

[All install guides](README.md)
