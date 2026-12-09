import { Component, Input, ElementRef, AfterViewInit } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import { SendErrorDecision, SendErrorInfo } from '../sendDelay'

/** @hidden */
@Component({
    templateUrl: './sendErrorModal.component.pug',
    styleUrls: ['./sendErrorModal.component.scss'],
})
export class SendErrorModalComponent implements AfterViewInit {
    @Input() info: SendErrorInfo

    constructor (
        private element: ElementRef,
        private modalInstance: NgbActiveModal,
    ) { }

    get outputLines (): { text: string, isError: boolean }[] {
        const error = this.info.error.trim()
        return this.info.output.split('\n').map(text => ({ text, isError: !!error && text.trim() === error }))
    }

    ngAfterViewInit (): void {
        this.element.nativeElement.querySelector('button[autofocus]')?.focus()
    }

    close (decision: SendErrorDecision): void {
        this.modalInstance.close(decision)
    }
}
