<p align="center"><img src="../get-lg-tv.webp" width="170" alt=""></p>

# LG TV

> [!NOTE]
> **Coming soon to the LG Content Store.** LG is reviewing the app. When it is there, you can install it with the remote, without a
> computer. Until then, use this guide.

**You need**

- an LG TV from 2023 or newer (webOS 23 or newer)
- a computer in the same network as the TV
- a free LG developer account

**Good to know before you start:** apps installed this way only stay while the TV's Developer Mode is on. Its time is limited, and you
extend it with one button (see [Keep it running](#4-keep-it-running)).

## 1. Switch on Developer Mode

1. On the computer, open [webostv.developer.lge.com](https://webostv.developer.lge.com), click **Sign In** and create a free account.
2. On the TV, open the LG Content Store, search for **Developer Mode** and install it.
3. Open the Developer Mode app and sign in with your LG developer account.
4. Switch **Dev Mode Status** on. The TV restarts.
5. Open the Developer Mode app again and switch **Key Server** on. Leave the app open. You need two things from this screen: the **IP
   address** and the **passphrase** (6 characters).

## 2. Download the app

On the computer, download
[SolapuriStreams-LG-TV.ipk](https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-LG-TV.ipk).

## 3. Install it

### With Dev Manager (easiest, no typing of commands)

1. Install [Dev Manager for webOS](https://github.com/webosbrew/dev-manager-desktop/releases/latest). On Windows, take the file that ends
   with `x64_en-US.msi`; on a Mac, the one that ends with `universal.dmg`.
2. Open it and add your TV: choose Developer Mode, then enter the TV's IP address and the passphrase.
3. Open **Apps**, click **Install** and choose `SolapuriStreams-LG-TV.ipk`.

### With LG's own tools

1. Install [Node.js](https://nodejs.org) (LG recommends version 16), then LG's tools:

   ```
   npm install -g @webos-tools/cli
   ```
2. Add the TV. Put in your TV's IP address:

   ```
   ares-setup-device --add tv -i "host=192.168.1.20" -i "port=9922" -i "username=prisoner"
   ```
3. Get the key. Enter the passphrase from the TV when it asks; capital letters matter:

   ```
   ares-novacom --device tv --getkey
   ```
4. Install and start the app:

   ```
   ares-install --device tv SolapuriStreams-LG-TV.ipk
   ares-launch --device tv app.solapuristreams.player
   ```

**Solapuri Streams** is now with the TV's other apps. [Add your playlist](README.md#add-your-playlist).

## 4. Keep it running

Open the Developer Mode app now and then. **Remain Session** shows the time that is left, and **EXTEND** starts it again. If the time runs
out, the TV removes the app at its next restart, together with your playlists. You then start again at step 1.4.

The TV also ends Developer Mode when it restarts 10 times without a network.

## Update

Download the new file and repeat step 3. Your playlists stay.

## When the app is in the LG Content Store

The store version is a separate app. Install it, add your playlist there, then remove this one. You no longer need Developer Mode.

## Remove

Hold **OK** on the app's icon and choose to delete it, or run `ares-install --device tv --remove app.solapuristreams.player`.

## Problems

| What you see | What to do |
| --- | --- |
| The computer cannot connect to the TV | Check the IP address, that both are in the same network, and that **Dev Mode Status** and **Key Server** are on. A VPN on the computer can also block it. |
| "Authentication failed" or a wrong key | Switch **Key Server** off and on, and get the key again with the new passphrase. |
| The TV's IP address has changed | Remove the TV with `ares-setup-device --remove tv` and add it again. |

LG's own explanation: [App testing with the Developer Mode app](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app).
Dev Manager is made by others and is not connected to this project.

[All install guides](README.md)
