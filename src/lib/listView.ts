/**
 * Order of the device list in the settings: as on the knobs, in groups by type, by name, or both.
 *
 * Only the view changes. The settings keep their order, as it is the order on the knobs.
 */

export interface ListView {
	/** One group for each device type */
	byType: boolean;
	/** Sorted by name (within the groups, if there are any) */
	byName: boolean;
}

export interface ListGroup {
	/** Device type of the group; empty if the list has no groups */
	type: string;
	/** Positions of the devices in the settings */
	items: number[];
}

/**
 * Groups and order of the list.
 *
 * @param devices - Devices of the settings
 * @param view - What the user chose
 * @param types - Device types in the order of the groups; devices of any other type come last
 * @param lang - Language for sorting names
 */
export function listGroups(
	devices: { name?: string; type?: string }[],
	view: ListView,
	types: string[],
	lang?: string,
): ListGroup[] {
	const items = devices.map((_, i) => i);
	if (view.byName) {
		const cmp = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' });
		const name = (i: number): string => (devices[i].name || '').trim();
		/* devices without a name at the end; the same name: order of the settings */
		items.sort((a, b) => Number(!name(a)) - Number(!name(b)) || cmp.compare(name(a), name(b)) || a - b);
	}
	if (!view.byType) {
		return items.length ? [{ type: '', items }] : [];
	}
	const groups = new Map<string, number[]>(types.map(t => [t, []]));
	for (const i of items) {
		const type = devices[i].type || '?';
		groups.set(type, [...(groups.get(type) ?? []), i]);
	}
	return [...groups].filter(([, list]) => list.length).map(([type, list]) => ({ type, items: list }));
}

/**
 * Device to select after one was deleted: the next one in the list as shown, or the one before it.
 *
 * @param groups - List before deleting
 * @param removed - Position of the deleted device in the settings
 * @returns Position after deleting (0 if the list is empty)
 */
export function selectAfterRemove(groups: ListGroup[], removed: number): number {
	const shown = groups.flatMap(g => g.items);
	const at = shown.indexOf(removed);
	const next = shown[at + 1] ?? shown[at - 1] ?? 0;
	return next > removed ? next - 1 : next;
}
