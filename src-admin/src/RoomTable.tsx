/**
 * RoomTable – the table of the rooms with an up-to-date list of the ioBroker rooms (see rooms.ts).
 *
 * The table itself is the one of JSON-Config; `schema.data.items` holds it (written by tools/build-admin.mjs).
 */
import React from 'react';

import { LinearProgress } from '@mui/material';
import {
	ConfigGeneric,
	ConfigPanel,
	type ConfigGenericProps,
	type ConfigGenericState,
	type ConfigItemPanel,
} from '@iobroker/json-config';

import { watchRooms } from './rooms';

interface RoomTableState extends ConfigGenericState {
	/** counts the changes of the rooms, so the pickers are built anew; 0 = not read yet */
	version: number;
}

class RoomTable extends ConfigGeneric<ConfigGenericProps, RoomTableState> {
	private endWatch: (() => void) | null = null;

	constructor(props: ConfigGenericProps) {
		super(props);
		this.state = { ...this.state, version: 0 };
	}

	async componentDidMount(): Promise<void> {
		await super.componentDidMount();
		this.endWatch = watchRooms(this.props.oContext.socket, () => this.setState(s => ({ version: s.version + 1 })));
	}

	componentWillUnmount(): void {
		this.endWatch?.();
		this.endWatch = null;
		super.componentWillUnmount();
	}

	renderItem(): React.JSX.Element {
		if (!this.state.version) {
			return <LinearProgress sx={{ width: '100%' }} />;
		}
		const items = (this.props.schema as { data?: { items?: ConfigItemPanel['items'] } }).data?.items || {};
		return (
			<ConfigPanel
				{...this.props}
				key={this.state.version}
				attr={undefined}
				schema={{ type: 'panel', items, style: { width: '100%' } } as ConfigItemPanel}
			/>
		);
	}
}

export default RoomTable;
