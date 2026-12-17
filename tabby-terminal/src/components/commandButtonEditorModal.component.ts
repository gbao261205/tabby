import { Component, Input, OnInit } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import { CommandButton, syncFields, validateResponsePatterns } from '../commandButtons'

/** @hidden */
@Component({
    templateUrl: './commandButtonEditorModal.component.pug',
    styleUrls: ['./commandButtonEditorModal.component.scss'],
})
export class CommandButtonEditorModalComponent implements OnInit {
    @Input() button: CommandButton

    constructor (private modalInstance: NgbActiveModal) { }

    ngOnInit (): void {
        this.updateFields()
    }

    /** Keeps one field per {{placeholder}} in the command and the replies */
    updateFields (): void {
        this.button.fields = syncFields(this.button)
    }

    addResponse (): void {
        this.button.responses.push({ prompt: '[Pp]assword[^\\n]*:\\s*$', send: '{{password}}' })
        this.updateFields()
    }

    removeResponse (index: number): void {
        this.button.responses.splice(index, 1)
        this.updateFields()
    }

    get invalidPatterns (): string[] {
        return validateResponsePatterns(this.button)
    }

    get canSave (): boolean {
        return !!this.button.name.trim() && !!this.button.command.trim() && !this.invalidPatterns.length
    }

    save (): void {
        if (!this.canSave) {
            return
        }
        this.button.name = this.button.name.trim()
        this.updateFields()
        // a field that no longer exists keeps no remembered value
        const keys = this.button.fields.map(f => f.key)
        this.button.saved = Object.fromEntries(Object.entries(this.button.saved)
            .filter(([key]) => keys.includes(key.replace(/^__secret_/, ''))))
        this.modalInstance.close(this.button)
    }

    cancel (): void {
        this.modalInstance.dismiss()
    }
}
