# HomeKnob protocol, version 1

This document describes how HomeKnob devices ("knobs") talk to a HomeKnob server, for example the ioBroker
adapter `homeknob`. Firmware and server are developed against this document; the example messages in
`test/fixtures/` are the reference for both sides.

The protocol knows nothing about ioBroker. A server maps its own objects (states, entities) to HomeKnob
devices and keeps all knobs in sync. Any number of knobs can be connected to one server at the same time.

## 1. Basics

| Topic | Rule |
|---|---|
| Transport | WebSocket (RFC 6455), text frames, one JSON object per frame, UTF-8 |
| Roles | The server listens, knobs connect as clients |
| Port | 8099 by default (configurable in the server) |
| Path | `/homeknob` |
| Discovery | mDNS/DNS-SD service `_homeknob._tcp`, TXT records `v=1` (protocol version), `id=<server id>` |
| Fallback | Address entered by hand on the knob's setup page |
| Message type | Field `t` (string) in every message |
| Unknown fields | Must be ignored (forward compatible) |
| Unknown `t` | Must be ignored; the server may answer with `err` |
| Size | A message is at most 64 KiB; `layout` may be split into parts (see 4.3) |
| Encryption | None in version 1 (home network only); TLS (`wss://`) is a later option |

Messages from the knob to the server are written **K → S**, the other direction **S → K**.

## 2. Identifiers

| Name | Format | Example | Notes |
|---|---|---|---|
| Knob id | `hk-` + 12 lower-case hex digits of the Wi-Fi MAC | `hk-0123456789ab` | stable for the life of the device |
| Server id | free string, stable, unique in the network | `iobroker-1a2b3c4d-homeknob-0` | lets a knob find and prefer the server it is paired with |
| Room id | `r` + digits, given by the server | `r3` | stable as long as the room exists |
| Device id | `d` + digits, given by the server | `d17` | stable as long as the mapping exists |
| Property key | fixed names per device type (section 5) | `brightness` | |

The knob never sees ioBroker object ids. The server keeps its device and room ids stable across restarts,
so that a knob can keep the selected room.

## 3. Connection lifecycle

```
 knob                                   server
  │── hello ──────────────────────────────►│  who am I, key, known layout revision
  │◄────────────────────────────── welcome ─│  accepted / pairing / rejected, rights
  │◄─────────────────────────────── layout ─│  only if the revision changed
  │── watch ──────────────────────────────►│  what I am showing (room, favourites, …)
  │◄───────────────────────────────── snap ─│  all values of the watched devices
  │◄────────────────────────────────── upd ─│  changes, as they happen
  │── set ────────────────────────────────►│  command
  │◄────────────────────────────────── res ─│  result of the command
  │── ping ───────────────────────────────►│  every 20 s
  │◄───────────────────────────────── pong ─│
```

- A knob sends `hello` right after the WebSocket is open. The server closes connections that send nothing
  else first, or that send no `hello` within 10 s.
- In standby the knob closes the connection (radio off). After waking up it starts again with `hello`.
  Goal: current values on screen within about 1 s after waking.
- If no `pong` arrives within 10 s the knob reconnects (back-off 1, 2, 5, 10, 30 s). The server drops a
  knob after 60 s without any message.
- A newer connection with the same knob id replaces the older one.

- With several servers in the network (for example a test system) the knob prefers the one whose `id` in
  the mDNS TXT record is the server of its key. A paired knob does not start pairing with another server on
  its own: it goes on searching; the user may forget the key on the knob to pair anew.

## 4. Messages

### 4.1 `hello` (K → S)

```json
{"t": "hello", "v": 1, "knob": "hk-0123456789ab", "fw": "homeknob 0.1.0", "key": "3q2+7w…",
 "rev": "a41f09", "lang": "de"}
```

| Field | Meaning |
|---|---|
| `v` | highest protocol version the knob speaks |
| `knob` | knob id |
| `fw` | firmware name and version (shown in the server) |
| `key` | key from pairing; missing or empty before pairing |
| `rev` | revision of the layout the knob still has cached; missing if none |
| `lang` | language of the knob's interface (`de`, `en` …); the server may use it for names |

### 4.2 `welcome` (S → K)

```json
{"t": "welcome", "v": 1, "server": "iobroker-homeknob-0", "status": "ok", "name": "Knob Lounge",
 "write": true}
```

| `status` | Meaning | Knob does |
|---|---|---|
| `ok` | known knob, key valid | continues; expects `layout` if `rev` was outdated |
| `pair` | unknown knob or no key | shows the field `code` (6 digits) and waits for `paired` |
| `rejected` | blocked or wrong key | shows a hint; does not reconnect by itself until the user asks |

Further fields: `v` = protocol version the server uses (at most the knob's `v`), `name` = name of the knob
as set in the server, `write` = whether this knob may send commands (`false` = read only), `label` =
name of the server for display (optional, for example `ioBroker · homeknob.0`).

Pairing:

```json
{"t": "welcome", "v": 1, "server": "iobroker-homeknob-0", "status": "pair", "code": "482915"}
```

The server says in its admin page that a new knob waits. Once the user has typed the code from the knob there:

```json
{"t": "paired", "key": "3q2+7w…", "name": "Knob 2", "write": true}
```

The knob stores the key (NVS) and continues as after `welcome` with `ok`. Keys are random, at least 128 bit,
base64.

### 4.3 `layout` (S → K)

Sent after `welcome` if the knob's `rev` differs, and to all connected knobs whenever the layout changes.

```json
{"t": "layout", "rev": "b7c2e1",
 "rooms": [
   {"id": "r1", "name": "Lounge", "icon": "sofa"},
   {"id": "r2", "name": "Atelier", "icon": "desk"}
 ],
 "favorites": ["d17", "d20"],
 "devices": [
   {"id": "d17", "room": "r1", "type": "light", "name": "Ceiling",
    "props": {"on": {"w": true}, "brightness": {"w": true, "min": 0, "max": 100, "step": 1, "unit": "%"}}},
   {"id": "d18", "room": "r1", "type": "blind", "name": "Window",
    "props": {"position": {"w": true, "min": 0, "max": 100, "step": 5, "unit": "%"}, "stop": {"w": true}}},
   {"id": "d19", "room": "r2", "type": "thermostat", "name": "Radiator",
    "props": {"setpoint": {"w": true, "min": 5, "max": 30, "step": 0.5, "unit": "°C"},
              "actual": {"unit": "°C"}, "mode": {"w": true, "values": ["auto", "eco", "off"]}}},
   {"id": "d20", "room": null, "type": "scene", "name": "Good night", "props": {"trigger": {"w": true}}}
 ]}
```

- Order of `rooms` and `devices` is the display order. `favorites` is shared by all knobs.
- `room: null` = not in a room (scenes, global devices); shown under favourites or scenes.
- A property lists only what the knob needs: `w` (writable, default `false`), `min`, `max`, `step`,
  `unit`, `values` (allowed values of a text property), `travel` (seconds from `min` to `max`, only
  `position` and `brightness`). Values are not part of the layout.
- `travel`: devices with a travel time report intermediate values while they move. After a `set` the knob
  keeps showing the target until the device reports it (within one step or 2 %), a blind reports
  `moving: stop` after moving, or `travel` plus a reserve has passed; meanwhile it shows the reported
  actual value separately. Without `travel` the knob assumes 30 s for `position` and 3 s for `brightness`.
- `rev` changes whenever anything in the layout changes. The knob may cache the layout (PSRAM or flash).
- Large layouts may be split: `{"t": "layout", "rev": "…", "part": 1, "parts": 3, …}`; rooms and devices of
  all parts are joined; `favorites` comes with part 1.

### 4.4 `watch` (K → S)

The knob says what it shows; the server then sends values only for these devices.

```json
{"t": "watch", "room": "r1", "devices": ["d17", "d20"], "favorites": true}
```

| Field | Meaning |
|---|---|
| `room` | room on screen; all its devices are watched. Also reported to the server as the knob's room |
| `devices` | further single devices (for example on an overview page) |
| `favorites` | also watch all favourites |

Every `watch` replaces the previous one. The server answers with `snap`.

### 4.5 `snap` and `upd` (S → K)

```json
{"t": "snap", "vals": {"d17": {"on": true, "brightness": 60}, "d18": {"position": 100}}}
```

```json
{"t": "upd", "vals": {"d17": {"brightness": 42}}, "ack": true}
```

- `snap` contains all current values of the watched devices; `upd` only changes. Several changes may be
  bundled in one `upd` (the server collects up to 50 ms).
- `ack: false` marks a value that was requested but not yet confirmed by the device (for example while a
  blind is moving). The knob may show such values more dimly. Missing `ack` means `true`.
- A value of `null` means unknown (device unreachable).

### 4.6 `set` and `res`

```json
{"t": "set", "n": 41, "dev": "d17", "key": "brightness", "val": 42}
```

```json
{"t": "res", "n": 41, "ok": true}
```

```json
{"t": "res", "n": 42, "ok": false, "err": "readonly"}
```

- `n` is a number chosen by the knob, counting up per connection; `res` refers to it.
- `res` with `ok: true` means the server has passed the command on, not that the device has done it. The
  confirmed value arrives as `upd`.
- While the ring turns, a knob sends at most one `set` per property every 100 ms; the latest value wins.
- Momentary actions (`stop`, `trigger`) are sent with `val: true`.
- Error codes: `readonly` (knob or property not writable), `unknown` (no such device or property),
  `range` (value outside `min`/`max` or not in `values`), `failed` (server could not pass it on).

### 4.7 `show` (S → K)

Asks a knob to show a room or a device, for example from a script when the door bell rings.

```json
{"t": "show", "room": "r3", "wake": true}
```

- `room` or `dev` (device id). `wake: true` = wake the screen if it is in standby (the knob is then
  connected anyway only if it keeps the connection in standby; otherwise the message cannot arrive).
- Afterwards the user chooses freely again; the knob answers with a new `watch`.

### 4.8 `info` and `event` (K → S)

```json
{"t": "info", "battery": 78, "charging": false, "rssi": -61, "fw": "homeknob 0.1.0"}
```

```json
{"t": "event", "name": "button", "val": "double"}
```

- `info` is sent after `welcome` and when a value changes noticeably (battery in 5 % steps, rssi in 5 dB).
- `event` makes inputs of the knob available for scripts (names to be defined with the firmware).

### 4.9 `ping`, `pong`, `err`

```json
{"t": "ping"}
```

```json
{"t": "pong"}
```

```json
{"t": "err", "err": "badmsg", "msg": "missing field dev"}
```

`err` reports a message the server could not handle (`badmsg`, `notpaired`, `version`). It does not close
the connection, except after `version` (no common protocol version).

## 5. Device types

Values are normalised; converting to and from the server's own values (scaling, inverting, separate
states for target and actual value) is the server's job.

| Type | Property | Value | Notes |
|---|---|---|---|
| `light` | `on` | bool | |
| | `brightness` | number 0–100 (%) | optional |
| | `ct` | number (K) | optional, colour temperature |
| `switch` | `on` | bool | sockets, fans … |
| `blind` | `position` | number 0–100 (%), 0 = closed, 100 = open | |
| | `stop` | momentary | optional |
| | `tilt` | number 0–100 (%) | optional, later |
| | `moving` | text `up`, `down`, `stop` | optional, read only; the server may derive it from a "working" state |
| `thermostat` | `setpoint` | number (°C) | |
| | `actual` | number (°C) | read only |
| | `mode` | text from `values` | optional, for example `auto`, `eco`, `off` |
| | `humidity` | number 0–100 (%) | optional, read only |
| `scene` | `trigger` | momentary | |
| `sensor` | `temperature` | number (°C) | each property optional, read only |
| | `humidity` | number 0–100 (%) | |
| | `contact` | bool, `true` = open | windows, doors |
| | `motion` | bool | |
| | `co2` | number (ppm) | |
| | `voc` | number | volatile organic compounds, unit as given in `unit` |
| | `air_quality` | number 1–5 | 1 = excellent, 5 = poor |
| | `battery_low` | bool | |
| `energy` | `pv`, `load`, `grid`, `battery_power` | number (W) | `grid` > 0 = drawing from the grid |
| | `battery` | number 0–100 (%) | |
| | `energy_total` | number (kWh) | meter reading, read only |
| `gas` | `gas_total` | number | meter reading, `unit` is `m³` or `kWh`, read only |
| `water` | `water_total` | number | meter reading, `unit` is `l` or `m³`, read only |

New types and properties may be added in later versions; a knob ignores what it does not know.

## 6. Versioning

- `v` in `hello` and `welcome`. Additions that old partners can ignore (new fields, types, properties,
  messages) do not raise the version. Incompatible changes raise it; the server then answers an old knob
  with `err` `version`, the knob shows "please update".

## 7. Several knobs

- All knobs get the same layout and the same values; favourites are shared.
- The selected room belongs to the knob. The server only learns it (`watch.room`) and may change it on
  request of the user (`show`).
- Two knobs controlling the same device: the last command wins. The turning knob shows its own value at once
  and accepts values from the server again 1 s after the last turn; all others follow the `upd` messages.
