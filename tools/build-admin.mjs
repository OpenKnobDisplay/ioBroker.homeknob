#!/usr/bin/env node
/**
 * Builds admin/jsonConfig.json and the texts in admin/i18n from this file.
 *
 * Every device shows only the properties of its type; writing these fields by hand for 24 properties would
 * be long and error-prone, so the page is generated. Run after a change: `node tools/build-admin.mjs`.
 * German and English texts are kept here, the other languages in tools/translations/<lang>.json. After a change of
 * an English text the script stops and names it: translate it there, then put the English text into source.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { componentFile, componentSet } from './component-name.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LANGS = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'];

/**
 * Texts: key → [English, German]. The key is `cfg_` and the English text, except for long texts: admin has its own
 * translations for words like "Rooms", and they would win over ours if the key were just the word.
 */
const T = {};
const t = (en, de, key = `cfg_${en}`) => {
	T[key] = [en, de];
	return key;
};

/**
 * Translations: key → text; `source` has the English texts they were made from
 *
 * @param lang
 */
const translations = lang => JSON.parse(readFileSync(join(ROOT, 'tools/translations', `${lang}.json`), 'utf8'));

/* ------------------------------------------------------------------ device types and properties */

const TYPES = {
	light: ['on', 'brightness', 'ct'],
	switch: ['on'],
	blind: ['position', 'stop', 'tilt', 'moving', 'working'],
	thermostat: ['setpoint', 'actual', 'mode', 'humidity'],
	scene: ['trigger'],
	sensor: ['temperature', 'humidity', 'contact', 'motion', 'co2', 'voc', 'air_quality', 'battery_low'],
	energy: ['load', 'energy_total', 'pv', 'grid', 'battery_power', 'battery'],
	gas: ['gas_total'],
	water: ['water_total'],
};
const TYPE_HELP = {
	light: ['Light, dimmable or not', 'Licht, dimmbar oder nicht'],
	switch: ['Socket or anything that is switched on and off', 'Steckdose oder alles, was ein- und ausgeschaltet wird'],
	blind: ['Blind, shutter or awning', 'Rollladen, Jalousie oder Markise'],
	thermostat: ['Heating or cooling with a target temperature', 'Heizung oder Kühlung mit Solltemperatur'],
	scene: ['Scene or script that is started', 'Szene oder Skript, das gestartet wird'],
	sensor: ['Sensor: temperature, contacts, motion, air', 'Sensor: Temperatur, Kontakte, Bewegung, Luft'],
	energy: [
		'Electricity: a normal meter (power and reading), if you have it also solar, grid and storage',
		'Strom: normaler Stromzähler (Leistung und Zählerstand), falls vorhanden auch Solar, Netz und Speicher',
	],
	gas: ['Gas meter', 'Gaszähler'],
	water: ['Water meter', 'Wasserzähler'],
};

/** Property: label, help, writable, kind */
const PROPS = {
	on: [
		['On/off', 'Ein/aus'],
		[
			'Boolean state. A dimmer without one: choose its level and "On/off from level".',
			'Wahr/falsch-Datenpunkt. Dimmer ohne eigenen: Helligkeit wählen und „An/aus aus Helligkeit“.',
		],
		true,
		'bool',
	],
	brightness: [
		['Brightness', 'Helligkeit'],
		[
			'0–100 %. Other ranges (0–1, 0–255): conversion "Scale range" with parameter 0..255.',
			'0–100 %. Andere Bereiche (0–1, 0–255): Umrechnung „Bereich skalieren“ mit Parameter 0..255.',
		],
		true,
		'number',
	],
	ct: [['Colour temperature', 'Farbtemperatur'], ['In kelvin (K).', 'In Kelvin (K).'], true, 'number'],
	position: [
		['Position', 'Position'],
		[
			'0 = closed, 100 = open. If your device counts the other way round: conversion "Invert".',
			'0 = zu, 100 = offen. Zählt dein Gerät andersherum: Umrechnung „Umkehren“.',
		],
		true,
		'number',
	],
	stop: [
		['Stop', 'Stopp'],
		['Button state that stops the blind.', 'Taster-Datenpunkt, der den Rollladen anhält.'],
		true,
		'momentary',
	],
	tilt: [['Slat angle', 'Lamellenwinkel'], ['0–100 %.', '0–100 %.'], true, 'number'],
	moving: [
		['Moving', 'Fahrtrichtung'],
		[
			'Text up/down/stop, or a value table such as 0=stop;1=up;2=down (optional).',
			'Text up/down/stop oder eine Wertetabelle wie 0=stop;1=up;2=down (optional).',
		],
		false,
		'text',
	],
	working: [
		['Working', 'Fährt'],
		[
			'true while the motor runs, for example WORKING (optional). With it the knob knows when the blind has stopped.',
			'true, solange der Motor läuft, z. B. WORKING (optional). Damit weiß der Knob, wann der Rollladen steht.',
		],
		false,
		'bool',
	],
	setpoint: [
		['Target temperature', 'Solltemperatur'],
		['In °C. Range 5–30 °C unless set in expert mode.', 'In °C. Bereich 5–30 °C, im Expertenmodus änderbar.'],
		true,
		'number',
	],
	actual: [['Room temperature', 'Raumtemperatur'], ['Measured, in °C.', 'Gemessen, in °C.'], false, 'number'],
	mode: [
		['Mode', 'Modus'],
		['Text such as auto, manual, eco (optional).', 'Text wie auto, manual, eco (optional).'],
		true,
		'text',
	],
	humidity: [['Humidity', 'Luftfeuchte'], ['In percent (%).', 'In Prozent (%).'], false, 'number'],
	trigger: [
		['Start', 'Auslösen'],
		[
			'State that starts the scene (true is written).',
			'Datenpunkt, der die Szene startet (es wird true geschrieben).',
		],
		true,
		'momentary',
	],
	temperature: [['Temperature', 'Temperatur'], ['In °C.', 'In °C.'], false, 'number'],
	contact: [['Contact', 'Kontakt'], ['true = open.', 'true = offen.'], false, 'bool'],
	motion: [['Motion', 'Bewegung'], ['true = motion.', 'true = Bewegung.'], false, 'bool'],
	co2: [['CO₂', 'CO₂'], ['In ppm.', 'In ppm.'], false, 'number'],
	voc: [['VOC', 'VOC'], ['', ''], false, 'number'],
	air_quality: [
		['Air quality', 'Luftqualität'],
		['1 (good) to 5 (bad).', '1 (gut) bis 5 (schlecht).'],
		false,
		'number',
	],
	battery_low: [
		['Battery low', 'Batterie schwach'],
		['true = replace the battery.', 'true = Batterie wechseln.'],
		false,
		'bool',
	],
	energy_total: [
		['Meter reading (electricity)', 'Zählerstand (Strom)'],
		['Shown in kWh. Wh and MWh are converted.', 'Anzeige in kWh. Wh und MWh werden umgerechnet.'],
		false,
		'number',
	],
	gas_total: [
		['Meter reading (gas)', 'Zählerstand (Gas)'],
		[
			'In m³ or kWh, as your state delivers it: choose the same unit on the right.',
			'In m³ oder kWh, so wie dein Datenpunkt ihn liefert: rechts dieselbe Einheit wählen.',
		],
		false,
		'number',
	],
	water_total: [
		['Meter reading (water)', 'Zählerstand (Wasser)'],
		['Shown in litres or m³, converted as needed.', 'Anzeige in Liter oder m³, wird bei Bedarf umgerechnet.'],
		false,
		'number',
	],
	/* energy: power at this moment in W (protocol section 5); the knob shows kW from 1000 W on its own */
	pv: [
		['Solar power', 'Solarleistung'],
		['Current power. Shown in W, from 1000 W in kW.', 'Aktuelle Leistung. Anzeige in W, ab 1000 W in kW.'],
		false,
		'number',
	],
	load: [
		['Power consumption (now)', 'Aktueller Verbrauch'],
		[
			'Current power, not a meter reading in kWh. Shown in W, from 1000 W in kW.',
			'Aktuelle Leistung, kein Zählerstand in kWh. Anzeige in W, ab 1000 W in kW.',
		],
		false,
		'number',
	],
	grid: [
		['Grid power', 'Netzleistung'],
		[
			'Current power: positive = import, negative = export.',
			'Aktuelle Leistung: positiv = Bezug, negativ = Einspeisung.',
		],
		false,
		'number',
	],
	battery_power: [
		['Storage power', 'Speicherleistung'],
		[
			'Current power: positive = charging, negative = discharging.',
			'Aktuelle Leistung: positiv = Laden, negativ = Entladen.',
		],
		false,
		'number',
	],
	battery: [['Storage level', 'Speicherstand'], ['In percent (%).', 'In Prozent (%).'], false, 'number'],
};

/** Measured values with a known unit: the adapter converts from the unit of the state */
const UNIT_IN = [
	'actual',
	'temperature',
	'load',
	'pv',
	'grid',
	'battery_power',
	'energy_total',
	'gas_total',
	'water_total',
];
/** Units to choose from for the knob, the first one is the default (as in src/lib/mapping.ts) */
const UNIT_CHOICE = { gas_total: ['m³', 'kWh'], water_total: ['l', 'm³'] };

const CONV = [
	['none', 'No conversion', 'Keine Umrechnung', ['bool', 'number', 'text', 'momentary']],
	['invert', 'Invert (max − value)', 'Umkehren (Max − Wert)', ['number']],
	['scale', 'Scale range to 0–100', 'Bereich auf 0–100 skalieren', ['number']],
	['map', 'Value table', 'Wertetabelle', ['bool', 'number', 'text']],
	['level', 'On/off from level', 'An/aus aus Helligkeit', ['bool']],
	['not', 'Invert on/off', 'An/aus umkehren', ['bool']],
];

const ROOM_ICONS = [
	['sofa', '🛋️', 'Living room', 'Wohnzimmer'],
	['kitchen', '🍳', 'Kitchen', 'Küche'],
	['dining', '🍽️', 'Dining room', 'Esszimmer'],
	['bed', '🛏️', 'Bedroom', 'Schlafzimmer'],
	['kids', '🧸', "Children's room", 'Kinderzimmer'],
	['bath', '🛁', 'Bathroom', 'Bad'],
	['office', '💻', 'Office', 'Büro'],
	['hallway', '🚪', 'Hallway', 'Flur'],
	['stairs', '🪜', 'Stairs', 'Treppe'],
	['basement', '📦', 'Basement', 'Keller'],
	['attic', '🏠', 'Attic', 'Dachboden'],
	['laundry', '🧺', 'Laundry', 'Hauswirtschaft'],
	['garage', '🚗', 'Garage', 'Garage'],
	['garden', '🌳', 'Garden', 'Garten'],
	['terrace', '☀️', 'Terrace', 'Terrasse'],
	['guest', '🧳', 'Guest room', 'Gästezimmer'],
	['gym', '🏋️', 'Gym', 'Fitness'],
	['workshop', '🔧', 'Workshop', 'Werkstatt'],
	['house', '🏡', 'Other', 'Sonstiges'],
];

/* ------------------------------------------------------------------ helpers */

const hiddenUnlessType = types => `!${JSON.stringify(types)}.includes(data.type)`;
const typesOfKey = key => Object.keys(TYPES).filter(ty => TYPES[ty].includes(key));
/* explanations in the size and font of the other texts of admin */
const TEXT_STYLE = { fontSize: 14, fontFamily: 'inherit', lineHeight: 1.5 };
const html = (en, de, key) => ({
	type: 'staticText',
	text: t(en, de, key),
	format: 'html',
	style: TEXT_STYLE,
	xs: 12,
	newLine: true,
});

/* ------------------------------------------------------------------ tabs */

const welcome = {
	type: 'panel',
	label: t('Start', 'Start'),
	items: {
		_wHead: { type: 'header', text: t('Welcome to HomeKnob', 'Willkommen bei HomeKnob'), size: 2 },
		_wText: html(
			'<p>HomeKnob is a round smart-home remote with a rotary ring and a touch display. This adapter connects the knobs to ioBroker: it decides which rooms and devices they show and turns a turn of the ring into a command for your states.</p><p>You can use any number of knobs. All of them show the same devices and favourites; each one chooses its room on its own.</p>',
			'<p>HomeKnob ist eine runde Smart-Home-Fernbedienung mit Drehring und Touch-Display. Dieser Adapter verbindet die Knobs mit ioBroker: Er legt fest, welche Räume und Geräte sie zeigen, und macht aus einer Drehung am Ring einen Befehl an deine Datenpunkte.</p><p>Du kannst beliebig viele Knobs nutzen. Alle zeigen dieselben Geräte und Favoriten; den Raum wählt jeder für sich.</p>',
			'welcomeText',
		),
		_wSteps: html(
			'<h3>Setup in four steps</h3><ol><li><b>Import</b> – take over your devices from yahka (only shown if yahka is installed).</li><li><b>Rooms</b> – pick your ioBroker rooms and give each an icon.</li><li><b>Devices</b> – add a device from an ioBroker object; the adapter suggests its type and states. Check and complete them.</li><li><b>Knobs</b> – switch the knob on and type in the code from its screen. Done.</li></ol><p>Save after each step; nothing is written to your devices until a paired knob sends a command.</p>',
			'<h3>Einrichtung in vier Schritten</h3><ol><li><b>Import</b> – Geräte aus yahka übernehmen (nur sichtbar, wenn yahka installiert ist).</li><li><b>Räume</b> – deine ioBroker-Räume wählen und jedem ein Symbol geben.</li><li><b>Geräte</b> – ein Gerät aus einem ioBroker-Objekt anlegen; der Adapter schlägt Typ und Datenpunkte vor. Prüfen und ergänzen.</li><li><b>Knobs</b> – Knob einschalten und den Code von seinem Display eintippen. Fertig.</li></ol><p>Nach jedem Schritt speichern. An deine Geräte wird erst etwas geschrieben, wenn ein gekoppelter Knob einen Befehl schickt.</p>',
			'welcomeSteps',
		),
		_wDoc: {
			type: 'staticLink',
			label: t(
				'Documentation: all device types and properties',
				'Dokumentation: alle Gerätetypen und Eigenschaften',
			),
			href: 'https://github.com/OpenKnobDisplay/ioBroker.homeknob/blob/main/doc/settings.md',
			button: true,
			variant: 'outlined',
			icon: 'book',
			sm: 8,
			lg: 6,
			newLine: true,
		},
	},
};

const importTab = {
	type: 'panel',
	label: t('Import', 'Import'),
	showByAdapters: ['yahka'],
	items: {
		_iText: html(
			'<p>yahka is installed. The adapter can take over its devices: type, name, room (from the ioBroker rooms) and the states of their properties. Afterwards check them in the tab <b>Devices</b>.</p>',
			'<p>yahka ist installiert. Der Adapter kann dessen Geräte übernehmen: Typ, Name, Raum (aus den ioBroker-Räumen) und die Datenpunkte ihrer Eigenschaften. Danach im Reiter <b>Geräte</b> prüfen.</p>',
			'importText',
		),
		yahkaInstance: {
			type: 'instance',
			adapter: 'yahka',
			label: t('yahka instance', 'yahka-Instanz'),
			sm: 6,
			md: 4,
			newLine: true,
		},
		yahkaReplace: {
			type: 'checkbox',
			label: t('Replace all devices (otherwise add new ones)', 'Alle Geräte ersetzen (sonst neue hinzufügen)'),
			sm: 6,
			md: 6,
		},
		_importBtn: {
			type: 'sendTo',
			command: 'importYahka',
			label: t('Import from yahka', 'Aus yahka übernehmen'),
			jsonData:
				'{"instance":"${data.yahkaInstance}","replace":${!!data.yahkaReplace},"rooms":${JSON.stringify(data.rooms||[])},"devices":${JSON.stringify(data.devices||[])}}',
			useNative: true,
			showProcess: true,
			variant: 'contained',
			icon: 'send',
			sm: 6,
			md: 4,
			newLine: true,
			confirm: {
				condition: '!!data.yahkaReplace',
				title: t('Replace devices?', 'Geräte ersetzen?'),
				text: t(
					'All devices in the tab Devices are replaced by the devices of yahka.',
					'Alle Geräte im Reiter Geräte werden durch die Geräte aus yahka ersetzt.',
				),
				ok: t('Replace', 'Ersetzen'),
				cancel: t('Cancel', 'Abbrechen'),
				type: 'warning',
			},
		},
		lastImport: {
			type: 'text',
			label: t(
				'Result of the last import (save to keep the devices)',
				'Ergebnis des letzten Imports (speichern, um die Geräte zu behalten)',
			),
			readOnly: true,
			minRows: 4,
			maxRows: 14,
			hidden: '!data.lastImport',
			xs: 12,
			newLine: true,
		},
	},
};

const rooms = {
	type: 'panel',
	label: t('Rooms', 'Räume'),
	items: {
		_rText: html(
			'<p>Rooms appear on the knob in this order (swipe left and right). Pick the ioBroker room; a name of your own is optional. Rooms that a device uses are added automatically when saving.</p>',
			'<p>In dieser Reihenfolge erscheinen die Räume auf dem Knob (nach links und rechts wischen). Wähle den ioBroker-Raum; ein eigener Name ist optional. Räume, die ein Gerät nutzt, kommen beim Speichern von selbst dazu.</p>',
			'roomsText',
		),
		/* the table is shown by our component, so rooms created meanwhile are in the picker (src-admin) */
		_roomTable: {
			type: 'custom',
			url: `custom/${componentFile}`,
			name: `${componentSet}/Components/RoomTable`,
			i18n: true,
			xs: 12,
			newLine: true,
			data: {
				items: {
					rooms: {
						type: 'table',
						xs: 12,
						newLine: true,
						showSecondAddAt: 8,
						items: [
							{
								type: 'room',
								attr: 'enum',
								title: t('ioBroker room', 'ioBroker-Raum'),
								width: '40%',
								allowDeactivate: true,
							},
							{
								type: 'text',
								attr: 'name',
								title: t('Name on the knob (optional)', 'Name auf dem Knob (optional)'),
								width: '30%',
							},
							{
								type: 'select',
								attr: 'icon',
								title: t('Icon', 'Symbol'),
								width: '25%',
								default: 'house',
								options: ROOM_ICONS.map(([v, e, en, de]) => ({
									value: v,
									label: t(`${e} ${en}`, `${e} ${de}`, `icon_${v}`),
								})),
							},
						],
					},
				},
			},
		},
	},
};

/* one accordion section per device */
const devItems = {
	enabled: { type: 'checkbox', label: t('Active', 'Aktiv'), default: true },
	name: { type: 'text', label: t('Name', 'Name'), xs: 12, sm: 6, md: 4, default: '' },
	type: {
		type: 'select',
		label: t('Type', 'Typ'),
		xs: 12,
		sm: 6,
		md: 3,
		default: 'light',
		noTranslation: true,
		options: Object.keys(TYPES).map(ty => ({ value: ty, label: ty })),
	},
	room: { type: 'room', label: t('Room (required)', 'Raum (Pflichtfeld)'), xs: 12, sm: 6, md: 3 },
	favorite: { type: 'checkbox', label: t('Favourite', 'Favorit'), xs: 12, sm: 6, md: 2 },
	_noRoom: {
		type: 'infoBox',
		text: t(
			'Choose a room: the knobs show a device without a room only if it is a favourite.',
			'Bitte einen Raum wählen: Ein Gerät ohne Raum zeigen die Knobs nur, wenn es ein Favorit ist.',
			'noRoomText',
		),
		boxType: 'warning',
		closeable: false,
		hidden: '!!data.room || data.enabled === false',
		xs: 12,
		newLine: true,
	},
};
for (const [ty, [en, de]] of Object.entries(TYPE_HELP)) {
	devItems[`_type_${ty}`] = {
		type: 'staticText',
		text: t(
			`<b>Properties</b> · ${en}. Pick a state for each property you use, leave the others empty.`,
			`<b>Eigenschaften</b> · ${de}. Für jede genutzte Eigenschaft einen Datenpunkt wählen, die anderen leer lassen.`,
			`typeHelp_${ty}`,
		),
		format: 'html',
		hidden: `data.type !== '${ty}'`,
		xs: 12,
		newLine: true,
		style: { ...TEXT_STYLE, opacity: 0.8 },
	};
}
for (const [key, [[en, de], [hEn, hDe], writable, kind]] of Object.entries(PROPS)) {
	const types = typesOfKey(key);
	const hidden = hiddenUnlessType(types);
	const label = t(en, de, `prop_${key}`);
	const help = hEn ? t(hEn, hDe, `propHelp_${key}`) : undefined;
	devItems[`_div_${key}`] = { type: 'divider', hidden, height: '1px' };
	devItems[`p_${key}`] = {
		type: 'objectId',
		label,
		help,
		hidden,
		xs: 12,
		md: writable ? 5 : 8,
		newLine: true,
	};
	if (writable && kind !== 'momentary') {
		devItems[`p_${key}_w`] = {
			type: 'objectId',
			label: t('Commands to (optional)', 'Befehle an (optional)'),
			help: t(
				'Only if commands go to another state, for example a target value',
				'Nur wenn Befehle an einen anderen Datenpunkt gehen, z. B. einen Sollwert',
			),
			hidden,
			xs: 12,
			md: 3,
		};
	}
	devItems[`p_${key}_conv`] = {
		type: 'select',
		label: t('Conversion', 'Umrechnung'),
		hidden,
		xs: 6,
		md: 2,
		default: 'none',
		options: CONV.filter(c => c[3].includes(kind)).map(([v, cEn, cDe]) => ({ value: v, label: t(cEn, cDe) })),
	};
	devItems[`p_${key}_param`] = {
		type: 'text',
		label: t('Parameter', 'Parameter'),
		help: t(
			'Scale: 0..255 · Table: 0=stop;1=up · Invert: max · Level: on level',
			'Skalieren: 0..255 · Tabelle: 0=stop;1=up · Umkehren: Max · Helligkeit: Einschaltwert',
		),
		hidden: `${hidden} || !['scale','map','invert','level'].includes(data.p_${key}_conv)`,
		xs: 6,
		md: 2,
	};
	devItems[`p_${key}_ack`] = {
		type: 'checkbox',
		label: t('Only confirmed values', 'Nur bestätigte Werte'),
		hidden,
		expertMode: true,
		xs: 6,
		md: 2,
	};
	const choice = UNIT_CHOICE[key];
	if (choice) {
		devItems[`p_${key}_unit`] = {
			type: 'select',
			label: t('Unit on the knob', 'Einheit auf dem Knob'),
			hidden,
			default: choice[0],
			noTranslation: true,
			options: choice.map(u => ({ value: u, label: u })),
			xs: 6,
			md: 2,
		};
	}
	if (UNIT_IN.includes(key)) {
		devItems[`p_${key}_unitIn`] = {
			type: 'text',
			label: t('Unit of the state', 'Einheit des Datenpunkts'),
			/* value from the object and help text: DeviceEditor, withUnits() */
			hidden,
			xs: 6,
			md: 2,
		};
	}
	if (kind === 'number' && !choice && key !== 'energy_total') {
		for (const [what, en2, de2] of [
			['min', 'Min', 'Min'],
			['max', 'Max', 'Max'],
			['step', 'Step', 'Schritt'],
		]) {
			devItems[`p_${key}_${what}`] = {
				type: 'number',
				label: t(en2, de2),
				hidden,
				expertMode: true,
				xs: 4,
				md: 1,
			};
		}
		if (!UNIT_IN.includes(key)) {
			devItems[`p_${key}_unit`] = {
				type: 'text',
				label: t('Unit', 'Einheit'),
				hidden,
				expertMode: true,
				xs: 4,
				md: 1,
			};
		}
	}
	if (key === 'position' || key === 'brightness') {
		devItems[`p_${key}_travel`] = {
			type: 'number',
			label: t('Travel time (s)', 'Laufzeit (s)'),
			help: t(
				'From 0 to 100 %. The knob keeps showing the target while the device moves and animates the actual value. Empty: blind 30 s, dimmer 3 s.',
				'Von 0 bis 100 %. Der Knob zeigt während der Fahrt weiter das Ziel und animiert den Ist-Wert. Leer: Rollladen 30 s, Dimmer 3 s.',
			),
			min: 0,
			max: 600,
			hidden,
			xs: 6,
			md: 2,
		};
	}
}

const devices = {
	type: 'panel',
	label: t('Devices', 'Geräte'),
	items: {
		_dText: html(
			'<p>Choose an ioBroker device, channel or state: the adapter suggests type, name, room and properties. The order of the list is the order on the knob.</p>',
			'<p>Wähle ein ioBroker-Gerät, einen Kanal oder einen Datenpunkt: Der Adapter schlägt Typ, Name, Raum und Eigenschaften vor. Die Reihenfolge der Liste ist die Reihenfolge auf dem Knob.</p>',
			'addText',
		),
		wizardObj: {
			type: 'objectId',
			label: t('ioBroker object', 'ioBroker-Objekt'),
			customFilter: { type: ['device', 'channel', 'state'] },
			xs: 12,
			md: 8,
			newLine: true,
		},
		_addBtn: {
			type: 'sendTo',
			command: 'addDevice',
			label: t('Add device', 'Gerät hinzufügen'),
			jsonData:
				'{"obj":"${data.wizardObj}","rooms":${JSON.stringify(data.rooms||[])},"devices":${JSON.stringify(data.devices||[])}}',
			useNative: true,
			showProcess: true,
			variant: 'contained',
			icon: 'search',
			disabled: '!data.wizardObj',
			xs: 12,
			md: 4,
		},
		/* device list on the left, the selected device on the right (src-admin, built into admin/custom) */
		devices: {
			type: 'custom',
			url: `custom/${componentFile}`,
			name: `${componentSet}/Components/DeviceEditor`,
			i18n: true,
			xs: 12,
			newLine: true,
			/* the fields of one device; `data` is free for the component (`items` is not allowed for custom) */
			data: {
				items: Object.entries(devItems)
					.filter(([attr]) => attr !== 'enabled') /* the checkbox is in the list */
					.map(([attr, it]) => ({ attr, ...it })),
			},
		},
	},
};

const network = {
	type: 'panel',
	label: t('Network', 'Netzwerk'),
	items: {
		_nText: html(
			'<p>The knobs find the adapter on their own (mDNS, like printers do). Knobs and ioBroker have to be in the same network; if ioBroker runs in Docker, the container needs the network mode "host". Usually nothing has to be changed here.</p>',
			'<p>Die Knobs finden den Adapter von selbst (mDNS, wie bei Druckern). Knobs und ioBroker müssen dafür im selben Netzwerk sein; läuft ioBroker in Docker, braucht der Container den Netzwerkmodus „host“. Normalerweise muss hier nichts geändert werden.</p>',
			'networkText',
		),
		bind: {
			type: 'ip',
			label: t('Address', 'Adresse'),
			listenOnAllPorts: true,
			onlyIp4: true,
			xs: 12,
			sm: 6,
			md: 4,
			newLine: true,
		},
		port: { type: 'port', label: t('Port', 'Port'), min: 1, xs: 12, sm: 6, md: 2 },
	},
};

/* the knobs with their state, and pairing (src-admin) */
const knobs = {
	type: 'panel',
	label: t('Knobs', 'Knobs'),
	items: {
		_kText: html(
			'<p>All knobs at a glance. The page updates itself.</p>',
			'<p>Alle Knobs auf einen Blick. Die Seite aktualisiert sich von selbst.</p>',
			'knobsText',
		),
		_knobs: {
			type: 'custom',
			url: `custom/${componentFile}`,
			name: `${componentSet}/Components/KnobOverview`,
			i18n: true,
			xs: 12,
			newLine: true,
		},
	},
};

const config = {
	i18n: true,
	type: 'tabs',
	items: {
		_welcome: welcome,
		_import: importTab,
		_rooms: rooms,
		_devices: devices,
		_knobs: knobs,
		_network: network,
	},
};

/**
 * The checks of ioBroker want a width for every screen size; a missing one is the width of the next smaller size,
 * which is what the browser does anyway. The fields of a device keep theirs: DeviceEditor shifts them.
 */
for (const tab of Object.values(config.items)) {
	for (const [name, it] of Object.entries(tab.items)) {
		const { xs = 12 } = it;
		const { sm = xs } = it;
		const { md = sm } = it;
		const { lg = md } = it;
		const { xl = lg } = it;
		tab.items[name] = { ...it, xs, sm, md, lg, xl };
	}
}

/* texts of the admin component (src-admin), loaded by admin from admin/custom/i18n */
const C = {
	'hk_%s devices': ['Devices: %s', 'Geräte: %s'],
	'hk_New device': ['New device', 'Neues Gerät'],
	'hk_unit from object': ['Taken from the ioBroker object.', 'Aus dem ioBroker-Objekt übernommen.'],
	'hk_unit missing': [
		'The ioBroker object has no unit: please fill in.',
		'Im ioBroker-Objekt steht keine Einheit: bitte eintragen.',
	],
	'hk_unit own': [
		'Your own entry; the ioBroker object has no unit.',
		'Eigene Angabe; im ioBroker-Objekt steht keine Einheit.',
	],
	'hk_unit own, object has %s': [
		'Your own entry; the ioBroker object says %s.',
		'Eigene Angabe; im ioBroker-Objekt steht %s.',
	],
	'hk_unit no state': ['Filled in when a state is chosen.', 'Wird eingetragen, sobald ein Datenpunkt gewählt ist.'],
	'hk_unit state missing': ['State not found in ioBroker.', 'Datenpunkt in ioBroker nicht gefunden.'],
	hk_Preview: ['Preview with the current values', 'Vorschau mit den aktuellen Werten'],
	'hk_Preview scene': ['Preview; tapping runs the scene', 'Vorschau; Antippen löst die Szene aus'],
	'hk_Preview no state': [
		'Preview: choose a state, then the knobs show the device',
		'Vorschau: Datenpunkt wählen, dann zeigen die Knobs das Gerät',
	],
	hk_Duplicate: ['Duplicate', 'Duplizieren'],
	'hk_Move up': ['Move up', 'Nach oben'],
	'hk_Move down': ['Move down', 'Nach unten'],
	hk_Delete: ['Delete', 'Löschen'],
	'hk_Delete device %s?': ['Delete device %s?', 'Gerät %s löschen?'],
	hk_unnamed: ['(no name)', '(ohne Namen)'],
	'hk_no room': ['no room – not on the knobs', 'kein Raum – nicht auf den Knobs'],
	'hk_no room, favourite': ['no room – only as a favourite', 'kein Raum – nur als Favorit'],
	'hk_%s devices without room': [
		'Without a room: %s. The knobs do not show these devices; please choose a room.',
		'Ohne Raum: %s. Diese Geräte zeigen die Knobs nicht; bitte einen Raum wählen.',
	],
	hk_Active: ['Active (shown on the knobs)', 'Aktiv (auf den Knobs zu sehen)'],
	'hk_No devices yet': [
		'No devices yet: add one above from an ioBroker object, or with +.',
		'Noch keine Geräte: oben aus einem ioBroker-Objekt hinzufügen oder mit +.',
	],
	/* order of the device list, names of its groups */
	'hk_By type': ['By type', 'Nach Typ'],
	'hk_A–Z': ['A–Z', 'A–Z'],
	'hk_Only this list': [
		'Only changes this list; the order on the knobs stays.',
		'Ändert nur diese Liste; die Reihenfolge auf den Knobs bleibt.',
	],
	'hk_Move needs knob order': [
		'The arrows change the order on the knobs. Switch off "By type" and "A–Z" first.',
		'Die Pfeile ändern die Reihenfolge auf den Knobs. Dafür „Nach Typ“ und „A–Z“ ausschalten.',
	],
	'hk_type light': ['Lights', 'Lichter'],
	'hk_type switch': ['Switches', 'Schalter'],
	'hk_type blind': ['Blinds', 'Rollläden'],
	'hk_type thermostat': ['Thermostats', 'Thermostate'],
	'hk_type scene': ['Scenes', 'Szenen'],
	'hk_type sensor': ['Sensors', 'Sensoren'],
	'hk_type energy': ['Electricity', 'Strom'],
	'hk_type gas': ['Gas', 'Gas'],
	'hk_type water': ['Water', 'Wasser'],
	/* tab Knobs */
	'hk_Delete knob %s?': [
		'Delete %s? If it connects again later, it has to be paired anew with its code.',
		'%s löschen? Verbindet er sich später wieder, muss er mit seinem Code neu gekoppelt werden.',
	],
	'hk_%s not deleted': [
		'%s could not be deleted. A knob that is connected cannot be deleted.',
		'%s konnte nicht gelöscht werden. Ein verbundener Knob lässt sich nicht löschen.',
	],
	hk_Connected: ['Connected', 'Verbunden'],
	'hk_Not connected': ['Not connected', 'Nicht verbunden'],
	'hk_Waits for its code': ['Waits for its code', 'Wartet auf den Code'],
	hk_Blocked: ['Blocked', 'Gesperrt'],
	'hk_signal good': ['good', 'gut'],
	'hk_signal medium': ['medium', 'mittel'],
	'hk_signal weak': ['weak', 'schwach'],
	hk_Overview: ['Overview', 'Übersicht'],
	hk_Shows: ['Shows', 'Zeigt'],
	'hk_Last connected': ['Last connected', 'Zuletzt verbunden'],
	hk_Battery: ['Battery', 'Akku'],
	hk_charging: ['charging', 'lädt'],
	'hk_Wi-Fi': ['Wi-Fi', 'WLAN'],
	hk_Firmware: ['Firmware', 'Firmware'],
	'hk_A new knob wants to connect': ['A new knob wants to connect', 'Ein neuer Knob möchte sich verbinden'],
	'hk_Type the code': [
		'Type the six-digit code shown on its screen.',
		'Tippe den sechsstelligen Code ein, den er auf dem Display zeigt.',
	],
	'hk_Code on the knob': ['Code on the knob', 'Code auf dem Knob'],
	hk_Pair: ['Connect', 'Verbinden'],
	'hk_Wrong code': [
		'No knob shows this code. Please compare it with the screen.',
		'Kein Knob zeigt diesen Code. Bitte mit dem Display vergleichen.',
	],
	'hk_%s is paired': ['%s is connected and now shows your rooms.', '%s ist verbunden und zeigt jetzt deine Räume.'],
	'hk_Add another knob': [
		'Another knob? Just switch it on: it finds the adapter and appears here.',
		'Noch ein Knob? Einfach einschalten: Er findet den Adapter und erscheint hier.',
	],
	'hk_No knob yet': [
		'No knob yet. Switch a knob on in the same network: it finds the adapter and appears here.',
		'Noch kein Knob. Schalte einen Knob im selben Netzwerk ein: Er findet den Adapter und erscheint hier.',
	],
	'hk_Adapter not running': [
		'The adapter is not running. Start the instance; the knobs then appear here.',
		'Der Adapter läuft nicht. Starte die Instanz, dann erscheinen hier die Knobs.',
	],
	'hk_Port %s not available': [
		'The adapter cannot use port %s. Another program may be using it; choose another port in the tab Network.',
		'Der Adapter kann den Port %s nicht nutzen. Vielleicht belegt ihn ein anderes Programm; wähle im Reiter Netzwerk einen anderen.',
	],
	'hk_Not announced': [
		'The adapter cannot announce itself in the network, so knobs do not find it. The log shows the reason.',
		'Der Adapter kann sich im Netzwerk nicht ankündigen, deshalb finden ihn die Knobs nicht. Der Grund steht im Protokoll.',
	],
	'hk_Not on the knobs: %s': [
		'Not on the knobs, as they have no room: %s',
		'Ohne Raum und deshalb nicht auf den Knobs: %s',
	],
	'hk_Check the settings': ['Please check these settings:', 'Bitte diese Einstellungen prüfen:'],
	'hk_%s devices in %s rooms': [
		'Saved settings – devices: %s, rooms: %s',
		'Gespeicherte Einstellungen – Geräte: %s, Räume: %s',
	],
	'hk_Select a device': ['Select a device on the left.', 'Links ein Gerät wählen.'],
};

/* every text translated, from the current English text? */
const source = translations('source');
const all = { ...T, ...C };
const problems = Object.keys(source)
	.filter(key => !all[key])
	.map(key => `not used any more: ${key}`);
for (const [key, [en]] of Object.entries(all)) {
	if (source[key] !== en) {
		problems.push(`English text new or changed: ${key}`);
	}
}
const byLang = {};
for (const lang of LANGS.filter(l => l !== 'en' && l !== 'de')) {
	byLang[lang] = translations(lang);
	problems.push(
		...Object.keys(all)
			.filter(k => !byLang[lang][k])
			.map(k => `${lang}: missing ${k}`),
	);
}
if (problems.length) {
	console.error(`tools/translations:\n  ${problems.join('\n  ')}`);
	process.exit(1);
}

writeFileSync(join(ROOT, 'admin/jsonConfig.json'), `${JSON.stringify(config, null, '\t')}\n`);
for (const [dir, texts] of [
	['admin/i18n', T],
	['admin/custom/i18n', C],
]) {
	mkdirSync(join(ROOT, dir), { recursive: true });
	for (const lang of LANGS) {
		const out = {};
		for (const [key, [en, de]] of Object.entries(texts)) {
			const text = lang === 'en' ? en : lang === 'de' ? de : byLang[lang][key];
			/* the browser's paragraphs have wide gaps above and below */
			out[key] = text.replaceAll('<p>', '<p style="margin:0 0 8px">');
		}
		writeFileSync(join(ROOT, dir, `${lang}.json`), `${JSON.stringify(out, null, '\t')}\n`);
	}
}

console.log(`admin/jsonConfig.json and ${LANGS.length} languages written, ${Object.keys(T).length} texts`);
