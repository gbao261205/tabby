import { Component, Input } from '@angular/core'
import { ConfigService, PlatformService } from 'tabby-core'
import { SessionLogOptions, normalizeSessionLogOptions } from '../sessionLog'

/** @hidden */
@Component({
    selector: 'session-log-settings',
    templateUrl: './sessionLogSettings.component.pug',
    styleUrls: ['./sessionLogSettings.component.scss'],
})
export class SessionLogSettingsComponent {
    @Input() options: SessionLogOptions

    readonly defaultFolder: string|null

    constructor (
        private config: ConfigService,
        private platform: PlatformService,
    ) {
        this.defaultFolder = platform.getDefaultSessionLogFolder()
    }

    get supported (): boolean {
        return this.defaultFolder !== null
    }

    ngOnInit (): void {
        // Older configs may lack some keys: fill them in so the inputs bind to something
        const normalized = normalizeSessionLogOptions(this.options)
        for (const key of Object.keys(normalized)) {
            if (typeof this.options[key] !== typeof normalized[key]) {
                this.options[key] = normalized[key]
            }
        }
    }

    async pickFolder (): Promise<void> {
        const folder = await this.platform.pickDirectory()
        if (folder) {
            this.options.folder = folder
            this.save()
        }
    }

    resetFolder (): void {
        this.options.folder = ''
        this.save()
    }

    save (): void {
        this.config.save()
    }
}
