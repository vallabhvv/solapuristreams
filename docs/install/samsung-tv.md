<p align="center"><img src="../get-samsung-tv.webp" width="170" alt=""></p>

# Samsung TV

> [!NOTE]
> **Coming soon to the Samsung TV app store.** Samsung is reviewing the app. When it is there, you can install it with the remote, without
> a computer. Until then, use this guide.

Samsung only lets a TV run apps that are signed for exactly that TV. That is why you make your own free certificate first. You do this once.

**You need**

- a Samsung TV from 2018 or newer
- a Windows, Mac or Linux computer in the same network as the TV
- a free Samsung account

## 1. Install Samsung's tools

1. Install [Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html) with the
   IDE installer, and remember the folder you choose. This guide uses `C:\tizen-studio`.
2. When the **Package Manager** opens, install:
   - **Web CLI** (part of the Tizen SDK tools)
   - on the **Extension SDK** tab: **TV Extensions** (the newest) and **Samsung Certificate Extension**

## 2. Switch on Developer Mode on the TV

1. Find the IP address of your computer. On Windows, run `ipconfig` and look for **IPv4 Address**.
2. On the TV, open **Apps**, then **App Settings**.
3. Press **1 2 3 4 5** on the remote. If it has no number keys, use the on-screen number pad.
4. Switch **Developer mode** on, enter the IP address of your computer and choose **OK**.
5. Restart the TV: hold the power button until it starts again. **Develop Mode** now shows at the top of **Apps**.

## 3. Connect the TV

1. In Tizen Studio, open **Tools > Device Manager**.
2. Click **Remote Device Manager**, then **+**. Enter any name and the TV's IP address (you find it in the TV's network settings,
   under **Network Status**). Leave the port as it is and click **Add**.
3. Switch **Connection** on. If the TV asks, allow it.

## 4. Make your certificate

1. Open **Tools > Certificate Manager** and click **+**.
2. Choose **Samsung**, then **TV**, and give the profile the name `MyTV`.
3. Choose **Create a new author certificate**, fill in a name and a password, and sign in with your Samsung account.
4. Choose **Create a new distributor certificate**. Click **+** next to your connected TV, so that its ID (**DUID**) is filled in.
5. Click **Finish**. Back in **Device Manager**, right-click the TV and choose **Permit to install applications**.

Keep a copy of the author certificate and its password. You need them for updates.

## 5. Sign and install the app

1. Download
   [SolapuriStreams-Samsung-TV-unsigned.wgt](https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-Samsung-TV-unsigned.wgt)
   and put it in a folder without spaces in its name, for example `C:\tv`.
2. Open a command window and sign the file. Always write the full folder names:

   ```
   C:\tizen-studio\tools\ide\bin\tizen.bat package -t wgt -s MyTV -o C:\tv\signed -- C:\tv\SolapuriStreams-Samsung-TV-unsigned.wgt
   ```

   It is ready when you read **is created successfully**. The signed file has the same name and is in `C:\tv\signed`.
3. Look up the name of your TV. It is in the last column:

   ```
   C:\tizen-studio\tools\sdb.exe devices
   ```
4. Install and start the app. Put in the name of your TV instead of `UA55AU7000`:

   ```
   C:\tizen-studio\tools\ide\bin\tizen.bat install -n SolapuriStreams-Samsung-TV-unsigned.wgt -t UA55AU7000 -- C:\tv\signed
   C:\tizen-studio\tools\ide\bin\tizen.bat run -p SlpStrms01.SolapuriStreams -t UA55AU7000
   ```

On a Mac or Linux the commands are the same, with `tizen` instead of `tizen.bat` and `sdb` instead of `sdb.exe`.

**Solapuri Streams** is now with the TV's other apps. [Add your playlist](README.md#add-your-playlist).

## Update

Download the new file and repeat step 5 with the same certificate. Your playlists stay. With another certificate the TV refuses the update:
then remove the old app first.

## When the app is in the Samsung store

Install it from there. If the TV says that the app is already installed, remove this one first and add your playlist again.

## Remove

In **Apps > App Settings**, select **Solapuri Streams** and choose **Delete**.

## Problems

| What you see | What to do |
| --- | --- |
| The TV does not connect | Check the computer's IP address on the TV's Developer Mode screen. Restart the TV by holding the power button. Switch off a VPN on the computer. |
| The install fails with a certificate or signature error | The certificate does not belong to this TV. Make a new distributor certificate with the right DUID (step 4) and sign again. |
| The install stops without a message | Use folders without spaces, and full folder names. |
| "Author certificate not match" | The installed app was signed with another certificate. Remove it from the TV, then install again. |
| Certificates cannot be created | Update **Samsung Certificate Extension** in the Package Manager. Versions before 2.0.73 no longer work. |

Samsung's own explanations: [connect a TV](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html),
[certificates](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html).

[All install guides](README.md)
