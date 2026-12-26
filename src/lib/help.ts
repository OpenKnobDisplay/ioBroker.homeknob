/**
 * The answer to the message `help`: what the adapter does and which messages it answers, for AI agents and
 * authors of scripts.
 */

/** The commands `onMessage` answers; `write` = it changes something */
export const COMMANDS: { command: string; write: boolean }[] = [
	{ command: 'help', write: false },
	{ command: 'status', write: false },
	{ command: 'getStateUsages', write: false },
	{ command: 'approve', write: true },
	{ command: 'deleteKnob', write: true },
	{ command: 'addDevice', write: false },
	{ command: 'importYahka', write: false },
];

export const HELP = `ioBroker.homeknob: connects HomeKnob remotes (round touch display with a rotary ring, "knobs")
to ioBroker. The settings of the instance say which rooms and devices the knobs show and which states belong to them.
An agent can see which knobs are connected, show a room on a knob and confirm the pairing of a new knob.
To switch a device, write its own states: this adapter only shows them on the knobs.

Commands (sendTo homeknob.0):
- help {}: this text; answer {help, commands}
- status {}: {listening, announced, port, devices, rooms, withoutRoom, warnings, knobs: [{id, name, state, room,
  battery, charging, rssi, firmware, since}]}; state = online, offline, pairing (waits for its code) or blocked
- getStateUsages {ids?: string[], lang?}: where the settings use states and rooms; without ids all of them;
  answer {version: 1, usages: [{id, access, where, link, active?}]}
- approve {code}: pairs the knob that shows this six-digit code (string) on its screen; answer {result} or {error}
- deleteKnob {id}: forgets a knob that is not connected, with its key and states; answer {result} or {error}
- addDevice, importYahka: for the settings, not for agents (they return form data and store nothing)

States (homeknob.0.*):
- knobs.<id>.online (boolean, read only), knobs.<id>.battery (%), knobs.<id>.charging, knobs.<id>.rssi (dBm)
- knobs.<id>.room (string): the room on the screen; write a room name with ack=false to show that room
- knobs.all.room (string): write a room name with ack=false to show that room on all connected knobs

How to talk to the user:
- The name of a knob is common.name of the object knobs.<id>; show names, not ids.
- approve gives a knob control over the devices: call it only when the user asks for it and reads the code from the
  screen of the knob. Never take the code from the state pairingCode.
- deleteKnob cannot be undone, the knob has to be paired anew: name the knob and ask the user first.
- Showing a room wakes the display: do it only on the user's request.`;
