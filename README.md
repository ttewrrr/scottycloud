# Minecraft Server Dashboard

A tiny web dashboard for a Linux box: start/stop your Minecraft server and watch
the console log live in your browser, plus send commands.

## 1. Requirements on the server

- **Node.js 18+**
- **Java** (whatever version your Minecraft version needs — 21 for modern
  versions, 17 for 1.18-1.20, etc.)

Check with:
```bash
node -v
java -version
```

If Node is missing on Debian/Ubuntu:
```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
```

## 2. Install

Copy this whole `mc-dashboard` folder onto your Linux server, then:

```bash
cd mc-dashboard
npm install
```

## 3. Put your server.jar in place

By default the app looks for `mc-dashboard/minecraft-server/server.jar`.
Either:

- Drop your `server.jar` into the `minecraft-server/` folder that's already
  there, **or**
- Point at an existing Minecraft server folder instead by setting `MC_DIR`
  when you start the app (see below) — that folder should contain
  `server.jar`, and is also where `world/`, `eula.txt`, etc. will live.

## 4. Run it

```bash
npm start
```

By default it listens on port **3000**. Open `http://<your-server-ip>:3000`
in a browser.

### Useful environment variables

| Variable      | Default                              | What it does                          |
|---------------|---------------------------------------|----------------------------------------|
| `PORT`        | `3000`                                | Port the dashboard itself listens on  |
| `MC_DIR`      | `./minecraft-server`                  | Folder containing `server.jar`        |
| `MC_JAR`      | `server.jar`                          | Jar filename                          |
| `MC_MIN_MEM`  | `1G`                                  | `-Xms` value                          |
| `MC_MAX_MEM`  | `2G`                                  | `-Xmx` value                          |
| `DASH_USER`   | *(unset)*                             | Username for basic auth (optional)    |
| `DASH_PASS`   | *(unset)*                             | Password for basic auth (optional)    |

Example, pointing at an existing server with 4GB RAM and a login prompt:
```bash
MC_DIR=/home/ubuntu/mcserver MC_MAX_MEM=4G DASH_USER=admin DASH_PASS=changeme npm start
```

## 5. First run

1. Open the dashboard in your browser.
2. If it's your first time, click **Accept EULA** (this writes `eula=true`
   into `eula.txt`, same as Mojang requires).
3. Click **Start Server**. You'll see the vanilla server log stream live.
4. Use the command box at the bottom to run console commands like
   `op YourName`, `whitelist add YourName`, `say hello`, etc.
5. Click **Stop Server** to shut it down gracefully (sends `stop`, same as
   typing it in the console).

## 6. Keep it running after you close your terminal

Use a process manager so the dashboard (and by extension your Minecraft
server) survives SSH disconnects and reboots. Easiest option, `pm2`:

```bash
sudo npm install -g pm2
pm2 start server.js --name mc-dashboard
pm2 save
pm2 startup   # follow the printed instructions to enable on boot
```

Or a `systemd` service if you prefer that route — happy to write one if you
want it.

## Security note

This dashboard can start/stop the server and run arbitrary console commands
— treat it like an admin panel. If it's reachable from the public internet:

- Set `DASH_USER` / `DASH_PASS` (basic auth) at minimum.
- Better: keep it off the public internet entirely — access it over SSH
  port-forwarding or a VPN (e.g. `ssh -L 3000:localhost:3000 user@yourserver`
  then browse to `http://localhost:3000` on your own machine), and/or lock
  the port down with your firewall (`ufw allow from <your-ip> to any port 3000`).

## Firewall

If you do want it reachable directly, open the port:
```bash
sudo ufw allow 3000/tcp
```
