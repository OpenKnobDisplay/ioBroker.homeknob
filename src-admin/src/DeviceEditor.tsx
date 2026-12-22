/**
 * DeviceEditor – the devices of HomeKnob as a list on the left and the selected device on the right.
 *
 * The value is the array `devices` of the settings. The form on the right is a normal JSON-Config panel:
 * its items come from `schema.data.items` (written by tools/build-admin.mjs), so the object pickers, the room
 * picker and the rules which property belongs to which type are the same as everywhere in admin.
 */
import React from 'react';

import {
	Alert,
	Box,
	Checkbox,
	IconButton,
	List,
	ListItemButton,
	ListItemIcon,
	ListItemText,
	Tooltip,
	Typography,
} from '@mui/material';
import {
	Add as IconAdd,
	ArrowDownward as IconDown,
	ArrowUpward as IconUp,
	AutoAwesome as IconScene,
	Blinds as IconBlind,
	Bolt as IconEnergy,
	ContentCopy as IconCopy,
	Delete as IconDelete,
	Lightbulb as IconLight,
	LocalFireDepartment as IconGas,
	PowerSettingsNew as IconSwitch,
	Sensors as IconSensor,
	Star as IconStar,
	Thermostat as IconThermostat,
	WaterDrop as IconWater,
} from '@mui/icons-material';

import { I18n } from '@iobroker/gui-components';
import {
	ConfigGeneric,
	ConfigPanel,
	type ConfigGenericProps,
	type ConfigGenericState,
	type ConfigItemPanel,
} from '@iobroker/json-config';

import { watchRooms } from './rooms';

type Device = Record<string, unknown> & {
	enabled?: boolean;
	name?: string;
	type?: string;
	room?: string;
	favorite?: boolean;
};

interface DeviceEditorState extends ConfigGenericState {
	devices: Device[];
	selected: number;
	/** changes with every structural change, so the form on the right is built anew */
	iteration: number;
	roomNames: Record<string, string>;
}

/** Colours and icons of the device types, as on the knob */
const TYPES: Record<string, { color: string; Icon: typeof IconLight }> = {
	light: { color: '#FFB347', Icon: IconLight },
	switch: { color: '#4FD1C5', Icon: IconSwitch },
	blind: { color: '#7AA2FF', Icon: IconBlind },
	thermostat: { color: '#FF7043', Icon: IconThermostat },
	scene: { color: '#B388FF', Icon: IconScene },
	sensor: { color: '#66D19E', Icon: IconSensor },
	energy: { color: '#FFD54F', Icon: IconEnergy },
	gas: { color: '#F48FB1', Icon: IconGas },
	water: { color: '#4FC3F7', Icon: IconWater },
};

const NEW_DEVICE: Device = { enabled: true, name: '', type: 'light', room: '', favorite: false };

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

class DeviceEditor extends ConfigGeneric<ConfigGenericProps, DeviceEditorState> {
	private typingTimer: ReturnType<typeof setTimeout> | null = null;
	private endWatch: (() => void) | null = null;

	constructor(props: ConfigGenericProps) {
		super(props);
		this.state = {
			...this.state,
			devices: this.devicesOf(props.data),
			selected: 0,
			iteration: 0,
			roomNames: {},
		};
	}

	private devicesOf(data: Record<string, any>): Device[] {
		const v = ConfigGeneric.getValue(data, this.props.attr || 'devices') as unknown;
		return Array.isArray(v) ? (v as Device[]) : [];
	}

	async componentDidMount(): Promise<void> {
		await super.componentDidMount();
		this.endWatch = watchRooms(this.props.oContext.socket, enums => {
			if (!enums) {
				return; /* without room names the list shows the ids */
			}
			const lang = I18n.getLanguage();
			const roomNames: Record<string, string> = {};
			for (const [id, obj] of Object.entries(enums)) {
				const n = obj?.common?.name;
				roomNames[id] = typeof n === 'string' ? n : (n?.[lang] ?? n?.en ?? id.split('.').pop() ?? id);
			}
			/* new iteration: the room picker of the form reads its list only once */
			this.setState(s => ({ roomNames, iteration: s.iteration + 1 }));
		});
	}

	componentDidUpdate(prevProps: ConfigGenericProps): void {
		/* changed outside, e.g. by "Add device" or the import: take it over */
		const next = this.devicesOf(this.props.data);
		if (this.devicesOf(prevProps.data) !== next && JSON.stringify(next) !== JSON.stringify(this.state.devices)) {
			const added = next.length > this.state.devices.length;
			this.setState({
				devices: next,
				selected: added ? next.length - 1 : Math.min(this.state.selected, Math.max(0, next.length - 1)),
				iteration: this.state.iteration + 1,
			});
		}
	}

	componentWillUnmount(): void {
		this.endWatch?.();
		this.endWatch = null;
		if (this.typingTimer) {
			clearTimeout(this.typingTimer);
			this.typingTimer = null;
		}
		super.componentWillUnmount();
	}

	/** Hands the new list to JSON-Config; while typing only every 300 ms */
	private store(devices: Device[], structural: boolean): void {
		this.setState(
			s => ({ devices, iteration: structural ? s.iteration + 1 : s.iteration }),
			() => {
				if (this.typingTimer) {
					clearTimeout(this.typingTimer);
				}
				this.typingTimer = setTimeout(
					() => {
						this.typingTimer = null;
						void this.onChange(this.props.attr || 'devices', this.state.devices);
					},
					structural ? 0 : 300,
				);
			},
		);
	}

	private add = (): void => {
		const devices = [...this.state.devices, clone(NEW_DEVICE)];
		this.setState({ selected: devices.length - 1 });
		this.store(devices, true);
	};

	private duplicate = (): void => {
		const src = this.state.devices[this.state.selected];
		if (!src) {
			return;
		}
		const copy = clone(src);
		delete copy.id; /* the adapter gives a new id */
		copy.name = `${src.name || ''} 2`.trim();
		const devices = [...this.state.devices];
		devices.splice(this.state.selected + 1, 0, copy);
		this.setState({ selected: this.state.selected + 1 });
		this.store(devices, true);
	};

	private remove = (): void => {
		const i = this.state.selected;
		const dev = this.state.devices[i];
		if (!dev || !window.confirm(I18n.t('hk_Delete device %s?', dev.name || I18n.t('hk_unnamed')))) {
			return;
		}
		const devices = this.state.devices.filter((_, j) => j !== i);
		this.setState({ selected: Math.max(0, Math.min(i, devices.length - 1)) });
		this.store(devices, true);
	};

	private move = (dir: -1 | 1) => (): void => {
		const i = this.state.selected;
		const j = i + dir;
		if (j < 0 || j >= this.state.devices.length) {
			return;
		}
		const devices = [...this.state.devices];
		[devices[i], devices[j]] = [devices[j], devices[i]];
		this.setState({ selected: j });
		this.store(devices, true);
	};

	private toggle =
		(i: number) =>
		(e: React.ChangeEvent<HTMLInputElement>): void => {
			const devices = clone(this.state.devices);
			devices[i].enabled = e.target.checked;
			this.store(devices, false);
		};

	/** Active device that the knobs do not show: no room and no favourite. */
	private static homeless(dev: Device): boolean {
		return dev.enabled !== false && !dev.room && !dev.favorite;
	}

	private roomOf(dev: Device): string {
		const r = dev.room || '';
		return r ? this.state.roomNames[r] || r.split('.').pop() || r : I18n.t('hk_no room');
	}

	private renderList(): React.JSX.Element {
		const { devices, selected } = this.state;
		return (
			<Box
				sx={{
					width: { xs: '100%', md: 300 },
					flexShrink: 0,
					display: 'flex',
					flexDirection: 'column',
					borderRight: { md: '1px solid' },
					borderColor: { md: 'divider' },
				}}
			>
				<Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.5 }}>
					<Typography
						variant="subtitle2"
						sx={{ flexGrow: 1 }}
					>
						{I18n.t('hk_%s devices', devices.length)}
					</Typography>
					<Tooltip title={I18n.t('hk_New device')}>
						<IconButton
							size="small"
							onClick={this.add}
						>
							<IconAdd />
						</IconButton>
					</Tooltip>
					<Tooltip title={I18n.t('hk_Duplicate')}>
						<span>
							<IconButton
								size="small"
								disabled={!devices.length}
								onClick={this.duplicate}
							>
								<IconCopy fontSize="small" />
							</IconButton>
						</span>
					</Tooltip>
					<Tooltip title={I18n.t('hk_Move up')}>
						<span>
							<IconButton
								size="small"
								disabled={selected <= 0}
								onClick={this.move(-1)}
							>
								<IconUp fontSize="small" />
							</IconButton>
						</span>
					</Tooltip>
					<Tooltip title={I18n.t('hk_Move down')}>
						<span>
							<IconButton
								size="small"
								disabled={selected >= devices.length - 1}
								onClick={this.move(1)}
							>
								<IconDown fontSize="small" />
							</IconButton>
						</span>
					</Tooltip>
					<Tooltip title={I18n.t('hk_Delete')}>
						<span>
							<IconButton
								size="small"
								disabled={!devices.length}
								onClick={this.remove}
							>
								<IconDelete fontSize="small" />
							</IconButton>
						</span>
					</Tooltip>
				</Box>
				{devices.some(DeviceEditor.homeless) ? (
					<Alert
						severity="warning"
						sx={{ mx: 1, mb: 1 }}
					>
						{I18n.t('hk_%s devices without room', devices.filter(DeviceEditor.homeless).length)}
					</Alert>
				) : null}
				<List
					dense
					sx={{ overflowY: 'auto', maxHeight: { md: 'calc(100vh - 300px)' }, minHeight: 120 }}
				>
					{devices.map((dev, i) => {
						const t = TYPES[dev.type || ''] || TYPES.switch;
						return (
							<ListItemButton
								key={i}
								selected={i === selected}
								onClick={() => this.setState({ selected: i })}
								sx={{ opacity: dev.enabled === false ? 0.5 : 1, pr: 0.5 }}
							>
								<ListItemIcon sx={{ minWidth: 34 }}>
									<t.Icon sx={{ color: i === selected ? 'inherit' : t.color }} />
								</ListItemIcon>
								<ListItemText
									primary={dev.name || I18n.t('hk_unnamed')}
									secondary={this.roomOf(dev)}
									slotProps={{
										primary: { noWrap: true },
										secondary: {
											noWrap: true,
											sx:
												DeviceEditor.homeless(dev) && i !== selected
													? { color: 'warning.main' }
													: undefined,
										},
									}}
								/>
								{dev.favorite ? <IconStar sx={{ fontSize: 16, color: '#FFB347', mr: 0.5 }} /> : null}
								<Tooltip title={I18n.t('hk_Active')}>
									<Checkbox
										size="small"
										checked={dev.enabled !== false}
										onClick={e => e.stopPropagation()}
										onChange={this.toggle(i)}
									/>
								</Tooltip>
							</ListItemButton>
						);
					})}
					{!devices.length ? (
						<Typography
							variant="body2"
							sx={{ p: 2, opacity: 0.7 }}
						>
							{I18n.t('hk_No devices yet')}
						</Typography>
					) : null}
				</List>
			</Box>
		);
	}

	/**
	 * The form has only part of the width, but JSON-Config chooses the column widths by the width of the
	 * window: shift them one step, so a field that takes a third of a wide window takes half of the form.
	 */
	private static narrower(it: Record<string, any>): Record<string, any> {
		const out = { ...it };
		const xs = it.xs ?? 12;
		out.sm = xs;
		out.md = it.sm ?? xs;
		out.lg = it.md ?? it.sm ?? xs;
		out.xl = it.lg ?? it.md ?? it.sm ?? xs;
		return out;
	}

	/** Shows the default of a field (e.g. "No conversion") as long as the device has no value for it */
	private static withDefaults(dev: Device, items: Record<string, any>[]): Device {
		const shown: Device = { ...dev };
		for (const it of items) {
			if (it.attr && shown[it.attr] === undefined && it.default !== undefined) {
				shown[it.attr] = it.default;
			}
		}
		return shown;
	}

	private renderForm(): React.JSX.Element | null {
		const { devices, selected, iteration } = this.state;
		const dev = devices[selected];
		if (!dev) {
			return null;
		}
		/* the fields of one device, from tools/build-admin.mjs (`items` is not allowed for custom) */
		const list = (this.props.schema as { data?: { items?: Record<string, any>[] } }).data?.items || [];
		const schema: ConfigItemPanel = {
			type: 'panel',
			items: Object.fromEntries(list.filter(it => it.attr).map(it => [it.attr, DeviceEditor.narrower(it)])),
			style: { marginTop: 4 },
		} as ConfigItemPanel;
		return (
			<ConfigPanel
				key={`${selected}-${iteration}`}
				oContext={this.props.oContext}
				index={selected + iteration * 10000}
				arrayIndex={selected}
				changed={this.props.changed}
				expertMode={this.props.expertMode}
				globalData={this.props.data}
				common={this.props.common}
				alive={this.props.alive}
				themeName={this.props.themeName}
				data={DeviceEditor.withDefaults(dev, list)}
				custom
				schema={schema}
				originalData={this.props.originalData}
				onChange={(attr: string | Record<string, any> | undefined, value?: unknown) => {
					if (typeof attr === 'string' && attr) {
						const next = clone(this.state.devices);
						next[selected][attr] = value;
						this.store(next, false);
					}
				}}
				onError={(_attr: string | undefined, error?: string) =>
					this.onError(this.props.attr || 'devices', error)
				}
				onHiddenChanged={this.props.onHiddenChanged}
				customComponents={this.props.customComponents}
			/>
		);
	}

	renderItem(): React.JSX.Element {
		return (
			<Box
				sx={{
					display: 'flex',
					flexDirection: { xs: 'column', md: 'row' },
					width: '100%',
					border: '1px solid',
					borderColor: 'divider',
					borderRadius: 1,
					minHeight: 360,
				}}
			>
				{this.renderList()}
				<Box sx={{ flexGrow: 1, minWidth: 0, px: 2, pb: 2 }}>
					{this.renderForm() || (
						<Typography sx={{ p: 2, opacity: 0.7 }}>{I18n.t('hk_Select a device')}</Typography>
					)}
				</Box>
			</Box>
		);
	}
}

export default DeviceEditor;
