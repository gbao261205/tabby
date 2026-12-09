/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { marker as _ } from '@biesbjerg/ngx-translate-extract-marker'
import { Component, EventEmitter, Input, Output } from '@angular/core'
import { SendDelayOptions, ProfileSendDelayOptions, SEND_DELAY_PRESETS, applySendDelayPreset, compilePattern } from '../sendDelay'

/** @hidden */
@Component({
    selector: 'send-delay-settings',
    templateUrl: './sendDelaySettings.component.pug',
})
export class SendDelaySettingsComponent {
    /** Global settings, or a profile's (which then have `useGlobal`) */
    @Input() options: SendDelayOptions & Partial<Pick<ProfileSendDelayOptions, 'useGlobal'>>
    /** Show the "use global settings" switch */
    @Input() profileMode = false
    /** Emitted on every change, so that global settings can be saved */
    @Output() changed = new EventEmitter<void>()

    presets = SEND_DELAY_PRESETS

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

    applyPreset (presetID: string): void {
        applySendDelayPreset(this.options, presetID)
        this.save()
    }

    save (): void {
        this.changed.emit()
    }
}
