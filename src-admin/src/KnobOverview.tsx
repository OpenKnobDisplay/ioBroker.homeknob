/**
 * KnobOverview – the knobs with their current state, and the pairing of a new one.
 *
 * Asks the running adapter (message `status`) every few seconds while the tab is open. A knob that waits for its code
 * is at the top with a field for it; the code itself is never shown here, it has to be read from the knob.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';

import {
	Alert,
	Box,
	Button,
	Chip,
	IconButton,
	LinearProgress,
	Paper,
	TextField,
	Tooltip,
	Typography,
} from '@mui/material';
import { Delete as IconDelete } from '@mui/icons-material';

import { I18n } from '@iobroker/gui-components';
import { ConfigGeneric, type ConfigGenericProps, type ConfigGenericState } from '@iobroker/json-config';

import type { KnobStatus, Status } from '../../src/lib/status';

type Socket = ConfigGenericProps['oContext']['socket'];

const POLL_MS = 3000;

const STATES: Record<KnobStatus['state'], { text: string; color: 'success' | 'default' | 'warning' | 'error' }> = {
	online: { text: 'hk_Connected', color: 'success' },
	offline: { text: 'hk_Not connected', color: 'default' },
	pairing: { text: 'hk_Waits for its code', color: 'warning' },
	blocked: { text: 'hk_Blocked', color: 'error' },
};

function signal(rssi: number): string {
	return I18n.t(rssi >= -65 ? 'hk_signal good' : rssi >= -75 ? 'hk_signal medium' : 'hk_signal weak');
}

/** The round display: the ring shows the battery, the middle the room */
function KnobPicture(props: { knob: KnobStatus }): React.JSX.Element {
	const { battery, state, room } = props.knob;
	const on = state === 'online';
	const color = battery !== null && battery <= 15 ? '#FF7043' : '#66D19E';
	return (
		<Box sx={{ position: 'relative', width: 104, height: 104, flexShrink: 0, opacity: on ? 1 : 0.45 }}>
			<svg
				viewBox="0 0 104 104"
				width="104"
				height="104"
				aria-hidden="true"
			>
				<circle
					cx={52}
					cy={52}
					r={52}
					fill="#14141A"
				/>
				<g
					fill="none"
					strokeWidth={4}
					strokeLinecap="round"
					transform="rotate(135 52 52)"
				>
					<circle
						cx={52}
						cy={52}
						r={46}
						stroke="#FFFFFF"
						strokeOpacity={0.2}
						pathLength={360}
						strokeDasharray="270 360"
					/>
					{on && battery ? (
						<circle
							cx={52}
							cy={52}
							r={46}
							stroke={color}
							pathLength={360}
							strokeDasharray={`${(270 * Math.min(100, battery)) / 100} 360`}
						/>
					) : null}
				</g>
			</svg>
			<Box
				sx={{
					position: 'absolute',
					inset: '0 14px',
					display: 'flex',
					alignItems: 'center',
					justifyContent: 'center',
					textAlign: 'center',
					color: '#FFFFFF',
					fontSize: 12,
					lineHeight: 1.2,
					overflowWrap: 'anywhere',
				}}
			>
				{on ? room || I18n.t('hk_Overview') : '–'}
			</Box>
		</Box>
	);
}

function KnobCard(props: { knob: KnobStatus; onDelete: () => void }): React.JSX.Element {
	const { knob } = props;
	const on = knob.state === 'online';
	const rows: [string, string][] = [];
	if (on) {
		rows.push(['hk_Shows', knob.room || I18n.t('hk_Overview')]);
	} else if (knob.state === 'offline' && knob.since) {
		rows.push(['hk_Last connected', new Date(knob.since).toLocaleString()]);
	}
	if (knob.battery !== null) {
		rows.push([
			'hk_Battery',
			`${Math.round(knob.battery)} %${on && knob.charging ? ` · ${I18n.t('hk_charging')}` : ''}`,
		]);
	}
	if (on && knob.rssi !== null) {
		rows.push(['hk_Wi-Fi', `${signal(knob.rssi)} (${knob.rssi} dBm)`]);
	}
	if (knob.firmware) {
		rows.push(['hk_Firmware', knob.firmware]);
	}
	const state = STATES[knob.state];
	return (
		<Paper
			variant="outlined"
			sx={{ p: 2, display: 'flex', gap: 2, alignItems: 'center' }}
		>
			<KnobPicture knob={knob} />
			<Box sx={{ minWidth: 0, flexGrow: 1 }}>
				<Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 0.5 }}>
					<Typography
						variant="subtitle1"
						sx={{ fontWeight: 600 }}
					>
						{knob.name}
					</Typography>
					<Chip
						size="small"
						label={I18n.t(state.text)}
						color={state.color}
					/>
					{/* a connected knob would come back at once and ask for a new code */}
					{!on ? (
						<Tooltip title={I18n.t('hk_Delete')}>
							<IconButton
								size="small"
								sx={{ ml: 'auto' }}
								aria-label={I18n.t('hk_Delete')}
								onClick={props.onDelete}
							>
								<IconDelete fontSize="small" />
							</IconButton>
						</Tooltip>
					) : null}
				</Box>
				{rows.map(([label, value]) => (
					<Typography
						key={label}
						variant="body2"
					>
						<span style={{ opacity: 0.65 }}>{I18n.t(label)}: </span>
						{value}
					</Typography>
				))}
			</Box>
		</Paper>
	);
}

/** A knob waits: type the code from its screen */
function Pairing(props: { onPair: (code: string) => Promise<boolean> }): React.JSX.Element {
	const [code, setCode] = useState('');
	const [busy, setBusy] = useState(false);
	const [wrong, setWrong] = useState(false);
	const ready = /^\s*\d{3}\s?\d{3}\s*$/.test(code) && !busy;
	const send = async (): Promise<void> => {
		setBusy(true);
		const ok = await props.onPair(code);
		setBusy(false);
		setWrong(!ok);
		if (ok) {
			setCode('');
		}
	};
	return (
		<Paper
			variant="outlined"
			sx={{ p: 2, borderColor: 'warning.main', borderWidth: 2 }}
		>
			<Typography
				variant="subtitle1"
				sx={{ fontWeight: 600 }}
			>
				{I18n.t('hk_A new knob wants to connect')}
			</Typography>
			<Typography
				variant="body2"
				sx={{ mb: 1.5 }}
			>
				{I18n.t('hk_Type the code')}
			</Typography>
			<Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start', flexWrap: 'wrap' }}>
				<TextField
					size="small"
					label={I18n.t('hk_Code on the knob')}
					value={code}
					error={wrong}
					helperText={wrong ? I18n.t('hk_Wrong code') : undefined}
					onChange={e => {
						setCode(e.target.value);
						setWrong(false);
					}}
					onKeyDown={e => {
						if (e.key === 'Enter' && ready) {
							void send();
						}
					}}
					slotProps={{ htmlInput: { maxLength: 7, inputMode: 'numeric', autoComplete: 'off' } }}
				/>
				<Button
					variant="contained"
					disabled={!ready}
					onClick={() => void send()}
				>
					{I18n.t('hk_Pair')}
				</Button>
			</Box>
		</Paper>
	);
}

function Overview(props: { socket: Socket; instance: string; alive: boolean }): React.JSX.Element {
	const { socket, instance, alive } = props;
	const [status, setStatus] = useState<Status | null>(null);
	const [paired, setPaired] = useState('');
	const [failed, setFailed] = useState('');
	const mounted = useRef(true);

	const load = useCallback(async (): Promise<void> => {
		try {
			const s = (await socket.sendTo(instance, 'status', {})) as unknown as Status | undefined;
			if (mounted.current && Array.isArray(s?.knobs)) {
				setStatus(s);
			}
		} catch {
			/* the adapter is restarting: the next round asks again */
		}
	}, [socket, instance]);

	useEffect(() => {
		mounted.current = true;
		if (!alive) {
			setStatus(null);
			return;
		}
		void load();
		const timer = setInterval(() => void load(), POLL_MS);
		return () => {
			mounted.current = false;
			clearInterval(timer);
		};
	}, [alive, load]);

	const pair = async (code: string): Promise<boolean> => {
		try {
			const r = (await socket.sendTo(instance, 'approve', { code })) as unknown as { name?: string } | undefined;
			if (!r?.name) {
				return false;
			}
			setPaired(r.name);
			await load();
			return true;
		} catch {
			return false;
		}
	};

	const remove = async (knob: KnobStatus): Promise<void> => {
		if (!window.confirm(I18n.t('hk_Delete knob %s?', knob.name))) {
			return;
		}
		setFailed('');
		let ok = false;
		try {
			const r = (await socket.sendTo(instance, 'deleteKnob', { id: knob.id })) as unknown as
				{ result?: string } | undefined;
			ok = !!r?.result;
		} catch {
			/* no answer: shown below */
		}
		if (!ok) {
			setFailed(knob.name);
		}
		await load();
	};

	if (!alive) {
		return <Alert severity="warning">{I18n.t('hk_Adapter not running')}</Alert>;
	}
	if (!status) {
		return <LinearProgress sx={{ width: '100%' }} />;
	}
	const order: KnobStatus['state'][] = ['online', 'offline', 'blocked'];
	const knobs = status.knobs
		.filter(k => k.state !== 'pairing')
		.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.name.localeCompare(b.name));
	const waiting = status.knobs.some(k => k.state === 'pairing');
	return (
		<Box sx={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 2 }}>
			{!status.listening ? (
				<Alert severity="error">{I18n.t('hk_Port %s not available', status.port)}</Alert>
			) : !status.announced ? (
				<Alert severity="error">{I18n.t('hk_Not announced')}</Alert>
			) : null}
			{waiting ? <Pairing onPair={pair} /> : null}
			{paired ? (
				<Alert
					severity="success"
					onClose={() => setPaired('')}
				>
					{I18n.t('hk_%s is paired', paired)}
				</Alert>
			) : null}
			{failed ? (
				<Alert
					severity="error"
					onClose={() => setFailed('')}
				>
					{I18n.t('hk_%s not deleted', failed)}
				</Alert>
			) : null}
			{knobs.length ? (
				<Box
					sx={{
						display: 'grid',
						gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))',
						gap: 2,
					}}
				>
					{knobs.map(k => (
						<KnobCard
							key={k.id}
							knob={k}
							onDelete={() => void remove(k)}
						/>
					))}
				</Box>
			) : null}
			{!waiting ? (
				<Alert severity="info">{I18n.t(knobs.length ? 'hk_Add another knob' : 'hk_No knob yet')}</Alert>
			) : null}
			{status.withoutRoom.length ? (
				<Alert severity="warning">{I18n.t('hk_Not on the knobs: %s', status.withoutRoom.join(', '))}</Alert>
			) : null}
			{status.warnings.length ? (
				<Alert severity="warning">
					{I18n.t('hk_Check the settings')}
					{status.warnings.map(w => (
						<div key={w}>{w}</div>
					))}
				</Alert>
			) : null}
			<Typography
				variant="body2"
				sx={{ opacity: 0.7 }}
			>
				{I18n.t('hk_%s devices in %s rooms', status.devices, status.rooms)}
			</Typography>
		</Box>
	);
}

class KnobOverview extends ConfigGeneric<ConfigGenericProps, ConfigGenericState> {
	renderItem(): React.JSX.Element {
		const { socket, adapterName, instance } = this.props.oContext;
		return (
			<Overview
				socket={socket}
				instance={`${adapterName}.${instance}`}
				alive={this.props.alive}
			/>
		);
	}
}

export default KnobOverview;
