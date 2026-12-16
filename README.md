<div align="center">

<img src="assets/icon.svg" alt="DroidDeck Logo" width="140" height="140">

# DroidDeck
### A clean desktop control deck for your Android — over ADB, no root

[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-0a7cff?style=for-the-badge&logo=windows&logoColor=white)](#-getting-started)
[![Electron](https://img.shields.io/badge/Electron-33-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![scrcpy](https://img.shields.io/badge/Mirroring-scrcpy%205.1-30b36f?style=for-the-badge)](https://github.com/Genymobile/scrcpy)
[![ADB](https://img.shields.io/badge/Powered%20by-ADB-3DDC84?style=for-the-badge&logo=android&logoColor=white)](https://developer.android.com/tools/adb)
[![No Root](https://img.shields.io/badge/Root-Not%20required-e8923c?style=for-the-badge)](#-how-it-works)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge)](LICENSE)

**Manage users, apps and background services — and mirror & control your phone on your PC — from one modern dark interface.**

[Features](#-features) • [Getting Started](#-getting-started) • [Screen Mirroring](#%EF%B8%8F-screen-mirroring) • [How It Works](#-how-it-works) • [Build](#-build-an-installer)

</div>

---

## 📖 Overview

**DroidDeck** is an Electron desktop app that talks to your Android phone over **ADB** (Android Debug Bridge). It's especially handy on **realme / OPPO / Xiaomi** and other OEM phones where handy features — like the **multi-user switcher** — are hidden from the UI even though the Android framework still supports them.

Plug in your phone, enable USB debugging, and DroidDeck gives you a clean deck to:

- See everything about the device at a glance
- **Create, switch and remove user profiles** — even when the phone hides the menu
- Mirror and **control your phone live on your PC** (AirPlay-style)
- Disable or uninstall apps, and stop background services to free up memory

Everything runs **locally** with standard, non-root ADB commands. Nothing is sent anywhere.

<div align="center">
<img src="docs/device.jpg" alt="DroidDeck — Device dashboard" width="49%">
<img src="docs/mirror.jpg" alt="DroidDeck — Screen mirror" width="49%">
</div>

---

## ✨ Features

| | Feature | What it does |
|---|---|---|
| 📱 | **Device** | Brand, model, Android version, security patch, build, CPU, serial — at a glance |
| 🖥️ | **Mirror** | View **and control** your phone in a separate, resizable window. Pin it **always on top**, blank the phone screen while you work, keep it awake, pick quality, use on-screen **Back / Home / Recents / Volume / Power**, and **screenshot to PC** in one click |
| 👥 | **Users** | List, **create**, **switch** and **remove** profiles — unlock multi-user even where the OEM hid it. Supervised / Family Link profiles are detected and explained |
| 📦 | **Apps** | Browse every installed app with readable names, search & filter, and **disable / enable / uninstall** (critical system apps are protected) |
| ⚙️ | **Services** | See background services grouped by app and **force-stop** or **disable** them to optimise the device |
| 🌙 | **Modern UI** | Layered dark interface, live connection status, loading states, multi-device support |

---

## 🚀 Getting Started

### Requirements

- **Node.js 18+** and **npm**
- **Android platform-tools (`adb`)** — DroidDeck auto-detects it in common SDK / scoop / winget locations, or set the path in **Settings**
- On the phone: **Developer options → USB debugging** enabled

### Enable USB debugging on the phone

1. Open **Settings → About phone** and tap **Build number** 7 times to unlock **Developer options**.
2. In **Developer options**, turn on **USB debugging**.
3. Connect the phone by **USB cable** and tap **Allow** on the *"Allow USB debugging?"* prompt (tick *Always allow*).

### Run (development)

```bash
git clone https://github.com/AdiKhanOfficial/DroidDeck.git
cd DroidDeck

npm install        # install dependencies
npm run setup      # download the scrcpy mirroring engine into tools/scrcpy
npm start          # launch DroidDeck
```

> `npm run setup` fetches [scrcpy](https://github.com/Genymobile/scrcpy) (Apache-2.0) and is **not** committed to this repo. It runs automatically before `npm run dist` / `npm run pack` too.

---

## 🖥️ Screen Mirroring

The **Mirror** tab turns DroidDeck into a full phone-on-desktop experience, powered by a bundled copy of **scrcpy**.

- **Start mirroring** → your phone opens in its own window; drive it with mouse & keyboard.
- **Always on top** — keep the phone pinned above every other window.
- **Turn phone screen off** — blank the phone while you control it from the PC (privacy + battery).
- **Keep phone awake** — stop the phone sleeping while mirrored.
- **Start fullscreen** / **Mute audio** toggles.
- **Quality**: *Smooth* · *Balanced* · *Crisp* (resolution + bitrate presets).
- **Quick controls** that work with or without the mirror open: Back, Home, Recents, Volume ±, Power, and **Save screenshot to PC**.

Prefer your own scrcpy build? Point DroidDeck at it in **Settings → Screen mirror engine**.

---

## 🏗️ How It Works

```mermaid
flowchart LR
    subgraph PC["💻 Your PC — DroidDeck (Electron)"]
        UI["Dark UI<br/>Device · Mirror · Users · Apps · Services"]
        Main["Main process<br/>spawns adb / scrcpy"]
    end

    subgraph Bridge["🔌 USB + ADB"]
        ADB["adb<br/>pm · am · dumpsys · input · screencap"]
        SCRCPY["scrcpy<br/>H.264 stream + control"]
    end

    subgraph Phone["📱 Android device (no root)"]
        FW["Android framework"]
        Scr["Live screen + touch"]
    end

    UI --> Main
    Main -->|shell commands| ADB
    Main -->|mirror| SCRCPY
    ADB -->|USB debugging| FW
    SCRCPY -->|USB| Scr
    FW -.->|device info, users, apps, services| ADB
    Scr -.->|video stream| SCRCPY
```

DroidDeck shells out to `adb` with standard, non-root commands — e.g. `pm list users`, `am switch-user`, `pm list packages`, `pm disable-user`, `pm uninstall -k --user 0`, `dumpsys activity services`, `am force-stop`, `input keyevent`, `exec-out screencap`. Screen mirroring launches **scrcpy** as a separate process over the same ADB connection.

> 🛡️ **Safety first.** Critical system packages (SystemUI, launcher, telephony, Play services, input methods, etc.) are **protected** from disable/uninstall to avoid bootloops. Supervised / Family Link profiles that can't be switched over ADB are detected and explained instead of failing silently.

---

## 🔨 Build an Installer

```bash
npm run icon   # (re)generate app icon PNGs from assets/icon.svg
npm run dist   # build a Windows NSIS installer into dist/
```

`npm run dist` auto-runs `npm run setup` first and ships scrcpy as `extraResources`, so the installed app mirrors out of the box with **zero setup** for end users. Configure the `build` block in `package.json` for macOS / Linux targets.

---

## 📁 Project Structure

```
DroidDeck/
├── main.js              # Electron main — ADB/scrcpy resolution, IPC, process mgmt
├── preload.js           # Secure context bridge (contextIsolation)
├── renderer/            # UI
│   ├── index.html
│   ├── renderer.js      # Views, state, actions
│   ├── styles.css       # Layered dark theme
│   └── appnames.js      # Package → friendly app-name map
├── tools/
│   ├── fetch-scrcpy.js  # Downloads the scrcpy engine (npm run setup)
│   └── makeicon.js      # SVG → PNG icon generator
└── assets/              # App icon (svg/png)
```

---

## 🙌 Credits

- Screen mirroring by **[scrcpy](https://github.com/Genymobile/scrcpy)** © Genymobile — Apache-2.0.
- Device control via **[Android Debug Bridge](https://developer.android.com/tools/adb)**.

---

## 📝 License

Released under the [MIT License](LICENSE) © Adil Khan.

<div align="center">

**Made with ❤️ by [Adil Khan](https://github.com/AdiKhanOfficial)**

</div>
