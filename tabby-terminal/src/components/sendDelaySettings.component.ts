/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { marker as _ } from '@biesbjerg/ngx-translate-extract-marker'
import { Component, EventEmitter, Input, Output } from '@angular/core'
import { SendDelayOptions, ProfileSendDelayOptions, SEND_DELAY_PRESETS, applySendDelayPreset, matchesSendDelayPreset, compilePattern } from '../sendDelay'

let nextInstanceID = 0

/** @hidden */
@Component({
    selector: 'send-delay-settings',
    templateUrl: './sendDelaySettings.component.pug',
    styleUrls: ['./sendDelaySettings.component.scss'],
})
export class SendDelaySettingsComponent {
    /** Global settings, or a profile's (which then have `useGlobal`) */
    @Input() options: SendDelayOptions & Partial<Pick<ProfileSendDelayOptions, 'useGlobal'>>
    /** Show the "use global settings" switch */
    @Input() profileMode = false
    /** Emitted on every change, so that global settings can be saved */
    @Output() changed = new EventEmitter<void>()

    presetChoices = [
        ...SEND_DELAY_PRESETS.map(x => ({ id: x.id, shortName: x.shortName, name: x.name })),
        { id: 'custom', shortName: _('Custom'), name: _('Your own values') },
    ]

    /** Keeps radio button IDs unique when the global and a profile's settings are both open */
    readonly instanceID = nextInstanceID++

    waitModes = [
        { key: 'none', name: _('Nothing') },
        { key: 'prompt', name: _('The prompt') },
        { key: 'echo', name: _('The echo of the line') },
    ]

    get showSettings (): boolean {
        return !this.profileMode || this.options.useGlobal === false
    }

    get promptPatternInvalid (): boolean {
        return !!this.options.promptPattern.trim() && !compilePattern(this.options.promptPattern)
    }

    get invalidErrorPatterns (): string[] {
        return this.options.errorPatterns.split('\n').filter(x => x.trim() && !compilePattern(x))
    }

    get selectedPresetName (): string {
        return this.presetChoices.find(x => x.id === this.options.preset)?.name ?? ''
    }

    applyPreset (presetID: string): void {
        if (presetID === 'custom') {
            this.options.preset = 'custom'
        } else {
            applySendDelayPreset(this.options, presetID)
        }
        this.changed.emit()
    }

    save (): void {
        // Changing a value the preset sets makes these custom settings
        if (!matchesSendDelayPreset(this.options)) {
            this.options.preset = 'custom'
        }
        this.changed.emit()
    }
}
