import { Injectable, Injector } from '@angular/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap'
import { ConfigService, VaultService, NotificationsService, TranslateService } from 'tabby-core'
import { CommandButton, COMMAND_BUTTON_PRESETS, newCommandButton, missingFields, renderTemplate, answerPrompts } from '../commandButtons'
import { CommandButtonRunModalComponent, CommandButtonRunResult } from '../components/commandButtonRunModal.component'
import { CommandButtonEditorModalComponent } from '../components/commandButtonEditorModal.component'
import type { BaseTerminalTabComponent } from '../api/baseTerminalTab.component'

const VAULT_SECRET_TYPE = 'command-button:secret'
const KEYTAR_SERVICE = 'tabby-command-buttons'

interface Keytar {
    getPassword: (service: string, account: string) => Promise<string|null>
    setPassword: (service: string, account: string, password: string) => Promise<void>
    deletePassword: (service: string, account: string) => Promise<boolean>
}

function loadKeytar (): Keytar|null {
    try {
        // The web version only has a stub
        const keytar = require('keytar') // eslint-disable-line @typescript-eslint/no-var-requires
        const usable = ['getPassword', 'setPassword', 'deletePassword'].every(name => typeof keytar?.[name] === 'function')
        return usable ? keytar : null
    } catch {
        return null
    }
}

@Injectable({ providedIn: 'root' })
export class CommandButtonsService {
    private keytar: Keytar|null|undefined

    constructor (
        private config: ConfigService,
        private vault: VaultService,
        private injector: Injector,
        private notifications: NotificationsService,
        private translate: TranslateService,
    ) { }

    get buttons (): CommandButton[] {
        return this.config.store.terminal.commandButtons ?? []
    }

    get showBar (): boolean {
        return this.config.store.terminal.showCommandButtonBar && this.buttons.length > 0
    }

    private save (buttons: CommandButton[]): void {
        this.config.store.terminal.commandButtons = buttons
        this.config.save()
    }

    /** Opens the editor for a new button from a preset; adds it if saved */
    async add (presetId: string): Promise<void> {
        const preset = COMMAND_BUTTON_PRESETS.find(p => p.id === presetId) ?? COMMAND_BUTTON_PRESETS[0]
        const button = await this.openEditor(newCommandButton(preset, crypto.randomUUID()))
        if (button) {
            this.save([...this.buttons, button])
        }
    }

    async edit (button: CommandButton): Promise<void> {
        const updated = await this.openEditor(button)
        if (updated) {
            this.save(this.buttons.map(b => b.id === button.id ? updated : b))
        }
    }

    async remove (button: CommandButton): Promise<void> {
        await this.forgetValues(button)
        this.save(this.buttons.filter(b => b.id !== button.id))
    }

    move (button: CommandButton, offset: number): void {
        const buttons = [...this.buttons]
        const index = buttons.findIndex(b => b.id === button.id)
        const target = index + offset
        if (index < 0 || target < 0 || target >= buttons.length) {
            return
        }
        buttons.splice(index, 1)
        buttons.splice(target, 0, button)
        this.save(buttons)
    }

    private async openEditor (button: CommandButton): Promise<CommandButton|null> {
        const modal = this.injector.get(NgbModal).open(CommandButtonEditorModalComponent, { size: 'lg' })
        modal.componentInstance.button = JSON.parse(JSON.stringify(button))
        return modal.result.catch(() => null)
    }

    /** Whether secret fields can be remembered (OS keychain or the vault) */
    canRememberSecrets (): boolean {
        return this.vault.isEnabled() || !!this.getKeytar()
    }

    private getKeytar (): Keytar|null {
        if (this.keytar === undefined) {
            this.keytar = loadKeytar()
        }
        return this.keytar
    }

    private async loadSecret (button: CommandButton, key: string): Promise<string|null> {
        try {
            if (this.vault.isEnabled()) {
                return (await this.vault.getSecret(VAULT_SECRET_TYPE, { button: button.id, field: key }))?.value ?? null
            }
            return await this.getKeytar()?.getPassword(KEYTAR_SERVICE, `${button.id}/${key}`) ?? null
        } catch (e) {
            console.warn('Could not load a saved command button value', e)
            return null
        }
    }

    private async saveSecret (button: CommandButton, key: string, value: string): Promise<void> {
        if (this.vault.isEnabled()) {
            const vaultKey = { button: button.id, field: key }
            await this.vault.removeSecret(VAULT_SECRET_TYPE, vaultKey)
            await this.vault.addSecret({ type: VAULT_SECRET_TYPE, key: vaultKey, value })
        } else {
            await this.getKeytar()?.setPassword(KEYTAR_SERVICE, `${button.id}/${key}`, value)
        }
    }

    private async deleteSecret (button: CommandButton, key: string): Promise<void> {
        try {
            if (this.vault.isEnabled()) {
                await this.vault.removeSecret(VAULT_SECRET_TYPE, { button: button.id, field: key })
            } else {
                await this.getKeytar()?.deletePassword(KEYTAR_SERVICE, `${button.id}/${key}`)
            }
        } catch (e) {
            console.warn('Could not delete a saved command button value', e)
        }
    }

    /** Remembered values, then defaults */
    async loadValues (button: CommandButton): Promise<Record<string, string>> {
        const values: Record<string, string> = {}
        for (const field of button.fields) {
            const saved = field.secret ? await this.loadSecret(button, field.key) : button.saved[field.key]
            values[field.key] = saved ?? field.defaultValue
        }
        return values
    }

    hasSavedValues (button: CommandButton): boolean {
        // includes the __secret_ markers of values kept in the keychain or vault
        return Object.keys(button.saved).length > 0
    }

    private async rememberValues (button: CommandButton, values: Record<string, string>): Promise<void> {
        const saved: Record<string, string> = {}
        for (const field of button.fields.filter(f => f.remember)) {
            const value = values[field.key] ?? ''
            if (field.secret) {
                if (value && this.canRememberSecrets()) {
                    try {
                        await this.saveSecret(button, field.key, value)
                        // marks that a secret is stored, without storing it here
                        saved[`__secret_${field.key}`] = '1'
                    } catch (e) {
                        // the other values are still remembered
                        this.notifications.error(this.translate.instant('Could not save the password in the keychain'), String(e))
                    }
                } else {
                    await this.deleteSecret(button, field.key)
                }
            } else if (value) {
                saved[field.key] = value
            }
        }
        this.updateSaved(button, saved)
    }

    async forgetValues (button: CommandButton): Promise<void> {
        for (const field of button.fields.filter(f => f.secret)) {
            await this.deleteSecret(button, field.key)
        }
        this.updateSaved(button, {})
    }

    private updateSaved (button: CommandButton, saved: Record<string, string>): void {
        button.saved = saved
        this.save(this.buttons.map(b => b.id === button.id ? { ...b, saved } : b))
    }

    /**
     * Runs a button in a terminal tab. Asks for values unless every field is remembered
     * (or `ask` is set, e.g. on Shift-click).
     */
    async run (tab: BaseTerminalTabComponent<any>, button: CommandButton, ask = false): Promise<void> {
        let values = await this.loadValues(button)
        if (ask || missingFields(button, values).length) {
            const modal = this.injector.get(NgbModal).open(CommandButtonRunModalComponent)
            const instance = modal.componentInstance as CommandButtonRunModalComponent
            instance.button = button
            instance.values = values
            instance.remember = this.hasSavedValues(button)
            instance.canRememberSecrets = this.canRememberSecrets()
            const result: CommandButtonRunResult|null = await modal.result.catch(() => null)
            if (!result) {
                return
            }
            if (result.forget) {
                await this.forgetValues(button)
            } else if (result.remember) {
                await this.rememberValues(button, result.values)
            } else if (this.hasSavedValues(button)) {
                await this.forgetValues(button)
            }
            values = result.values
        }

        const command = renderTemplate(button.command, values)
        const prompts = answerPrompts(tab.output$, button.responses, values, data => tab.sendInput(data))
        tab.frontend?.focus()
        try {
            if (tab.isSendDelayActive()) {
                await tab.sendTextWithDelay(command)
            } else {
                tab.sendInput(command.split(/\r?\n/).join('\r') + '\r')
            }
        } catch (e) {
            prompts.cancel()
            this.notifications.error(this.translate.instant('Could not run the command button'), String(e))
            return
        }
        await prompts.done
    }
}
