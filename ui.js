import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Slider from 'resource:///org/gnome/shell/ui/slider.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {
    normalVolume,
    setStreamLevel,
    setStreamMuted,
    streamMuted,
    streamVolume,
    toggleStreamMute,
} from './audio.js';

const MASTER_SCROLL_STEP = 0.05;
const PRIMARY_BUTTON = Clutter.BUTTON_PRIMARY ?? 1;
const SECONDARY_BUTTON = Clutter.BUTTON_SECONDARY ?? 3;
const MIDDLE_BUTTON = Clutter.BUTTON_MIDDLE ?? 2;
const PRIMARY_BUTTON_MASK = St.ButtonMask.PRIMARY ?? St.ButtonMask.ONE;
const MIDDLE_BUTTON_MASK = St.ButtonMask.MIDDLE ?? St.ButtonMask.TWO;

function clamp(value, min = 0, max = 1) {
    return Math.max(min, Math.min(max, value));
}

const VolumeRow = GObject.registerClass(
class VolumeRow extends PopupMenu.PopupBaseMenuItem {
    _init(params) {
        super._init({reactive: false, can_focus: false});

        this._streams = params.streams;
        this._control = params.control;
        this._maximum = params.maximum;
        this._key = params.key ?? null;
        this._name = params.name;
        this._onVolumeChanged = params.onVolumeChanged ?? null;
        this.add_style_class_name('app-volume-row');

        const iconParams = {style_class: 'popup-menu-icon app-volume-icon'};
        if (params.gicon)
            iconParams.gicon = params.gicon;
        else
            iconParams.icon_name = params.iconName ?? 'audio-x-generic-symbolic';

        this._iconButton = new St.Button({
            can_focus: true,
            reactive: true,
            track_hover: true,
            button_mask: PRIMARY_BUTTON_MASK | MIDDLE_BUTTON_MASK,
            accessible_name: `Mute ${params.name}`,
            style_class: 'app-volume-icon-button',
            child: new St.Icon(iconParams),
        });
        this._iconButton.connect('clicked', () => this._toggleMute());
        this.add_child(this._iconButton);

        const label = new St.Label({
            text: params.name,
            style_class: 'app-volume-label',
            y_align: Clutter.ActorAlign.CENTER,
            x_align: Clutter.ActorAlign.START,
        });
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        label.clutter_text.single_line_mode = true;
        this.add_child(label);

        this._slider = new Slider.Slider(0);
        this._slider.x_expand = true;
        this._slider.y_align = Clutter.ActorAlign.CENTER;
        this._slider.maximum_value = this._maximum;
        this._slider.accessible_name = `${params.name} volume`;
        this._sliderChangedId = this._slider.connect(
            'notify::value', () => this._sliderChanged());
        this.add_child(this._slider);

        for (const stream of this._streams) {
            stream.connectObject(
                'notify::volume', () => this._sync(),
                'notify::is-muted', () => this._sync(),
                this
            );
        }
        this._sync();
    }

    _allMuted() {
        return this._streams.length > 0 &&
            this._streams.every(stream => streamMuted(stream));
    }

    _toggleMute() {
        const mute = !this._allMuted();
        for (const stream of this._streams)
            setStreamMuted(stream, mute, this._control);
    }

    _sliderChanged() {
        const level = clamp(this._slider.value, 0, this._maximum);
        for (const stream of this._streams)
            setStreamLevel(stream, level, this._control);
        if (this._key && this._onVolumeChanged)
            this._onVolumeChanged(this._key, level);
    }

    _sync() {
        if (!this._streams.length)
            return;

        let audibleTotal = 0;
        let audibleCount = 0;
        for (const stream of this._streams) {
            const current = streamVolume(stream);
            if (!streamMuted(stream)) {
                audibleTotal += current;
                audibleCount++;
            }
        }

        const normal = normalVolume(this._control);
        const shownLevel = audibleCount ? audibleTotal / audibleCount / normal : 0;

        this._slider.block_signal_handler(this._sliderChangedId);
        this._slider.value = clamp(shownLevel, 0, this._maximum);
        this._slider.unblock_signal_handler(this._sliderChangedId);
        const allMuted = this._allMuted();
        this._iconButton.opacity = allMuted ? 160 : 255;
        this._iconButton.accessible_name = `${allMuted ? 'Unmute' : 'Mute'} ${this._name}`;
    }

    destroy() {
        // connectObject() tracks this row as the signal owner, so destroying
        // the row disconnects the stream handlers automatically. Avoid
        // touching a stream that may already have been removed/disposed.
        this._streams = [];
        this._onVolumeChanged = null;
        super.destroy();
    }
});

export const MixerButton = GObject.registerClass(
class MixerButton extends PanelMenu.Button {
    _init(control, onAppVolumeChanged, onSwitchOutput, onSelectOutputPreset) {
        super._init(0.0, 'App Volume Mixer', false);

        this._control = control;
        this._onAppVolumeChanged = onAppVolumeChanged;
        this._onSwitchOutput = onSwitchOutput;
        this._onSelectOutputPreset = onSelectOutputPreset;
        this._master = null;
        this._maximum = 1;
        this._middleClickGesture = null;
        this._outputClickGesture = null;
        this._scrollController = null;

        // GNOME 50+ uses a ClickGesture internally. Restrict the built-in
        // menu gesture to primary click, then handle middle-click mute with a
        // second public gesture. GNOME 49 falls back to vfunc_event().
        if (this._clickGesture?.set_required_button &&
            typeof Clutter.ClickGesture === 'function') {
            this._clickGesture.set_required_button(PRIMARY_BUTTON);
            this._middleClickGesture = new Clutter.ClickGesture();
            this._middleClickGesture.set_required_button(MIDDLE_BUTTON);
            this._middleClickGesture.set_recognize_on_press(true);
            this._middleClickGesture.connect('recognize', () => {
                toggleStreamMute(this._master, this._control);
            });
            this.add_action(this._middleClickGesture);
            this._outputClickGesture = new Clutter.ClickGesture();
            this._outputClickGesture.set_required_button(SECONDARY_BUTTON);
            this._outputClickGesture.set_recognize_on_press(true);
            this._outputClickGesture.connect('recognize', () => this._onSwitchOutput());
            this.add_action(this._outputClickGesture);
        }

        this._panelIcon = new St.Icon({
            icon_name: 'audio-volume-high-symbolic',
            style_class: 'system-status-icon',
        });
        this._presetLabel = new St.Label({
            text: '–',
            style_class: 'app-volume-preset-number',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const panelBox = new St.BoxLayout({style_class: 'app-volume-panel-box'});
        panelBox.add_child(this._panelIcon);
        panelBox.add_child(this._presetLabel);
        this.add_child(panelBox);
        this._setupScrollHandling();
    }

    _setupScrollHandling() {
        // GNOME 51 uses ScrollController for actor scrolling. Keep the legacy
        // event path for GNOME 49/50 so one build supports all three.
        if (typeof Clutter.ScrollController === 'function' &&
            Clutter.ScrollControllerFlags) {
            this._scrollController = new Clutter.ScrollController({
                flags: Clutter.ScrollControllerFlags.SCROLL_VERTICAL |
                    Clutter.ScrollControllerFlags.PHYSICAL_DIRECTION,
            });
            this._scrollController.connect(
                'scroll',
                (_controller, _sprite, _source, _dx, dy) => {
                    this._adjustMasterVolume(-dy);
                }
            );
            this.add_action(this._scrollController);
        } else {
            this.connect('scroll-event', (_actor, event) => this._legacyScroll(event));
        }
    }

    vfunc_event(event) {
        if (!this._middleClickGesture &&
            event.type() === Clutter.EventType.BUTTON_PRESS) {
            const button = event.get_button();
            if (button === SECONDARY_BUTTON) {
                this._onSwitchOutput();
                return Clutter.EVENT_STOP;
            }
            if (button === MIDDLE_BUTTON) {
                toggleStreamMute(this._master, this._control);
                return Clutter.EVENT_STOP;
            }
            if (!this._clickGesture && button === PRIMARY_BUTTON) {
                this.menu.toggle();
                return Clutter.EVENT_STOP;
            }
        } else if (event.type() === Clutter.EventType.TOUCH_BEGIN &&
            !this._clickGesture) {
            this.menu.toggle();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _adjustMasterVolume(steps) {
        if (Math.abs(steps) <= 0.01 || !this._master)
            return false;

        const current = streamVolume(this._master) / normalVolume(this._control);
        setStreamLevel(this._master,
            clamp(current + steps * MASTER_SCROLL_STEP, 0, this._maximum),
            this._control);
        return true;
    }

    _legacyScroll(event) {
        if (event.get_flags() & Clutter.EventFlags.FLAG_POINTER_EMULATED)
            return Clutter.EVENT_PROPAGATE;

        let steps = 0;
        const direction = event.get_scroll_direction();
        if (direction === Clutter.ScrollDirection.UP)
            steps = 1;
        else if (direction === Clutter.ScrollDirection.DOWN)
            steps = -1;
        else if (direction === Clutter.ScrollDirection.SMOOTH) {
            const [, dy] = event.get_scroll_delta();
            steps = -dy;
            if (event.get_scroll_flags() & Clutter.ScrollFlags.INVERTED)
                steps *= -1;
        }

        return this._adjustMasterVolume(steps)
            ? Clutter.EVENT_STOP
            : Clutter.EVENT_PROPAGATE;
    }

    _setMaster(stream) {
        if (stream === this._master)
            return;

        this._master?.disconnectObject(this);
        this._master = stream;
        this._master?.connectObject(
            'notify::volume', () => this._syncPanelIcon(),
            'notify::is-muted', () => this._syncPanelIcon(),
            this
        );
        this._syncPanelIcon();
    }

    _syncPanelIcon() {
        if (!this._master) {
            this._panelIcon.icon_name = 'audio-volume-high-symbolic';
            return;
        }
        if (streamMuted(this._master) || streamVolume(this._master) < 1) {
            this._panelIcon.icon_name = 'audio-volume-muted-symbolic';
            return;
        }

        const level = streamVolume(this._master) / normalVolume(this._control);
        if (level > 1)
            this._panelIcon.icon_name = 'audio-volume-overamplified-symbolic';
        else if (level < 0.34)
            this._panelIcon.icon_name = 'audio-volume-low-symbolic';
        else if (level < 0.67)
            this._panelIcon.icon_name = 'audio-volume-medium-symbolic';
        else
            this._panelIcon.icon_name = 'audio-volume-high-symbolic';
    }

    _addQuickOutputs(outputs, {presets}, wasOpen) {
        const configured = presets.every(preset => preset.name);
        const justConfigured = configured && this._presetsConfigured === false;
        this._presetsConfigured = configured;

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const settings = new PopupMenu.PopupSubMenuMenuItem('Output switcher settings');
        this.menu.addMenuItem(settings);
        this._presetSettings = settings;

        // Keep four controls visible and show only one flat choice list at a time.
        // A button toggles its list without activating (and closing) the popup.
        const groups = [];
        const showGroup = selected => {
            for (const group of groups) {
                const open = group === selected;
                group.button.label = `${open ? '▾' : '▸'} ${group.title}`;
                for (const item of group.items)
                    item.visible = open;
            }
        };
        const addChoiceGroup = (slot, title, selected, choices, isFallback, enabled = true) => {
            const row = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
            const button = new St.Button({
                label: `▸ ${title}`, accessible_name: title, can_focus: enabled,
                reactive: enabled, track_hover: enabled, style_class: 'button',
            });
            row.add_child(button);
            settings.menu.addMenuItem(row);
            const group = {button, title, items: []};
            groups.push(group);
            if (!enabled)
                return;
            button.connect('clicked', () => {
                const open = group.items[0]?.visible;
                showGroup(open ? null : group);
            });
            const addItem = (label, options) => {
                const item = new PopupMenu.PopupMenuItem(label, options);
                item.label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                item.label.add_style_class_name('app-volume-output-label');
                settings.menu.addMenuItem(item);
                item.hide();
                group.items.push(item);
                return item;
            };
            for (const output of choices) {
                const item = addItem(output.label);
                item.setOrnament(output.name === selected
                    ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
                item.connect('activate', () =>
                    this._onSelectOutputPreset(slot, output.name, isFallback));
            }
            if (!choices.length)
                addItem('No eligible outputs connected', {reactive: false, can_focus: false});
            if (selected) {
                const clear = addItem(isFallback ? 'Clear fallback' : 'Clear preset');
                clear.connect('activate', () => this._onSelectOutputPreset(slot, '', isFallback));
            }
        };
        for (const slot of [0, 1]) {
            const preset = presets[slot];
            const position = slot + 1;
            const status = preset.name && !preset.preferredAvailable ? ' (disconnected)' : '';
            addChoiceGroup(slot, `Preset ${position}: ${preset.label}${status}`, preset.name, outputs, false);
            const fallbackLabel = preset.name ? preset.fallbackLabel : 'Set preset first';
            const choices = outputs.filter(output => !presets.some(entry => entry.name === output.name));
            addChoiceGroup(slot, `Fallback ${position}: ${fallbackLabel}`,
                preset.fallbackName, choices, true, Boolean(preset.name));
        }
        if (!configured) {
            const missing = presets.findIndex(preset => !preset.name);
            if (missing >= 0)
                showGroup(groups[missing * 2]);
        }

        if (!configured || (wasOpen && !justConfigured))
            settings.menu.open(false);
    }

    rebuild({sink, source, groups, maximum, outputs, quickOutputs}) {
        this._maximum = maximum;
        this._setMaster(sink);
        const settingsWereOpen = this._presetSettings?.menu.isOpen ?? false;
        this._presetSettings = null;
        this.menu.removeAll();
        const activeSlot = quickOutputs.presets.findIndex(preset => preset.active);
        this._presetLabel.text = activeSlot < 0 ? '–' : String(activeSlot + 1);
        this.accessible_name = activeSlot < 0
            ? 'App Volume Mixer. Right-click to switch output presets.'
            : `App Volume Mixer. Output ${activeSlot + 1}: ${quickOutputs.presets[activeSlot].currentLabel}. Right-click to switch output.`;

        const addRow = params => this.menu.addMenuItem(new VolumeRow({
            control: this._control,
            maximum,
            onVolumeChanged: this._onAppVolumeChanged,
            ...params,
        }));

        if (sink)
            addRow({streams: [sink], name: 'Output', iconName: 'audio-volume-high-symbolic'});
        if (source)
            addRow({streams: [source], name: 'Input', iconName: 'audio-input-microphone-symbolic'});
        if ((sink || source) && groups.length)
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        for (const group of groups)
            addRow(group);

        if (!sink && !source && !groups.length) {
            this.menu.addMenuItem(new PopupMenu.PopupMenuItem('No active audio streams', {
                reactive: false,
                can_focus: false,
            }));
        }
        this._addQuickOutputs(outputs, quickOutputs, settingsWereOpen);
    }

    destroy() {
        this._presetSettings = null;
        this._master?.disconnectObject(this);
        this._master = null;
        this._middleClickGesture = null;
        this._outputClickGesture = null;
        this._scrollController = null;
        this._onAppVolumeChanged = null;
        this._onSwitchOutput = null;
        this._onSelectOutputPreset = null;
        super.destroy();
    }
});

