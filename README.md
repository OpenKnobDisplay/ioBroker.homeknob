![Logo](admin/homeknob.png)
# ioBroker.homeknob

[![NPM version](https://img.shields.io/npm/v/iobroker.homeknob.svg)](https://www.npmjs.com/package/iobroker.homeknob)
[![Downloads](https://img.shields.io/npm/dm/iobroker.homeknob.svg)](https://www.npmjs.com/package/iobroker.homeknob)

[![NPM](https://nodei.co/npm/iobroker.homeknob.png?downloads=true)](https://nodei.co/npm/iobroker.homeknob/)

**Tests:** ![Test and Release](https://github.com/OpenKnobDisplay/ioBroker.homeknob/workflows/Test%20and%20Release/badge.svg)

## homeknob adapter for ioBroker

Connects [HomeKnob](https://github.com/OpenKnobDisplay/HomeKnob) rotary displays (round touch display with a
rotary ring, running the HomeKnob firmware) to ioBroker and maps ioBroker states to HomeKnob devices such as
lights, blinds, thermostats, scenes and sensors.

> **Status: early version.** Adapter and [firmware](https://openknobdisplay.github.io/HomeKnob/) (installs from the
> browser) work together; please report problems as an issue.

### How it works

- The adapter runs a WebSocket server (default port 8099, path `/homeknob`) and announces it in the network
  (mDNS `_homeknob._tcp`), so the knobs find it on their own. Protocol: [doc/protocol.md](doc/protocol.md).
- Any number of knobs connect. All show the same rooms, devices and favourites and stay in sync; each knob
  chooses its room, scripts can switch it.
- A new knob shows a six-digit code; type it in the settings (tab Knobs) to pair it.

### Installation

The adapter is not in the ioBroker repositories yet, but it is on [npm](https://www.npmjs.com/package/iobroker.homeknob).
Install it on the ioBroker host:

```bash
cd /opt/iobroker
iobroker url iobroker.homeknob@latest
```

Then add an instance in admin. The same command installs updates.

### Setup

The settings guide you: Start → Import (from yahka, if installed) → Rooms → Devices → Knobs. The tab Network usually needs no change.
Add a device from any ioBroker object: the adapter suggests type, room and states, you check them.

**Documentation:** [settings, device types and properties](doc/settings.md) ·
[auf Deutsch](doc/de/settings.md)

### Messages for scripts and AI agents

`sendTo('homeknob.0', 'help', {}, answer => log(answer.help))` describes all messages and states of the adapter.
admin shows in the tab "Usage" of a state which HomeKnob device uses it, and warns before such a state is deleted.

**Development:** [DEVELOPMENT.md](DEVELOPMENT.md)

## Changelog
<!--
	Placeholder for the next version (at the beginning of the line):
	### **WORK IN PROGRESS**
-->

### 0.0.14 (2026-12-26)
* (timo-g) the device list in the settings can be grouped by type and sorted by name; the order on the knobs stays
* (timo-g) knobs that are not connected can be deleted in the tab Knobs, or with the message `deleteKnob`

### 0.0.13 (2026-12-23)
* (timo-g) the settings show a preview of the selected device as the knob displays it, with the current values
* (timo-g) the tab "Knobs" replaces "Test": all knobs with connection, room, battery, Wi-Fi and firmware, updated live; a new knob shows up there and is connected with its code
* (timo-g) settings: readable texts, less text above the device list, the tab Network moved to the end; the checkbox of the selected device is visible
* (timo-g) scenes of the scenes adapter are recognised when adding a device
* (timo-g) the adapter always announces itself in the network; without that the knobs could not find it, so the option is gone
* (timo-g) fixed: with a certain address instead of "all" in the tab Network the adapter could crash when announcing itself
* (timo-g) the message `status` answers with an object instead of HTML

### 0.0.10 (2026-12-22)
* (timo-g) the firmware for the knob installs from the browser: [web flasher](https://openknobdisplay.github.io/HomeKnob/)
* (timo-g) versions are published on npm by the release workflow (trusted publishing)

### 0.0.9 (2026-12-22)
* (timo-g) settings in all eleven languages of ioBroker; nine of them were mostly English, partly with outdated texts
* (timo-g) the device list no longer says "not on the knobs" for a favourite without a room
* (timo-g) admin shows which HomeKnob device uses a state and warns before it is deleted (message `getStateUsages`)
* (timo-g) the message `help` describes all messages of the adapter for scripts and AI agents
* (timo-g) the instance turns yellow or red when it stops, it no longer stays green

### 0.0.8 (2026-12-22)
* (timo-g) the settings work right after an update: admin no longer keeps using the old device page until it is reloaded
* (timo-g) the field "Unit of the state" shows the unit found in the ioBroker object and says if there is none
* (timo-g) the repository moved to the GitHub organization OpenKnobDisplay

### 0.0.7 (2026-12-22)
* (timo-g) rooms created in ioBroker appear in the room lists of the settings without reloading the admin page
* (timo-g) meters: electricity (power and reading), gas (m³ or kWh) and water (l or m³)
* (timo-g) measured values are converted from the unit of the state (W/kW, Wh/kWh, l/m³, °C/°F); the unit comes from the ioBroker object or from the settings
* (timo-g) admin 8.3.5 or newer is required (the device page needs its libraries)

### 0.0.6 (2026-12-21)
* (timo-g) travel time for blinds and dimmers: the knob keeps the target while the device moves and shows the actual value separately
* (timo-g) blinds: optional "working" state; the adapter derives the direction from it and the last command
* (timo-g) the knob shows which ioBroker instance it is connected to

### 0.0.5 (2026-12-21)
* (timo-g) the server id is unique per ioBroker installation, so knobs find their own adapter when a test system runs in the same network
* (timo-g) every version tag gets a GitHub release with the installable package

### 0.0.4 (2026-12-21)
* (timo-g) pairing only with the code shown on the knob (typed in the tab Test or written to `knobs.<id>.approve`)
* (timo-g) devices without a room are marked: the knobs do not show them
* (timo-g) the instance is green as soon as the server waits for knobs; `knobs.<id>.online` tells whether a knob is connected
* (timo-g) the first tab is called Start

### 0.0.3 (2026-12-21)
* (timo-g) devices: list on the left, the properties of the selected device on the right
* (timo-g) scripts can show a room by its name, the ids are no longer shown in the settings

### 0.0.2 (2026-12-21)
* (timo-g) initial release: WebSocket server, pairing, per-knob states, protocol version 1
* (timo-g) mapping of states to devices with conversions, import from yahka
* (timo-g) guided settings: welcome, import with result, rooms from ioBroker rooms with icons, devices with suggested properties, network, connection test with pairing
* (timo-g) announced in the network (mDNS), knobs find the adapter on their own
* (timo-g) logo and documentation (doc/settings.md, German doc/de/settings.md)

## License

Copyright (c) 2026 timo-g <github@timoguddat.de>

Licensed under the Apache License, Version 2.0. The full text is in the file [LICENSE](LICENSE).
