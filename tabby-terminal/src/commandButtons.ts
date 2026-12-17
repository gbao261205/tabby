import { Observable, Subscription } from 'rxjs'
import { stripAnsi, lastOutputLine, compilePattern } from './sendDelay'

/**
 * Command buttons: saved commands with {{placeholders}}, shown as buttons under the terminal
 * (like SecureCRT's button bar). Clicking one asks for the placeholder values, remembering
 * the ones marked `remember` if the user ticks the box, then types the command.
 */

export interface CommandButtonField {
    /** Placeholder name, as in {{key}} */
    key: string
    label: string
    /** Hidden input; remembered values go to the OS keychain or the vault, not the config file */
    secret: boolean
    /** Covered by the dialog's "Remember" box */
    remember: boolean
    /** Pre-filled value when nothing is remembered */
    defaultValue: string
}

/** Answers a prompt the device shows after the command, e.g. a password prompt */
export interface CommandButtonResponse {
    /** Regular expression matched against the last line of output */
    prompt: string
    /** Template sent, followed by Enter */
    send: string
}

export interface CommandButton {
    id: string
    name: string
    /** One or more lines; each is typed and followed by Enter */
    command: string
    fields: CommandButtonField[]
    responses: CommandButtonResponse[]
    /** Remembered values of non-secret fields */
    saved: Record<string, string>
}

export interface CommandButtonPreset {
    id: string
    name: string
    button: Omit<CommandButton, 'id' | 'saved'>
}

const PLACEHOLDER = /\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g

/** Placeholder names in the order they first appear */
export function findPlaceholders (...templates: string[]): string[] {
    const keys: string[] = []
    for (const template of templates) {
        for (const match of template.matchAll(PLACEHOLDER)) {
            if (!keys.includes(match[1])) {
                keys.push(match[1])
            }
        }
    }
    return keys
}

export function renderTemplate (template: string, values: Record<string, string>): string {
    return template.replace(PLACEHOLDER, (_, key: string) => values[key] ?? '')
}

function humanize (key: string): string {
    const words = key.replace(/[_-]+/g, ' ').trim()
    return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A field for a placeholder that has none yet, guessing from its name */
export function defaultField (key: string): CommandButtonField {
    const secret = /pass|secret|token|pwd/i.test(key)
    // A file or path usually changes every time; servers and accounts do not
    const remember = !/file|src|source|dest|path|name/i.test(key) || secret
    return { key, label: humanize(key), secret, remember, defaultValue: '' }
}

/** Fields matching the placeholders in the command and responses, keeping existing settings */
export function syncFields (button: Pick<CommandButton, 'command' | 'responses' | 'fields'>): CommandButtonField[] {
    const keys = findPlaceholders(button.command, ...button.responses.map(r => r.send))
    return keys.map(key => button.fields.find(f => f.key === key) ?? defaultField(key))
}

/** The command as it will be typed, with secret values masked */
export function previewCommand (button: CommandButton, values: Record<string, string>): string {
    const masked = { ...values }
    for (const field of button.fields) {
        if (field.secret && masked[field.key]) {
            masked[field.key] = '••••••'
        }
    }
    return renderTemplate(button.command, masked)
}

/** Fields that still need a value before the button can run without asking */
export function missingFields (button: CommandButton, values: Record<string, string>): CommandButtonField[] {
    return button.fields.filter(f => !f.remember || !values[f.key])
}

export function validateResponsePatterns (button: Pick<CommandButton, 'responses'>): string[] {
    return button.responses.filter(r => r.prompt && !compilePattern(r.prompt)).map(r => r.prompt)
}

/**
 * Watches output for the button's prompts and answers each one once, in order.
 * Resolves when all were answered or after `timeoutMs` without the next prompt.
 */
export function answerPrompts (
    output$: Observable<string>,
    responses: CommandButtonResponse[],
    values: Record<string, string>,
    send: (data: string) => void,
    timeoutMs = 15000,
): { done: Promise<void>, cancel: () => void } {
    const pending = responses
        .map(r => ({ pattern: compilePattern(r.prompt), send: r.send }))
        .filter((r): r is { pattern: RegExp, send: string } => !!r.pattern)
    let subscription: Subscription|null = null
    let timer: ReturnType<typeof setTimeout>|null = null
    let finish: () => void = () => null

    const done = new Promise<void>(resolve => {
        finish = () => {
            subscription?.unsubscribe()
            if (timer) {
                clearTimeout(timer)
            }
            resolve()
        }
        if (!pending.length) {
            finish()
            return
        }
        const restartTimer = () => {
            if (timer) {
                clearTimeout(timer)
            }
            timer = setTimeout(finish, timeoutMs)
        }
        let buffer = ''
        subscription = output$.subscribe(data => {
            buffer = (buffer + stripAnsi(data)).slice(-4000)
            const next = pending[0] as typeof pending[0]|undefined
            if (next && next.pattern.test(lastOutputLine(buffer))) {
                pending.shift()
                buffer = ''
                send(renderTemplate(next.send, values) + '\r')
                if (!pending.length) {
                    finish()
                    return
                }
                restartTimer()
            }
        })
        restartTimer()
    })
    return { done, cancel: () => finish() }
}

export const COMMAND_BUTTON_PRESETS: CommandButtonPreset[] = [
    {
        id: 'juniper-ftp-copy',
        name: 'Juniper: copy a file to an FTP server',
        button: {
            name: 'FTP copy',
            command: 'file copy {{file}} ftp://{{username}}@{{server}}/{{remote_folder}}',
            fields: [
                { key: 'file', label: 'File on the device', secret: false, remember: false, defaultValue: '/var/tmp/' },
                { key: 'username', label: 'FTP account', secret: false, remember: true, defaultValue: '' },
                { key: 'server', label: 'FTP server IP', secret: false, remember: true, defaultValue: '' },
                { key: 'remote_folder', label: 'Folder on the server (optional)', secret: false, remember: true, defaultValue: '' },
                { key: 'password', label: 'FTP password', secret: true, remember: true, defaultValue: '' },
            ],
            // Junos asks "Password for user@host:" instead of taking it in the URL
            responses: [{ prompt: '[Pp]assword[^\\n]*:\\s*$', send: '{{password}}' }],
        },
    },
    {
        id: 'blank',
        name: 'Empty button',
        button: {
            name: 'New button',
            command: '',
            fields: [],
            responses: [],
        },
    },
]

export function newCommandButton (preset: CommandButtonPreset, id: string): CommandButton {
    return {
        ...JSON.parse(JSON.stringify(preset.button)),
        id,
        saved: {},
    }
}
