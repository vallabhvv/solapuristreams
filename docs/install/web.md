<p align="center"><a href="https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-Web.zip"><img src="../get-web.webp" width="264" alt="Download the web player"></a></p>

# Web player

The web player is a website that you run yourself. It shows a TV, a computer or a phone layout, depending on the screen. It is only files:
it needs no database and no server program.

**You need:** any web server, or a computer with Python or Node.js to try it.

## Try it on your computer

1. Download [SolapuriStreams-Web.zip](https://github.com/vallabhvv/solapuristreams/releases/latest/download/SolapuriStreams-Web.zip) and
   unpack it. Opening `index.html` by double-clicking does not work: the files need a web server.
2. In the unpacked folder, run one of these:

   ```
   python -m http.server 8080
   ```
   ```
   npx serve -l 8080
   ```
3. Open <http://localhost:8080> and [add your playlist](README.md#add-your-playlist).

## Put it on a web server

Copy everything from the `.zip` into the folder of your website. An example for nginx:

```nginx
server {
    listen 80;
    server_name player.example.com;
    root /var/www/solapuri-streams;
    index index.html;
}
```

**Use the right address, http or https.** Browsers do not let an https page load plain http streams. If your provider only has http, open
the player through an http address. For providers with https, use https.

**The licence:** if you let others use your copy, they must be able to get its source code. The `.zip` already contains it, and the player
links to it in **Settings > About**. If you change the player, publish your changed source code instead.

## Choose a layout

The player picks one by itself. To choose, open **Settings**, or add `?layout=tv`, `?layout=pc` or `?layout=mobile` to the address.

## Update

Replace the files with those of the new version and reload the page. Playlists stay, because they are kept in each viewer's browser.

## Problems

| What you see | What to do |
| --- | --- |
| The page stays empty | It was opened as a file. Use a web server, as above. |
| The playlist cannot be loaded | Your provider may not allow websites. The apps for phone, computer and TV do not have this limit. |
| Channels do not play, but the list loads | Often the page is https and the channels are http. Open the player through an http address. |

[All install guides](README.md)
