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
	Chip,
	IconButton,
	List,
	ListItemButton,
	ListItemIcon,
	ListItemText,
	ListSubheader,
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

import { type ListGroup, type ListView, listGroups, selectAfterRemove } from '../../src/lib/listView';
import { TYPE_COLORS } from '../../src/lib/preview';
import DevicePreview from './DevicePreview';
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
	/** unit of each state used by the selected device; '' = its object has none, null = no such state */
	units: Record<string, string | null>;
	view: ListView;
}

/** Colours of the device types as on the knob, and their icons in the list */
const TYPES: Record<string, { color: string; Icon: typeof IconLight }> = {
	light: { color: TYPE_COLORS.light, Icon: IconLight },
	switch: { color: TYPE_COLORS.switch, Icon: IconSwitch },
	blind: { color: TYPE_COLORS.blind, Icon: IconBlind },
	thermostat: { color: TYPE_COLORS.thermostat, Icon: IconThermostat },
	scene: { color: TYPE_COLORS.scene, Icon: IconScene },
	sensor: { color: TYPE_COLORS.sensor, Icon: IconSensor },
	energy: { color: TYPE_COLORS.energy, Icon: IconEnergy },
	gas: { color: TYPE_COLORS.gas, Icon: IconGas },
	water: { color: TYPE_COLORS.water, Icon: IconWater },
};

/** Fields for the unit of a state: `p_<property>_unitIn` belongs to the state in `p_<property>` */
const UNIT_FIELD = /^(p_.+)_unitIn$/;

/** The browser remembers how the user wants to see the list */
const VIEW_KEY = 'homeknob.deviceList';

function loadView(): ListView {
	try {
		const v = JSON.parse(window.localStorage.getItem(VIEW_KEY) || '{}') as Partial<ListView> | null;
		return { byType: v?.byType === true, byName: v?.byName === true };
	} catch {
		return { byType: false, byName: false };
	}
}

const NEW_DEVICE: Device = { enabled: true, name: '', type: 'light', room: '', favorite: false };

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

class DeviceEditor extends ConfigGeneric<ConfigGenericProps, DeviceEditorState> {
	private typingTimer: ReturnType<typeof setTimeout> | null = null;
	private endWatch: (() => void) | null = null;
	/** states whose units were read last, see loadUnits() */
	private unitStates = '';
	private readonly selectedRow = React.createRef<HTMLDivElement>();
	/** what the user typed into the unit fields of the selected device, so an emptied field stays empty */
	private typedUnits: Record<string, string> = {};

	constructor(props: ConfigGenericProps) {
		super(props);
		this.state = {
			...this.state,
			devices: this.devicesOf(props.data),
			selected: 0,
			iteration: 0,
			roomNames: {},
			units: {},
			view: loadView(),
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
		this.loadUnits();
	}

	/** Reads the units of the states of the selected device from their objects, if the device or its states changed */
	private loadUnits(): void {
		const dev = this.state.devices[this.state.selected] || {};
		const ids = this.formItems()
			.map(it => dev[UNIT_FIELD.exec(it.attr || '')?.[1] || ''])
			.filter((id): id is string => typeof id === 'string' && !!id);
		const key = JSON.stringify([this.state.selected, ids]);
		if (key === this.unitStates) {
			return;
		}
		this.unitStates = key;
		void Promise.all(
			ids.map(async (id): Promise<[string, string | null]> => {
				try {
					const obj = await this.props.oContext.socket.getObject(id);
					const unit = (obj?.common as { unit?: unknown } | undefined)?.unit;
					return [id, obj ? (typeof unit === 'string' ? unit.trim() : '') : null];
				} catch {
					return [id, null];
				}
			}),
		).then(list => {
			if (key === this.unitStates) {
				this.setState({ units: Object.fromEntries(list) });
			}
		});
	}

	/**
	 * Fills the unit fields with the units of the ioBroker objects and explains where each one comes from. Only a unit
	 * that differs from the object is stored (see onChange of the form), so later changes of the object still count.
	 */
	private withUnits(dev: Device, items: Record<string, any>[]): { dev: Device; items: Record<string, any>[] } {
		const shown: Device = { ...dev };
		const list = items.map(it => {
			const state = UNIT_FIELD.exec(it.attr || '')?.[1];
			if (!state) {
				return it;
			}
			const id = dev[state] as string | undefined;
			const unit = id ? this.state.units[id] : undefined;
			const own = (dev[it.attr] as string | undefined) || '';
			shown[it.attr] = this.typedUnits[it.attr] ?? (own || unit || '');
			let help: string;
			if (!id) {
				help = I18n.t('hk_unit no state');
			} else if (unit === undefined) {
				help = ''; /* still reading */
			} else if (unit === null) {
				help = I18n.t('hk_unit state missing');
			} else if (own && own !== unit) {
				help = unit ? I18n.t('hk_unit own, object has %s', unit) : I18n.t('hk_unit own');
			} else {
				help = I18n.t(unit ? 'hk_unit from object' : 'hk_unit missing');
			}
			return { ...it, help };
		});
		return { dev: shown, items: list };
	}

	/** The fields of one device, from tools/build-admin.mjs (`items` is not allowed for custom) */
	private formItems(): Record<string, any>[] {
		return (this.props.schema as { data?: { items?: Record<string, any>[] } }).data?.items || [];
	}

	componentDidUpdate(prevProps: ConfigGenericProps, prevState: DeviceEditorState): void {
		if (prevState.selected !== this.state.selected || prevState.iteration !== this.state.iteration) {
			this.typedUnits = {};
		}
		/* a new device or another order can put the selected one out of sight */
		if (prevState.selected !== this.state.selected || prevState.view !== this.state.view) {
			this.selectedRow.current?.scrollIntoView({ block: 'nearest' });
		}
		this.loadUnits();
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
		this.setState({ selected: selectAfterRemove(this.groups(), i) });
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

	/** The list as it is shown */
	private groups(): ListGroup[] {
		return listGroups(this.state.devices, this.state.view, Object.keys(TYPES), I18n.getLanguage());
	}

	private toggleView = (key: keyof ListView) => (): void => {
		const view = { ...this.state.view, [key]: !this.state.view[key] };
		this.setState({ view });
		try {
			window.localStorage.setItem(VIEW_KEY, JSON.stringify(view));
		} catch {
			/* the choice then lasts until the page is closed */
		}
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
		if (r) {
			return this.state.roomNames[r] || r.split('.').pop() || r;
		}
		return I18n.t(dev.favorite ? 'hk_no room, favourite' : 'hk_no room');
	}

	private renderRow(i: number): React.JSX.Element {
		const { selected } = this.state;
		const dev = this.state.devices[i];
		const t = TYPES[dev.type || ''] || TYPES.switch;
		return (
			<ListItemButton
				key={i}
				ref={i === selected ? this.selectedRow : undefined}
				selected={i === selected}
				onClick={() => this.setState({ selected: i })}
				sx={{ opacity: dev.enabled === false ? 0.5 : 1, pr: 0.5, scrollMarginTop: 36 }}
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
								i === selected
									? { color: 'inherit', opacity: 0.8 }
									: DeviceEditor.homeless(dev)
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
						sx={i === selected ? { '&, &.Mui-checked': { color: 'inherit' } } : undefined}
					/>
				</Tooltip>
			</ListItemButton>
		);
	}

	private renderList(): React.JSX.Element {
		const { devices, selected, view } = this.state;
		/* the arrows change the order on the knobs, so they need the list in this order */
		const sorted = view.byType || view.byName;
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
					<Tooltip title={I18n.t(sorted ? 'hk_Move needs knob order' : 'hk_Move up')}>
						<span>
							<IconButton
								size="small"
								disabled={sorted || selected <= 0}
								onClick={this.move(-1)}
							>
								<IconUp fontSize="small" />
							</IconButton>
						</span>
					</Tooltip>
					<Tooltip title={I18n.t(sorted ? 'hk_Move needs knob order' : 'hk_Move down')}>
						<span>
							<IconButton
								size="small"
								disabled={sorted || selected >= devices.length - 1}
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
				<Box sx={{ display: 'flex', gap: 1, px: 1, pb: 1 }}>
					{(['byType', 'byName'] as const).map(key => (
						<Tooltip
							key={key}
							title={I18n.t('hk_Only this list')}
						>
							<Chip
								size="small"
								label={I18n.t(key === 'byType' ? 'hk_By type' : 'hk_A–Z')}
								color={view[key] ? 'primary' : 'default'}
								variant={view[key] ? 'filled' : 'outlined'}
								aria-pressed={view[key]}
								onClick={this.toggleView(key)}
							/>
						</Tooltip>
					))}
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
					disablePadding /* otherwise rows shine through above the heading of a group */
					sx={{ overflowY: 'auto', maxHeight: { md: 'calc(100vh - 300px)' }, minHeight: 120 }}
				>
					{this.groups().map(g => (
						<React.Fragment key={g.type}>
							{g.type ? (
								<ListSubheader sx={{ lineHeight: '32px', bgcolor: 'background.paper' }}>
									{TYPES[g.type] ? I18n.t(`hk_type ${g.type}`) : g.type} ({g.items.length})
								</ListSubheader>
							) : null}
							{g.items.map(i => this.renderRow(i))}
						</React.Fragment>
					))}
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

	/** Name of the room on the knobs: the own name from the list of rooms, else the one of ioBroker */
	private knobRoom(dev: Device): string {
		const id = dev.room || '';
		const rooms = (this.props.data as { rooms?: unknown }).rooms;
		const row = Array.isArray(rooms)
			? (rooms as { enum?: string; name?: string }[]).find(r => id && r.enum === id)
			: undefined;
		return row?.name?.trim() || (id ? this.state.roomNames[id] || id.split('.').pop() || '' : '');
	}

	private renderPreview(): React.JSX.Element | null {
		const dev = this.state.devices[this.state.selected];
		return dev ? (
			<Box sx={{ display: 'flex', justifyContent: 'center', pt: 2 }}>
				<DevicePreview
					key={this.state.selected}
					device={dev}
					room={this.knobRoom(dev)}
					socket={this.props.oContext.socket}
				/>
			</Box>
		) : null;
	}

	private renderForm(): React.JSX.Element | null {
		const { devices, selected, iteration } = this.state;
		const dev = devices[selected];
		if (!dev) {
			return null;
		}
		const { dev: shown, items: list } = this.withUnits(dev, this.formItems());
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
				data={DeviceEditor.withDefaults(shown, list)}
				custom
				schema={schema}
				originalData={this.props.originalData}
				onChange={(attr: string | Record<string, any> | undefined, value?: unknown) => {
					if (typeof attr === 'string' && attr) {
						const next = clone(this.state.devices);
						if (UNIT_FIELD.test(attr)) {
							const unit = this.state.units[next[selected][attr.replace(UNIT_FIELD, '$1')] as string];
							const typed = typeof value === 'string' ? value : '';
							this.typedUnits[attr] = typed;
							next[selected][attr] = typed.trim() === unit ? '' : typed;
						} else {
							next[selected][attr] = value;
							/* another state: an own unit belonged to the old one, show the unit of the new one */
							delete this.typedUnits[`${attr}_unitIn`];
							if (next[selected][`${attr}_unitIn`]) {
								next[selected][`${attr}_unitIn`] = '';
							}
						}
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
					{this.renderPreview()}
					{this.renderForm() || (
						<Typography sx={{ p: 2, opacity: 0.7 }}>{I18n.t('hk_Select a device')}</Typography>
					)}
				</Box>
			</Box>
		);
	}
}

export default DeviceEditor;
