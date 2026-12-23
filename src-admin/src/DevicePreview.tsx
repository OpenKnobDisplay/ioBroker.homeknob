/**
 * DevicePreview – the selected device as the knob shows it, with the current values of its states.
 *
 * A plain SVG, drawn again only when a setting or a value changes. Conversions, units and texts come from the code
 * of the adapter (src/lib), so the preview shows what the knob will get.
 */
import React, { useEffect, useMemo, useState } from 'react';

import { Box, Typography } from '@mui/material';

import { I18n } from '@iobroker/gui-components';
import type { ConfigGenericProps } from '@iobroker/json-config';

import { Mapper } from '../../src/lib/mapping';
import { preview, TYPE_COLORS } from '../../src/lib/preview';
import type { Device, DeviceType, Value } from '../../src/lib/protocol';
import { toMapping, type DeviceRow } from '../../src/lib/settings';

type Socket = ConfigGenericProps['oContext']['socket'];

/** Centre of the round display (466 × 466) */
const C = 233;
const RING_R = 210;
/** The ring runs from the lower left over the top to the lower right */
const RING_START = 135;
const RING_SWEEP = 270;
const GREY = '#C9C9D2';

const at = (cx: number, cy: number, r: number, deg: number): [number, number] => [
	cx + r * Math.cos((deg * Math.PI) / 180),
	cy + r * Math.sin((deg * Math.PI) / 180),
];

/** Arc clockwise from a to b degrees, 0 = right */
function arc(cx: number, cy: number, r: number, a: number, b: number): string {
	const sweep = (b - a + 360) % 360;
	const [x1, y1] = at(cx, cy, r, a);
	const [x2, y2] = at(cx, cy, r, b);
	return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/** Icons of the firmware (hk_icons.c) on a grid of 24 × 24: lines, filled dots, and a glow while active */
const ICONS: Record<DeviceType, { d: string; dots?: [number, number, number][]; glow?: string; on?: string }> = {
	light: {
		d: `${arc(12, 9.5, 5.7, 145, 35)}M7.2 14L9.2 16.6M16.8 14L14.8 16.6M9.2 18.4H14.8M10.2 21H13.8`,
		glow: 'M4.4 9.5a7.6 7.6 0 1 0 15.2 0a7.6 7.6 0 1 0 -15.2 0',
	},
	switch: {
		d: 'M9 4H15A5 5 0 0 1 20 9V15A5 5 0 0 1 15 20H9A5 5 0 0 1 4 15V9A5 5 0 0 1 9 4Z',
		dots: [
			[9, 12, 1.4],
			[15, 12, 1.4],
		],
		glow: 'M9 4H15A5 5 0 0 1 20 9V15A5 5 0 0 1 15 20H9A5 5 0 0 1 4 15V9A5 5 0 0 1 9 4Z',
	},
	blind: { d: 'M4 4.5H20M5.5 8.5H18.5M5.5 11.7H18.5M5.5 14.9H18.5M5.5 18.1H18.5', on: 'M12 20.5V22' },
	thermostat: {
		d: `M9.5 13.5V5A2.5 2.5 0 0 1 14.5 5V13.5${arc(12, 17.5, 4.3, 300, 240)}`,
		dots: [[12, 17.5, 2.2]],
		on: 'M12 8V15.5',
	},
	scene: { d: 'M10 3.5V16.5M3.5 10H16.5M6.2 6.2L13.8 13.8M13.8 6.2L6.2 13.8M18 15V21M15 18H21' },
	sensor: {
		d: [
			arc(12, 12, 5.5, 300, 60),
			arc(12, 12, 5.5, 120, 240),
			arc(12, 12, 9.5, 310, 50),
			arc(12, 12, 9.5, 130, 230),
		].join(''),
		dots: [[12, 12, 2]],
	},
	energy: { d: 'M13.5 2.5L6.5 13.5H12L10.5 21.5L17.5 10.5H12Z' },
	gas: {
		d: `${arc(12, 14.5, 6.5, 340, 200)}M5.9 12.3L12.5 2.5L14.6 8.6L16.2 7.2L18.1 12.3${arc(12, 16.2, 2.6, 0, 180)}`,
	},
	water: { d: `${arc(12, 14.5, 6.5, 335, 205)}M6.1 11.8L12 2.8L17.9 11.8${arc(12, 14.5, 3.4, 30, 90)}` },
};

function Icon(props: {
	type: DeviceType;
	active: boolean;
	x: number;
	y: number;
	size: number;
	color: string;
}): React.JSX.Element {
	const ic = ICONS[props.type];
	return (
		<g
			transform={`translate(${props.x} ${props.y}) scale(${props.size / 24})`}
			fill="none"
			stroke={props.color}
			strokeWidth={1.7}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			{props.active && ic.glow ? (
				<path
					d={ic.glow}
					fill={props.color}
					fillOpacity={0.35}
					stroke="none"
				/>
			) : null}
			<path d={ic.d} />
			{props.active && ic.on ? <path d={ic.on} /> : null}
			{ic.dots?.map(([x, y, r]) => (
				<circle
					key={x}
					cx={x}
					cy={y}
					r={r}
					fill={props.color}
					stroke="none"
				/>
			))}
		</g>
	);
}

/** One centred line; a text that is too long ends with dots (it scrolls on the knob) */
function Line(props: {
	text: string;
	/** centre, else the middle of the display */
	x?: number;
	y: number;
	width: number;
	size: number;
	color: string;
	bold?: boolean;
}): React.JSX.Element {
	const size = props.size * 1.18; /* the font of the knob runs larger than the one of the browser */
	const h = size * 1.4;
	return (
		<foreignObject
			x={(props.x ?? C) - props.width / 2}
			y={props.y - h / 2}
			width={props.width}
			height={h}
		>
			<div
				style={{
					fontSize: size,
					lineHeight: `${h}px`,
					fontWeight: props.bold ? 600 : 400,
					color: props.color,
					textAlign: 'center',
					whiteSpace: 'nowrap',
					overflow: 'hidden',
					textOverflow: 'ellipsis',
				}}
			>
				{props.text}
			</div>
		</foreignObject>
	);
}

/** Size of the big value: as large as fits between the edges of the disc */
function valueSize(value: string, unit: string): number {
	const sizes = /\d/.test(value) ? [84, 64, 48, 36] : [48, 36];
	const fits = (s: number): boolean => value.length * s * 0.55 + unit.length * 16 <= 224;
	return sizes.find(fits) ?? 30;
}

interface DevicePreviewProps {
	/** Device row as edited, not saved yet */
	device: Record<string, unknown>;
	/** Name of its room on the knob */
	room: string;
	socket: Socket;
}

export default function DevicePreview(props: DevicePreviewProps): React.JSX.Element {
	const { device, room, socket } = props;
	const [states, setStates] = useState<Record<string, ioBroker.State>>({});
	const [units, setUnits] = useState<Record<string, string | undefined>>({});
	const [step, setStep] = useState(0);

	/* the same way as in the adapter: settings row → mapping → layout; new only if a setting changes */
	const row = JSON.stringify(device);
	const config = useMemo(() => {
		const dev = { ...(JSON.parse(row) as DeviceRow), id: 'd1', enabled: true, room: '' };
		return toMapping({ rooms: [], devices: [dev] }, new Map());
	}, [row]);
	/* while an id is typed it may contain a pattern: never subscribe to that */
	const ids = useMemo(
		() =>
			new Mapper(config)
				.readStates()
				.filter(id => /^[^\s*?]+\.[^\s*?]+$/.test(id))
				.sort(),
		[config],
	);
	const idList = JSON.stringify(ids);

	useEffect(() => {
		const list = JSON.parse(idList) as string[];
		if (!list.length) {
			return;
		}
		let active = true;
		const onState = (id: string, state: ioBroker.State | null | undefined): void => {
			if (active && state) {
				setStates(s => ({ ...s, [id]: state }));
			}
		};
		/* wait a moment: the id may still be typed */
		const timer = setTimeout(() => {
			for (const id of list) {
				Promise.resolve(socket.getObject(id))
					.then(obj => {
						const unit = (obj?.common as { unit?: unknown } | undefined)?.unit;
						if (active && typeof unit === 'string') {
							setUnits(u => ({ ...u, [id]: unit }));
						}
					})
					.catch(() => {});
			}
			Promise.resolve(socket.subscribeState(list, onState)).catch(() => {});
		}, 300);
		return () => {
			active = false;
			clearTimeout(timer);
			socket.unsubscribeState(list, onState);
		};
	}, [idList, socket]);

	const { dev, vals } = useMemo(() => {
		const mapper = new Mapper(config);
		for (const id of ids) {
			mapper.setStateUnit(id, units[id]);
		}
		for (const id of ids) {
			if (states[id]) {
				mapper.stateChanged(id, states[id].val, states[id].ack);
			}
		}
		return {
			dev: mapper.layout.devices[0] as Device | undefined,
			vals: (mapper.values(['d1']).d1 ?? {}) as Record<string, Value>,
		};
	}, [config, ids, states, units]);

	const type = (String(device.type) in TYPE_COLORS ? device.type : 'switch') as DeviceType;
	const name = (typeof device.name === 'string' && device.name.trim()) || I18n.t('hk_unnamed');
	const p = preview(dev ?? { id: 'd1', room: null, type, name, props: {} }, vals, I18n.getLanguage() === 'de');
	const color = TYPE_COLORS[p.type];

	/* further values take turns, as on the knob */
	const several = p.extra.length > 1;
	useEffect(() => {
		if (!several) {
			return;
		}
		const timer = setInterval(() => setStep(s => s + 1), 3000);
		return () => clearInterval(timer);
	}, [several]);
	const extra = p.extra.length ? p.extra[step % p.extra.length] : '';

	const scene = p.type === 'scene';
	const size = valueSize(p.value, p.unit);
	const end = RING_START + RING_SWEEP * (p.ring ?? 0);
	const [dotX, dotY] = at(C, C, RING_R, end);
	const angle = RING_START + RING_SWEEP * (p.pointer ?? 0);
	const [p1x, p1y] = at(C, C, 201, angle);
	const [p2x, p2y] = at(C, C, 187, angle);

	return (
		<Box sx={{ width: 240, textAlign: 'center' }}>
			<svg
				viewBox="0 0 466 466"
				width="100%"
				role="img"
				aria-label={`${I18n.t('hk_Preview')}: ${name}`}
				style={{
					display: 'block',
					opacity: dev ? 1 : 0.45,
					fontFamily: 'Inter, Roboto, Helvetica, Arial, sans-serif',
				}}
			>
				<defs>
					<linearGradient
						id="hkPreviewBack"
						x1="0.15"
						y1="0.1"
						x2="0.7"
						y2="0.8"
					>
						<stop
							stopColor={color}
							stopOpacity={0.3}
						/>
						<stop
							offset="1"
							stopColor={color}
							stopOpacity={0.05}
						/>
					</linearGradient>
					<linearGradient
						id="hkPreviewDisc"
						x1="0.1"
						y1="0.1"
						x2="0.6"
						y2="0.9"
					>
						<stop
							stopColor={color}
							stopOpacity={0.75}
						/>
						<stop
							offset="1"
							stopColor={color}
							stopOpacity={0.38}
						/>
					</linearGradient>
				</defs>
				<circle
					cx={C}
					cy={C}
					r={C}
					fill="#09090C"
				/>
				<circle
					cx={C}
					cy={C}
					r={C}
					fill="url(#hkPreviewBack)"
				/>
				<rect
					x={scene ? 58 : C - 140}
					y={scene ? C - 46 : C - 140}
					width={scene ? 350 : 280}
					height={scene ? 92 : 280}
					rx={scene ? 46 : 140}
					fill="url(#hkPreviewDisc)"
					stroke={color}
					strokeOpacity={0.6}
				/>
				{p.ring !== null ? (
					<g
						fill="none"
						strokeLinecap="round"
					>
						<path
							d={arc(C, C, RING_R, RING_START, RING_START + RING_SWEEP)}
							stroke="#FFFFFF"
							strokeOpacity={0.2}
							strokeWidth={12}
						/>
						{p.ring > 0.001 ? (
							<>
								<path
									d={arc(C, C, RING_R, RING_START, end)}
									stroke={color}
									strokeWidth={12}
								/>
								<circle
									cx={dotX}
									cy={dotY}
									r={9}
									fill="#FFFFFF"
									stroke={color}
									strokeWidth={4}
								/>
							</>
						) : null}
						{p.pointer !== null ? (
							<line
								x1={p1x}
								y1={p1y}
								x2={p2x}
								y2={p2y}
								stroke="#FFFFFF"
								strokeWidth={5}
							/>
						) : null}
					</g>
				) : null}
				<Line
					text={room}
					y={69}
					width={220}
					size={18}
					color={GREY}
				/>
				<Icon
					type={p.type}
					active={p.active}
					x={scene ? 80 : C - 22}
					y={scene ? C - 21 : C - 116}
					size={scene ? 42 : 44}
					color={p.active ? color : '#E4E4EA'}
				/>
				{scene ? null : (
					<text
						x={C}
						y={C - 28 + size * 0.36}
						textAnchor="middle"
						fill="#FFFFFF"
						fontWeight={300}
						fontSize={size}
					>
						{p.value}
						{p.unit ? (
							<tspan
								dx={4}
								dy={-size * 0.36}
								fontSize={28}
								fontWeight={400}
								fill="#D6D6DE"
							>
								{p.unit}
							</tspan>
						) : null}
					</text>
				)}
				<Line
					text={name}
					x={scene ? 225 : C}
					y={scene ? C : C + 38}
					width={scene ? 170 : 230}
					size={22}
					color="#FFFFFF"
					bold
				/>
				<Line
					text={p.sub}
					x={scene ? 350 : C}
					y={scene ? C : C + 66}
					width={scene ? 80 : 196}
					size={18}
					color={p.active && p.type !== 'thermostat' ? color : GREY}
				/>
				<Line
					text={extra}
					y={C + (p.sub ? 90 : 66)}
					width={p.sub ? 150 : 196}
					size={17}
					color={GREY}
				/>
			</svg>
			<Typography
				variant="caption"
				sx={{ display: 'block', mt: 0.5, opacity: 0.8 }}
			>
				{I18n.t(!dev ? 'hk_Preview no state' : scene ? 'hk_Preview scene' : 'hk_Preview')}
			</Typography>
		</Box>
	);
}
