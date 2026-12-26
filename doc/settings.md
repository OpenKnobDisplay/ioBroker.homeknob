# HomeKnob adapter – settings

German: [doc/de/settings.md](de/settings.md)

HomeKnob is a round smart-home remote with a rotary ring and a touch display. This adapter decides which
rooms and devices the knobs show and turns a turn of the ring into a command for an ioBroker state. Any
number of knobs can connect; they show the same devices and favourites, and each one chooses its room.

## Setup

The tabs of the settings follow these steps. Save after each step.

1. **Start** – a short introduction and a link to this page.
2. **Import** (only if yahka is installed) – takes over the devices of a yahka instance: type, name, room and
   the states of their properties. "Replace all devices" first asks for confirmation. The result is shown
   below the button; save to keep the devices.
3. **Rooms** – the rooms on the knob, in this order (swipe left and right on the knob). Pick an ioBroker room
   (`enum.rooms`), optionally give it another name for the knob, and choose an icon. Rooms that a device
   uses are added automatically when the settings are saved.
4. **Devices** – the list on the left, the selected device on the right. Choose an ioBroker device, channel or state and press **Add device**, or add an empty device with **+**. The adapter looks at
   the states below it and suggests type, name, room and properties (see "How devices are recognised").
   Then open the device and check it. Each device shows only the properties of its type.
   Every device needs a **room**: the knobs show a device without a room only if it is a favourite. Such
   devices are marked in the list and in the tab Knobs.
   **By type** and **A–Z** above the list group and sort it, alone or together. This only changes the view: the
   order on the knobs is that of the list without them, and only then the arrows can change it.
5. **Knobs** – all knobs with their state: connected or not, room on the screen, battery, Wi-Fi, firmware. The page
   updates itself. Switch a new knob on: it appears at the top and shows a six-digit code on its screen. Type this
   code in and press **Connect**. Only the knob with this code is paired; it gets its own key and shows your rooms.
   A knob you no longer use can be deleted with the bin while it is not connected. If it connects again, it has to
   be paired anew.
6. **Network** – address and port of the server (default all addresses, port 8099); usually nothing to change.
   The knobs find the adapter on their own (mDNS service `_homeknob._tcp`). For that, knobs and ioBroker have to
   be in the same network; in Docker the container needs the network mode "host".

Nothing is written to your devices until a paired knob sends a command.

## Device types

| Type | For | Properties |
|---|---|---|
| `light` | lamp, dimmable or not | `on`, `brightness`, `ct` |
| `switch` | socket, anything switched on and off | `on` |
| `blind` | blind, shutter, awning | `position`, `stop`, `tilt`, `moving` |
| `thermostat` | heating or cooling | `setpoint`, `actual`, `mode`, `humidity` |
| `scene` | scene or script | `trigger` |
| `sensor` | temperature, contacts, motion, air | `temperature`, `humidity`, `contact`, `motion`, `co2`, `voc`, `air_quality`, `battery_low` |
| `energy` | electricity: normal meter, also solar, grid, storage | `load`, `energy_total`, `pv`, `grid`, `battery_power`, `battery` |
| `gas` | gas meter | `gas_total` |
| `water` | water meter | `water_total` |

A device needs at least one property with a state. Empty properties are not used.

## Scenes

A device of type `scene` has one property, `trigger`: a tap on the knob writes `true` to its state.

- **ioBroker scenes adapter:** create the scene there, then choose its state `scene.0.<name>` in the tab Devices
  and press **Add device**. A scene with values for "off" (a group) fits better as type `switch`.
- **Script:** create a boolean state, choose it as `trigger` and react to `true` in the script (any write, not only
  a change), or set it back to `false` at the end.
- **Scenes of another smart-home app:** they are not visible to ioBroker. If the app can start automations with a
  switch, create a boolean state in ioBroker, bring it into the app as a switch (for example with yahka) and
  let its automation "switch turned on" start the scene and turn the switch off again. Use this state as `trigger`.

## Properties

| Property | Value on the knob | Knob can change it | Notes |
|---|---|---|---|
| `on` | on/off | yes | Dimmer without an on/off state: choose its level and the conversion "On/off from level". |
| `brightness` | 0–100 % | yes | Other ranges with "Scale range", e.g. `0..255` or `0..1`. |
| `ct` | Kelvin | yes | Colour temperature. |
| `position` | 0 = closed, 100 = open | yes | Device counts the other way round: "Invert". |
| `stop` | – | yes (button) | State that stops the blind; `true` is written. |
| `tilt` | 0–100 % | yes | Slat angle. |
| `moving` | `up`, `down`, `stop` | no | Numbers via a value table, e.g. `0=stop;1=up;2=down`. |
| `setpoint` | °C | yes | Default range 5–30 °C, step 0.5. |
| `actual` | °C | no | Measured room temperature of a thermostat. |
| `mode` | text | yes | For example `auto`, `manual`, `eco`. |
| `humidity` | % | no | |
| `trigger` | – | yes (button) | Starts the scene; `true` is written. |
| `temperature` | °C | no | |
| `contact` | `true` = open | no | Contact reporting `true` = closed: "Invert on/off". |
| `motion` | `true` = motion | no | |
| `co2` | ppm | no | |
| `voc` | number | no | |
| `air_quality` | 1 (good) – 5 (bad) | no | |
| `battery_low` | `true` = replace | no | |
| `pv`, `load` | W | no | Solar power, consumption. |
| `grid` | W | no | + import, − export. |
| `battery_power` | W | no | + charging, − discharging. |
| `battery` | % | no | Storage level. |
| `energy_total` | kWh | no | Meter reading; Wh and MWh are converted. |
| `gas_total` | m³ or kWh | no | Meter reading in the unit your state delivers; m³ and kWh are not converted into each other. |
| `water_total` | l or m³ | no | Meter reading, converted as needed. |

Measured values are converted from the unit of the ioBroker object (W/kW, Wh/kWh, l/m³, °C/°F). If it is
missing or wrong there, change **Unit of the state**: the field shows the unit of the object, and below it whether
it was found there.

### Fields of a property

- **State** – read, and written for commands.
- **State for commands (optional)** – if commands go to another state, for example `SET_POINT_TEMPERATURE`
  while `ACTUAL_TEMPERATURE` is read, or a target and a current position.
- **Conversion** and **Parameter**:

  | Conversion | Parameter | Example |
  |---|---|---|
  | No conversion | – | |
  | Invert (max − value) | maximum, default 100 | blind with 100 = closed |
  | Scale range to 0–100 | range of the state | `0..255`, `0..1` |
  | Value table | `state=knob;…` | `0=stop;1=up;2=down` |
  | On/off from level | level when switching on, if no earlier level is known | dimmer with one level state |
  | Invert on/off | – | contact with `true` = closed |

- In **expert mode** also: **Only confirmed values** (show only values with `ack = true`, for example while a
  blind is moving), **Min**, **Max**, **Step** and **Unit** (instead of the defaults of the property).

## How devices are recognised

"Add device" looks at the states below the chosen object (for a single state: also at its neighbours):

1. **Roles** first: `switch.light`, `level.dimmer`, `level.blind`, `button.stop`, `level.temperature`,
   `value.temperature`, `value.humidity`, `sensor.window`, `sensor.motion`, `value.co2`, `indicator.lowbat`, …
2. Then **well-known names**: `STATE`, `LEVEL`, `STOP`, `LEVEL_2`, `SET_POINT_TEMPERATURE`,
   `ACTUAL_TEMPERATURE`, `HUMIDITY`, `MOTION`, `LOW_BAT`, …
3. Type: a position makes a blind, a target temperature a thermostat, a brightness a light, a writable
   on/off a switch (a light if the name says so), otherwise a sensor.
4. Percentages with another maximum (0–1, 0–255) get "Scale range". A dimmer without an on/off state gets
   "On/off from level".
5. The room comes from the ioBroker room of the object or its first state.

Everything can be changed afterwards.

## Knobs and states

| State | Meaning |
|---|---|
| `info.connection` | the server waits for knobs (whether a knob is connected: `knobs.<id>.online`) |
| `knobs.<id>.online` | knob connected |
| `knobs.<id>.room` | room shown on the knob; write a room name (or its ioBroker room) to show that room |
| `knobs.all.room` | write a room name to show it on all knobs |
| `knobs.<id>.battery`, `.charging`, `.rssi`, `.firmware` | reported by the knob |
| `knobs.<id>.pairingCode`, `.approve` | pairing: write the code shown on the knob to `.approve` (or use the tab Knobs) |
| `knobs.<id>.events.*` | inputs of the knob, for scripts |

## For scripts

```js
// devices of yahka, as the tab Import does it (returns the new settings, does not save them)
sendTo('homeknob.0', 'importYahka', { instance: 'yahka.0' }, r => log(r.result));
// a suggestion for an object
sendTo('homeknob.0', 'addDevice', { obj: 'hm-rpc.0.ABC123.4' }, r => log(r.result));
```

The protocol between knob and adapter: [protocol.md](protocol.md).
