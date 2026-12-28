# Install guides

Pick your device. Every file comes from the [Releases page](https://github.com/vallabhvv/solapuristreams/releases/latest).

| Device | Guide | How hard | Time | App store |
| --- | --- | --- | --- | --- |
| Android phone or tablet | [Android, with pictures](android.md) | Easy | 3 minutes | |
| Android TV, Google TV, Fire TV | [Android TV, with pictures](android-tv.md) | Easy | 10 minutes | |
| Windows | [Windows](windows.md) | Easy | 2 minutes | |
| Mac | [Mac](macos.md) | Easy | 3 minutes | |
| iPhone, iPad | [iPhone and iPad](ios.md) | Medium, needs a computer | 15 minutes | |
| LG TV | [LG TV, with pictures](lg-tv.md) | Medium, needs a computer once | 15 minutes | **LG Content Store: coming soon** |
| Samsung TV | [Samsung TV, with pictures](samsung-tv.md) | Harder, needs a computer once | 45 minutes | **Samsung TV app store: coming soon** |
| Web browser | [Web player](web.md) | For people who run a web server | 5 minutes | |

The LG and Samsung apps are being reviewed by the stores. Once they are there, you can install them like any other TV app, without a
computer. Until then, use the guides.

## Add your playlist

Solapuri Streams starts empty. You need a playlist from your own provider, in one of these forms:

| Type | What your provider gives you | Works on |
| --- | --- | --- |
| **Xtream Codes** | A server address, a username and a password | Every app |
| **M3U link** | One long web address | Every app |
| **Stalker portal** | A portal address and a MAC address | Android, Android TV, iPhone, iPad, Windows, Mac |

- **Phone, tablet and TV:** the app asks for your playlist when you open it for the first time.
- **Windows, Mac and the computer layout of the web player:** open **Settings** and choose **+ Add Playlist**.

The first import can take a few minutes for a large playlist. The TV guide is loaded together with an Xtream Codes playlist.

## Check a download (optional)

The Releases page shows a SHA-256 code next to every file. To compare it on Windows, use PowerShell:

```powershell
Get-FileHash .\SolapuriStreams-Windows-Setup.exe
```

On a Mac or Linux, use `shasum -a 256 <file>`. If the codes differ, download the file again.

## Still stuck?

Open an [issue](https://github.com/vallabhvv/solapuristreams/issues) with your device, its version and the step that failed. Leave out
your playlist address, username and password.
