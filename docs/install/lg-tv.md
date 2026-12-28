# Install on an LG TV

> [!NOTE]
> **Coming soon to the LG Content Store.** LG is reviewing the app. Then you install it with the remote, like any other app. **If you can
> wait, waiting is the easiest way.**

## Do I need a computer?

**To install the app: yes, once, for about 15 minutes.** LG does not let the TV install apps from outside its own store by itself. Someone
in the family can do it with their laptop. Afterwards the TV works without the computer.

**To watch without installing anything:** if someone you know runs the [web player](web.md), open its address in the **web browser of the
TV**. It looks and works like the TV app, and needs no computer.

**You need:** an LG TV from 2023 or newer, a computer (Windows or Mac), and both in the **same Wi-Fi or network**.

## Step 1: make a free LG account

On the computer or your phone, open [webostv.developer.lge.com](https://webostv.developer.lge.com), choose **Sign In**, and make a new
account. Write down the e-mail address and the password: you need them on the TV.

## Step 2: prepare the TV

1. Press **Home** on the remote and open **Apps**.
2. Search for **Developer Mode**. Install it and open it.
3. Sign in with the account from step 1.
4. Switch **Dev Mode Status** on. **The TV restarts.** That is normal.
5. Open **Developer Mode** again and switch **Key Server** on.
6. Write down the **IP Address** and the **Passphrase**. Capital and small letters matter.

<img src="steps/lg-devmode.webp" width="520" alt="Developer Mode on the TV: Dev Mode Status on, Key Server on. Write down the IP address and the passphrase.">

Leave this screen open on the TV.

## Step 3: two downloads on the computer

1. The app:

   <a href="https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-LG-TV.ipk"><img src="../get-lg-tv.webp" width="180" alt="Download for LG TV"></a>

2. The free helper program **Dev Manager**: open
   [this page](https://github.com/webosbrew/dev-manager-desktop/releases/latest), look under **Assets**, and take
   - for **Windows** the file that ends with `x64_en-US.msi`
   - for a **Mac** the file that ends with `universal.dmg`

   Install it and open it.

## Step 4: connect the computer to the TV

In Dev Manager, choose **Add Device**. Fill in what you wrote down. Leave everything else as it is.

<img src="steps/lg-connect.webp" width="520" alt="Dev Manager: fill in the IP address and the passphrase of the TV, then click Add.">

## Step 5: install the app

Click **Apps**, then **Install**, and choose **SolapuriStreams-LG-TV.ipk** in your downloads.

<img src="steps/lg-install.webp" width="520" alt="Dev Manager: click Apps, then Install, then choose the file.">

**Done!** On the TV, press **Home** and open **Solapuri Streams**. You can switch the computer off.

## Step 6: add your playlist (only once)

You need three things from your TV provider: the **server address**, your **username** and your **password**. Type them with the remote and
choose to add the playlist. If typing is difficult, ask someone to do it once: the app remembers it.

## Every month: press EXTEND

LG gives the Developer Mode a limited time. **When the time is over, the TV deletes the app and your playlist.** So, about once a month:

1. On the TV, open **Developer Mode**.
2. Choose **EXTEND**.

<img src="steps/lg-extend.webp" width="520" alt="Developer Mode on the TV: choose EXTEND beside Remain Session.">

*Tip: put a reminder in your phone, every 4 weeks: "LG TV: press EXTEND".* When the app is in the LG store, this is no longer needed.

---

## If something goes wrong

| What you see | What to do |
| --- | --- |
| Dev Manager cannot find the TV | Is the TV on? Is the Developer Mode app open? Are the TV and the computer in the same Wi-Fi? Check every number of the IP address. |
| The passphrase is wrong | It is `A1b2C3`, not `a1b2c3`: capital letters matter. Switch **Key Server** off and on, and use the new one. |
| The app has disappeared from the TV | The time was over. Start again at step 2, number 4. Next time, press **EXTEND** earlier. |
| "Wrong username or password" in the app | Check every letter of what your provider gave you. |

## Later

- **New version:** download the new file and do step 5 again. Your playlist stays.
- **The app is in the LG store?** Install it from there, add your playlist, and delete this one.

<details>
<summary>For experts: LG's own commands instead of Dev Manager</summary>

With [Node.js](https://nodejs.org) (LG recommends version 16):

```
npm install -g @webos-tools/cli
ares-setup-device --add tv -i "host=192.168.1.20" -i "port=9922" -i "username=prisoner"
ares-novacom --device tv --getkey
ares-install --device tv SolapuriStreams-LG-TV.ipk
ares-launch --device tv app.solapuristreams.player
```

The third command asks for the passphrase. To remove the app: `ares-install --device tv --remove app.solapuristreams.player`.
LG's explanation: [App testing with the Developer Mode app](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app).

</details>

Dev Manager is made by others and is not connected to this project.

[All install guides](README.md)
