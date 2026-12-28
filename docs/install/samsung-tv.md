# Install on a Samsung TV

> [!NOTE]
> **Coming soon to the Samsung TV app store.** Samsung is reviewing the app. Then you install it with the remote, like any other app. **If
> you can wait, waiting is the easiest way.**

## Do I need a computer?

**To install the app: yes, once.** This is the longest of all our guides: about 45 minutes, most of it waiting. Ask someone who likes
computers. Afterwards the TV works without the computer.

**To watch without installing anything:** if someone you know runs the [web player](web.md), open its address in the **Internet** app of the
TV. It looks and works like the TV app, and needs no computer.

**You need:** a Samsung TV from 2018 or newer, a **Windows** computer (Mac and Linux: see the end), a free Samsung account, and both in the
**same Wi-Fi or network**.

## Step 1: install Samsung's program on the computer

1. Open [Samsung's download page](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html) and
   install **Tizen Studio** (the one with **IDE**). Do not change the folder.
2. At the end, a window called **Package Manager** opens. Click **Install** beside these three:
   - **Web CLI**
   - on the tab **Extension SDK**: **Samsung Certificate Extension**
   - on the tab **Extension SDK**: **TV Extensions** (the newest)
3. This takes a while. Have a coffee.

## Step 2: prepare the TV

First you need the **IP address of the computer**: on the computer, press the Windows key, type `cmd`, press Enter, type `ipconfig` and press
Enter. Write down the number beside **IPv4 Address**.

1. On the TV, open **Apps**, then **App Settings**.
2. Press **1 2 3 4 5** on the remote. *(No number keys? Use the numbers on the screen.)*

   <img src="steps/samsung-12345.webp" width="520" alt="On the TV in Apps, App Settings: press 1 2 3 4 5.">

3. A window opens. Switch **Developer mode** on, and type the IP address of the **computer**. Choose **OK**.

   <img src="steps/samsung-devmode.webp" width="520" alt="Developer mode: switch it on, type the IP address of the computer, choose OK.">

4. **Restart the TV:** hold the power button on the remote until the TV goes off and on again.
5. Now write down the **IP address of the TV**. You find it in the network settings of the TV, under **Network Status**.

## Step 3: two downloads and a double-click

1. Download both files. They must be in the **same folder**, for example Downloads:

   <a href="https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-Samsung-TV-unsigned.wgt"><img src="../get-samsung-tv.webp" width="264" alt="Download for Samsung TV"></a>

   and the helper: **[Install-on-Samsung-TV.cmd](https://github.com/vallabhvv/solapuristreams/releases/latest/download/Install-on-Samsung-TV.cmd)**

2. Double-click **Install-on-Samsung-TV.cmd**. If Windows warns you, choose **More info**, then **Run anyway**.
3. Type the IP address of the **TV** and press Enter.

The first time, the helper opens Samsung's **Certificate Manager**, because every Samsung TV wants its own certificate. You make it once:

<img src="steps/samsung-certificate.webp" width="640" alt="Certificate Manager: plus, Samsung, TV, new author certificate, new distributor certificate.">

1. Click **+**.
2. Click **Samsung**.
3. Click **TV**, then **Next**. As the name, type `MyTV`.
4. **Create a new author certificate:** type your name and a password, and sign in with your Samsung account. *Write the password down.*
5. **Create a new distributor certificate:** click **+** beside your TV. Then click **Finish**.

Go back to the helper and press a key. It does the rest:

<img src="steps/samsung-helper.webp" width="520" alt="The helper: connected, certificate MyTV, installed. READY.">

**Done!** The app starts on the TV. You can switch the computer off.

## Step 4: add your playlist (only once)

You need three things from your TV provider: the **server address**, your **username** and your **password**. Type them with the remote and
choose to add the playlist. If typing is difficult, ask someone to do it once: the app remembers it.

---

## If something goes wrong

| What you see | What to do |
| --- | --- |
| "The TV does not answer" | The helper shows four things to check. The most common one: in step 2, the IP address of the **computer** was wrong, or the TV was not restarted. |
| Your TV is not in the list when you click **+** in the certificate window | Type its number yourself. On the TV: **Menu > Support > Contact Samsung > Unique Device ID**. |
| "The TV refused the app" | The certificate is for another TV. Make a new distributor certificate (step 3, number 5). If an older Solapuri Streams is on the TV, delete it first. |
| Certificates cannot be made | In the Package Manager, update **Samsung Certificate Extension**. Versions before 2.0.73 no longer work. |
| "Wrong username or password" in the app | Check every letter of what your provider gave you. |

## Later

- **New version:** download the new app file into the same folder and double-click the helper again. Your playlist stays.
- **Keep your certificate and its password.** Without them, you have to delete the app before you can install a new version.
- **The app is in the Samsung store?** Delete this one, install it from the store, and add your playlist again.

<details>
<summary>For experts, Mac and Linux: the commands</summary>

Make the certificate profile `MyTV` in Certificate Manager first. Use full folder names without spaces. On Windows, the programs are
`C:\tizen-studio\tools\ide\bin\tizen.bat` and `C:\tizen-studio\tools\sdb.exe`; on a Mac or Linux, they are in the same folders of
`~/tizen-studio`, as `tizen` and `sdb`.

```
sdb connect <IP address of the TV>
sdb devices
tizen package -t wgt -s MyTV -o /tmp/signed -- /tmp/SolapuriStreams-Samsung-TV-unsigned.wgt
tizen install -n SolapuriStreams-Samsung-TV-unsigned.wgt -t <name of the TV> -- /tmp/signed
tizen run -p SlpStrms01.SolapuriStreams -t <name of the TV>
```

The name of the TV is in the last column of `sdb devices`. If the TV refuses the app, open **Device Manager**, right-click the TV and choose
**Permit to install applications**. Samsung's explanations:
[connect a TV](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html),
[certificates](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html).

</details>

The helper is a small, readable text file. You can look inside it with Notepad, or
[here](../../samsung-tv/Install-on-Samsung-TV.cmd).

[All install guides](README.md)
