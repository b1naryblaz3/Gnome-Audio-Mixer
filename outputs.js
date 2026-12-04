// Saved sink names survive reconnects and reboots; numeric GVC IDs do not.
export function quickOutputState(outputs, names, labels, currentName, fallbackNames = [], fallbackLabels = []) {
    const configured = Boolean(names[0] && names[1] && names[0] !== names[1]);
    const presets = [0, 1].map(slot => {
        const name = names[slot] ?? '';
        const fallbackName = fallbackNames[slot] ?? '';
        const preferred = outputs.find(output => output.name === name);
        const fallback = outputs.find(output => output.name === fallbackName);
        const effective = preferred ?? (configured ? fallback : undefined);
        return {
            name,
            label: preferred?.label || labels[slot] || name || 'Not selected',
            preferredAvailable: Boolean(preferred),
            fallbackName,
            fallbackLabel: fallback?.label || fallbackLabels[slot] || fallbackName || 'None',
            fallbackAvailable: Boolean(fallback),
            targetName: effective?.name ?? '',
            targetLabel: effective?.label ?? '',
            available: Boolean(effective),
            usingFallback: Boolean(effective && !preferred),
            // A fallback may still be playing after the preferred device reconnects.
            currentLabel: outputs.find(output => output.name === currentName)?.label ?? '',
            active: Boolean(currentName && (name === currentName ||
                (configured && fallbackName === currentName))),
        };
    });
    const targetSlot = presets[0].active ? 1 : presets[1].active ? 0
        : presets[0].available ? 0 : 1;
    return {presets, targetSlot, canSwitch: configured && presets[targetSlot].available};
}
