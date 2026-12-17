import { Component } from '@angular/core'
import { ConfigService } from 'tabby-core'
import { CommandButton, COMMAND_BUTTON_PRESETS } from '../commandButtons'
import { CommandButtonsService } from '../services/commandButtons.service'

/** @hidden */
@Component({
    selector: 'command-buttons-settings',
    templateUrl: './commandButtonsSettings.component.pug',
    styleUrls: ['./commandButtonsSettings.component.scss'],
})
export class CommandButtonsSettingsComponent {
    presets = COMMAND_BUTTON_PRESETS

    constructor (
        public config: ConfigService,
        public commandButtons: CommandButtonsService,
    ) { }

    trackById (_: number, button: CommandButton): string {
        return button.id
    }
}
