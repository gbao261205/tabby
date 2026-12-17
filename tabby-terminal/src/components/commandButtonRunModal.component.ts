import { Component, Input, ElementRef, AfterViewInit } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import { CommandButton, CommandButtonField, previewCommand } from '../commandButtons'

export interface CommandButtonRunResult {
    values: Record<string, string>
    remember: boolean
    forget: boolean
}

/** @hidden */
@Component({
    templateUrl: './commandButtonRunModal.component.pug',
    styleUrls: ['./commandButtonRunModal.component.scss'],
})
export class CommandButtonRunModalComponent implements AfterViewInit {
    @Input() button: CommandButton
    @Input() values: Record<string, string> = {}
    @Input() remember = false
    @Input() canRememberSecrets = true
    revealed = new Set<string>()

    constructor (
        private element: ElementRef,
        private modalInstance: NgbActiveModal,
    ) { }

    get rememberedFields (): CommandButtonField[] {
        return this.button.fields.filter(f => f.remember && (!f.secret || this.canRememberSecrets))
    }

    get rememberLabel (): string {
        return this.rememberedFields.map(f => f.label).join(', ')
    }

    get hasSaved (): boolean {
        return Object.keys(this.button.saved).length > 0
    }

    get preview (): string {
        return previewCommand(this.button, this.values)
    }

    ngAfterViewInit (): void {
        // Start at the first field that is not remembered, so saved ones are skipped
        const inputs = Array.from(this.element.nativeElement.querySelectorAll('input.field-input')) as HTMLInputElement[]
        const index = this.button.fields.findIndex(f => !f.remember || !this.values[f.key])
        const target = inputs[Math.max(index, 0)] as HTMLInputElement|undefined
        setTimeout(() => {
            target?.focus()
            target?.select()
        })
    }

    toggleReveal (field: CommandButtonField): void {
        if (this.revealed.has(field.key)) {
            this.revealed.delete(field.key)
        } else {
            this.revealed.add(field.key)
        }
    }

    run (): void {
        this.modalInstance.close({ values: this.values, remember: this.remember, forget: false } as CommandButtonRunResult)
    }

    forget (): void {
        for (const field of this.button.fields) {
            if (field.remember) {
                this.values[field.key] = field.defaultValue
            }
        }
        this.remember = false
        this.modalInstance.close({ values: this.values, remember: false, forget: true } as CommandButtonRunResult)
    }

    cancel (): void {
        this.modalInstance.dismiss()
    }
}
