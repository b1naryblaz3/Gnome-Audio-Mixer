// Sink names survive reconnects and reboots; numeric GVC IDs do not.
export function quickOutputState(outputs, names, labels, currentName, previousFallback = null) {
    const savedNames = [names[0] ?? '', names[1] ?? ''];
    const configured = savedNames.every(Boolean) && savedNames[0] !== savedNames[1];
    const savedOutputs = savedNames.map(name => outputs.find(output => output.name === name));
    const missingSlot = savedOutputs.findIndex(output => !output);
    let replacement;
    let fallback = null;

    // Substitute only when one of two configured presets is missing. An
    // explicitly active alternative wins; remember it while toggling back.
    if (configured && missingSlot >= 0 && savedOutputs[1 - missingSlot]) {
        const alternatives = outputs.filter(output => !savedNames.includes(output.name));
        const bluetooth = alternatives.filter(output => output.name.startsWith('bluez_output.'));
        const savedName = savedNames[missingSlot];
        replacement = alternatives.find(output => output.name === currentName) ??
            (previousFallback?.savedName === savedName
                ? alternatives.find(output => output.name === previousFallback.name)
                : undefined) ??
            (bluetooth.length === 1 ? bluetooth[0] : undefined) ??
            (alternatives.length === 1 ? alternatives[0] : undefined);
        if (replacement)
            fallback = {savedName, name: replacement.name};
    }

    const presets = savedNames.map((name, slot) => {
        const savedOutput = savedOutputs[slot];
        const temporary = slot === missingSlot ? replacement : undefined;
        const effective = savedOutput ?? temporary;
        return {
            name,
            label: savedOutput?.label || labels[slot] || name || 'Not selected',
            targetName: effective?.name ?? '',
            targetLabel: effective?.label ?? '',
            available: Boolean(effective),
            active: Boolean(effective) && effective.name === currentName,
            temporary: Boolean(temporary),
        };
    });
    const targetSlot = presets[0].active ? 1 : presets[1].active ? 0
        : presets[0].available ? 0 : 1;
    return {presets, targetSlot, canSwitch: configured && presets[targetSlot].available, fallback};
}
