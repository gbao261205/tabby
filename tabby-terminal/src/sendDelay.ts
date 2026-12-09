/**
 * Send delay: sends pasted text or a text file line by line, slowly enough
 * for devices with small input buffers (network gear on a serial console, etc.).
 *
 * Kept free of Angular so it can be unit-tested on its own.
 */
import { Observable, Subject, Subscription } from 'rxjs'

export type SendDelayWaitMode = 'none' | 'prompt' | 'echo'

export interface SendDelayOptions {
    enabled: boolean
    /** Name of the last preset applied, for display only */
    preset: string
    /** Milliseconds to wait after each character */
    characterDelay: number
    /** Milliseconds to wait after each line */
    lineDelay: number
    /** What to wait for after each line before sending the next one */
    waitFor: SendDelayWaitMode
    /** Regular expression matched against the last output line */
    promptPattern: string
    /** Milliseconds to wait for the prompt or echo before sending the next line anyway */
    waitTimeout: number
    /** Pause and ask when the output matches one of `errorPatterns` */
    stopOnError: boolean
    /** One regular expression per line, case-insensitive */
    errorPatterns: string
    /** Remove spaces and tabs at the start of each line */
    stripIndentation: boolean
    /** Do not send lines starting with one of `commentPrefixes` */
    skipComments: boolean
    /** Space-separated list, e.g. "! #" */
    commentPrefixes: string
    /** Do not send empty lines */
    skipEmptyLines: boolean
}

export interface ProfileSendDelayOptions extends SendDelayOptions {
    /** Use the global settings instead of the ones in this profile */
    useGlobal: boolean
}

export const SEND_DELAY_DEFAULTS: SendDelayOptions = {
    enabled: false,
    preset: 'custom',
    characterDelay: 0,
    lineDelay: 0,
    waitFor: 'none',
    promptPattern: '[>#$%\\]]\\s*$',
    waitTimeout: 3000,
    stopOnError: false,
    errorPatterns: [
        '^\\s*% ?(Invalid|Incomplete|Ambiguous|Unknown|Unrecognized)',
        '^\\s*Error:',
        'syntax error',
        'unknown command',
        'bad command name',
    ].join('\n'),
    stripIndentation: false,
    skipComments: false,
    commentPrefixes: '! #',
    skipEmptyLines: false,
}

export interface SendDelayPreset {
    id: string
    /** For buttons */
    shortName: string
    name: string
    options: Partial<SendDelayOptions>
}

export const SEND_DELAY_PRESETS: SendDelayPreset[] = [
    {
        id: 'cisco',
        shortName: 'Cisco',
        name: 'Cisco IOS / IOS-XE / NX-OS',
        options: {
            characterDelay: 0,
            lineDelay: 50,
            waitFor: 'prompt',
            promptPattern: '[>#]\\s*$',
            waitTimeout: 5000,
            stopOnError: true,
            errorPatterns: '^\\s*% ?(Invalid|Incomplete|Ambiguous|Unknown|Unrecognized)',
            commentPrefixes: '!',
        },
    },
    {
        id: 'juniper',
        shortName: 'Juniper',
        name: 'Juniper Junos',
        options: {
            characterDelay: 0,
            lineDelay: 20,
            waitFor: 'prompt',
            promptPattern: '[>#%]\\s*$',
            waitTimeout: 5000,
            stopOnError: true,
            errorPatterns: 'syntax error\nunknown command\n^\\s*error:',
            commentPrefixes: '#',
        },
    },
    {
        id: 'huawei',
        shortName: 'Huawei',
        name: 'Huawei VRP / H3C Comware',
        options: {
            characterDelay: 0,
            lineDelay: 50,
            waitFor: 'prompt',
            promptPattern: '[>\\]]\\s*$',
            waitTimeout: 5000,
            stopOnError: true,
            errorPatterns: '^\\s*Error:\nUnrecognized command\nIncomplete command\nWrong parameter\nToo many parameters',
            commentPrefixes: '#',
        },
    },
    {
        id: 'mikrotik',
        shortName: 'MikroTik',
        name: 'MikroTik RouterOS',
        options: {
            characterDelay: 0,
            lineDelay: 50,
            waitFor: 'prompt',
            promptPattern: '\\]\\s*>\\s*$',
            waitTimeout: 5000,
            stopOnError: true,
            errorPatterns: 'bad command name\nsyntax error\nexpected end of command\nfailure:',
            commentPrefixes: '#',
        },
    },
    {
        id: 'linux',
        shortName: 'Linux',
        name: 'Linux / Unix shell',
        options: {
            characterDelay: 0,
            lineDelay: 0,
            waitFor: 'prompt',
            promptPattern: '[$#%>]\\s*$',
            waitTimeout: 10000,
            stopOnError: false,
            commentPrefixes: '#',
        },
    },
]

/** Whether `options` still has all the values of the preset it names */
export function matchesSendDelayPreset (options: SendDelayOptions): boolean {
    const preset = SEND_DELAY_PRESETS.find(x => x.id === options.preset)
    if (!preset) {
        return true
    }
    return Object.entries(preset.options).every(([key, value]) => {
        const current = options[key]
        return typeof value === 'number' ? Number(current) === value : current === value
    })
}

/** Copies a preset's values into `options` (in place) */
export function applySendDelayPreset (options: SendDelayOptions, presetID: string): void {
    const preset = SEND_DELAY_PRESETS.find(x => x.id === presetID)
    if (preset) {
        Object.assign(options, preset.options)
    }
    options.preset = preset ? presetID : 'custom'
}

/** Fills in anything missing (e.g. settings saved by an older version) */
export function normalizeSendDelayOptions (options: Partial<SendDelayOptions>|null|undefined): SendDelayOptions {
    const result: SendDelayOptions = { ...SEND_DELAY_DEFAULTS }
    for (const key of Object.keys(SEND_DELAY_DEFAULTS)) {
        const value = options?.[key]
        if (value !== undefined && value !== null) {
            result[key] = value
        }
    }
    result.characterDelay = Math.max(0, Number(result.characterDelay) || 0)
    result.lineDelay = Math.max(0, Number(result.lineDelay) || 0)
    result.waitTimeout = Math.max(0, Number(result.waitTimeout) || 0)
    if (!['none', 'prompt', 'echo'].includes(result.waitFor)) {
        result.waitFor = 'none'
    }
    return result
}

export interface PreparedText {
    lines: string[]
    /** Whether the last line is followed by a line break (otherwise it is typed but not submitted) */
    submitLastLine: boolean
}

/**
 * Splits text into the lines to send, applying the text options
 * (indentation, comments, empty lines). Line breaks may be \r, \n or \r\n.
 */
export function prepareTextForSending (text: string, options: Pick<SendDelayOptions, 'stripIndentation'|'skipComments'|'commentPrefixes'|'skipEmptyLines'>): PreparedText {
    const normalized = text.replace(/\r\n|\n/g, '\r')
    const submitLastLine = normalized.endsWith('\r')
    const rawLines = normalized.split('\r')
    if (submitLastLine) {
        rawLines.pop()
    }

    const prefixes = options.skipComments
        ? (options.commentPrefixes || '').split(/\s+/).filter(x => x.length > 0)
        : []

    const lines: string[] = []
    for (let line of rawLines) {
        if (options.stripIndentation) {
            line = line.replace(/^[ \t]+/, '')
        }
        if (prefixes.length && prefixes.some(p => line.trimStart().startsWith(p))) {
            continue
        }
        if (options.skipEmptyLines && line.trim() === '') {
            continue
        }
        lines.push(line)
    }
    return { lines, submitLastLine }
}

// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[P^_][^\x1b]*\x1b\\|\x1b[@-Z\\-_]/g

/** Removes terminal escape sequences, so that output can be matched as plain text */
export function stripAnsi (text: string): string {
    return text.replace(ANSI_PATTERN, '')
}

/** Last line of output, ignoring a trailing line break */
export function lastOutputLine (text: string): string {
    const lines = stripAnsi(text).split(/\r\n|\n|\r/)
    return lines[lines.length - 1]
}

/** Compiles a pattern, or returns null if it is empty or not a valid regular expression */
export function compilePattern (pattern: string, flags = ''): RegExp|null {
    if (!pattern.trim()) {
        return null
    }
    try {
        return new RegExp(pattern, flags)
    } catch {
        return null
    }
}

export function compileErrorPatterns (patterns: string): RegExp[] {
    return patterns.split('\n')
        .map(x => compilePattern(x, 'im'))
        .filter((x): x is RegExp => x !== null)
}

/** Returns the first output line matching one of `patterns`, if any */
export function findError (output: string, patterns: RegExp[]): string|null {
    for (const line of stripAnsi(output).split(/\r\n|\n|\r/)) {
        if (patterns.some(p => p.test(line))) {
            return line.trim()
        }
    }
    return null
}

/** Plain text for showing output to a person: no escape sequences, \n line breaks, at most `maxLines` (the last ones) */
export function formatOutputForDisplay (output: string, maxLines = 15): string {
    const lines = stripAnsi(output)
        .replace(/\r\n/g, '\n')
        // A lone \r returns to the start of the line; keep what was written last
        .split('\n')
        .map(line => line.split('\r').filter(x => x.length).pop() ?? '')
        .map(line => line.replace(/\s+$/, ''))
    while (lines.length && !lines[lines.length - 1]) {
        lines.pop()
    }
    while (lines.length && !lines[0]) {
        lines.shift()
    }
    return lines.slice(-maxLines).join('\n')
}

export type SendErrorDecision = 'continue' | 'stop'

export interface SendErrorInfo {
    /** From 1 */
    lineNumber: number
    total: number
    /** The line as sent */
    line: string
    /** The output line that matched an error pattern */
    error: string
    /** The prompt, the echo of the line and the device's answer, as plain text */
    output: string
}

export interface SendJobHost {
    /** Sends data to the session */
    send: (data: string) => void
    /** Session output */
    output$: Observable<string>
    /** Called when an error is detected; the job waits for the answer */
    onError: (info: SendErrorInfo) => Promise<SendErrorDecision>
    /** Defaults to setTimeout; replaceable in tests */
    sleep?: (ms: number) => Promise<void>
}

export type SendJobState = 'running' | 'paused' | 'cancelled' | 'finished'

/**
 * One run of sending text line by line. Create it, call `run()`, and use
 * `pause()`, `resume()` and `cancel()` while it runs.
 */
export class SendJob {
    readonly total: number
    sent = 0
    state: SendJobState = 'running'
    /** Error message from the last line that matched an error pattern */
    lastError: string|null = null

    get changed$ (): Observable<void> { return this.changed }
    get paused (): boolean { return this.state === 'paused' }
    get cancelled (): boolean { return this.state === 'cancelled' }
    /** Number (from 1) of the line being sent */
    get current (): number { return Math.min(this.sent + 1, this.total) }
    /** Text of the line being sent */
    get currentLine (): string { return this.prepared.lines[Math.min(this.sent, this.total - 1)] ?? '' }
    get percent (): number { return this.total ? Math.round(this.sent / this.total * 100) : 100 }

    private changed = new Subject<void>()
    private resumeWaiters: (() => void)[] = []
    /** Output since the current line started being sent */
    private lineOutput = ''
    /** Output since Enter was sent for the current line */
    private afterEnterOutput = ''
    /** Recent output, to find the prompt the current line was typed after */
    private outputTail = ''
    /** The prompt the current line was typed after */
    private promptBefore = ''
    private outputChanged = new Subject<void>()
    private sleep: (ms: number) => Promise<void>
    private promptPattern: RegExp|null
    private errorPatterns: RegExp[]

    constructor (
        private prepared: PreparedText,
        private options: SendDelayOptions,
        private host: SendJobHost,
    ) {
        this.total = prepared.lines.length
        this.sleep = host.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
        this.promptPattern = compilePattern(options.promptPattern)
        this.errorPatterns = options.stopOnError ? compileErrorPatterns(options.errorPatterns) : []
    }

    pause (): void {
        if (this.state === 'running') {
            this.state = 'paused'
            this.changed.next()
        }
    }

    resume (): void {
        if (this.state === 'paused') {
            this.state = 'running'
            this.changed.next()
            this.wakeUp()
        }
    }

    togglePause (): void {
        if (this.paused) {
            this.resume()
        } else {
            this.pause()
        }
    }

    cancel (): void {
        if (this.state === 'running' || this.state === 'paused') {
            this.state = 'cancelled'
            this.changed.next()
            this.wakeUp()
            this.outputChanged.next()
        }
    }

    async run (): Promise<void> {
        const subscription: Subscription = this.host.output$.subscribe(data => {
            // Only the output for the current line is needed; cap it in case a command prints a lot
            this.lineOutput = (this.lineOutput + data).slice(-50000)
            this.afterEnterOutput = (this.afterEnterOutput + data).slice(-50000)
            this.outputTail = (this.outputTail + data).slice(-4000)
            this.outputChanged.next()
        })
        try {
            for (let i = 0; i < this.prepared.lines.length; i++) {
                if (!await this.checkpoint()) {
                    return
                }
                const line = this.prepared.lines[i]
                const isLast = i === this.prepared.lines.length - 1
                const submit = !isLast || this.prepared.submitLastLine

                this.promptBefore = lastOutputLine(this.outputTail)
                this.lineOutput = ''
                if (!await this.sendLine(line)) {
                    return
                }
                if (submit) {
                    this.afterEnterOutput = ''
                    this.host.send('\r')
                    if (!await this.waitAfterLine(line)) {
                        return
                    }
                }

                if (submit && this.errorPatterns.length) {
                    const error = findError(this.afterEnterOutput, this.errorPatterns)
                    if (error !== null) {
                        this.lastError = error
                        this.pause()
                        const decision = await this.host.onError({
                            lineNumber: i + 1,
                            total: this.total,
                            line,
                            error,
                            output: formatOutputForDisplay(this.promptBefore + this.lineOutput),
                        })
                        if (decision === 'stop') {
                            this.cancel()
                            return
                        }
                        this.resume()
                    }
                }

                // Counted only now, so that while asking about an error the line in question is the current one
                this.sent = i + 1
                this.changed.next()
            }
            this.state = 'finished'
            this.changed.next()
        } finally {
            subscription.unsubscribe()
            this.changed.complete()
        }
    }

    /** Waits while paused; returns false if the job was cancelled */
    private async checkpoint (): Promise<boolean> {
        while (this.state === 'paused') {
            await new Promise<void>(resolve => this.resumeWaiters.push(resolve))
        }
        return this.state !== 'cancelled'
    }

    private wakeUp (): void {
        const waiters = this.resumeWaiters
        this.resumeWaiters = []
        waiters.forEach(x => x())
    }

    private async sendLine (line: string): Promise<boolean> {
        if (this.options.characterDelay > 0) {
            // Array.from splits by code point, so emoji and CJK characters stay whole
            for (const char of Array.from(line)) {
                if (!await this.checkpoint()) {
                    return false
                }
                this.host.send(char)
                await this.sleep(this.options.characterDelay)
            }
        } else if (line.length) {
            this.host.send(line)
        }
        return this.checkpoint()
    }

    private async waitAfterLine (line: string): Promise<boolean> {
        if (this.options.waitFor === 'prompt' && this.promptPattern) {
            const pattern = this.promptPattern
            // The output must contain a line break, so that the echo of the line itself is not taken for the prompt
            await this.waitForOutput(() => /[\r\n]/.test(this.afterEnterOutput) && pattern.test(lastOutputLine(this.afterEnterOutput)))
        } else if (this.options.waitFor === 'echo' && line.trim()) {
            const expected = line.trim()
            await this.waitForOutput(() => stripAnsi(this.lineOutput).includes(expected))
        }
        if (this.options.lineDelay > 0) {
            await this.sleep(this.options.lineDelay)
        }
        return this.checkpoint()
    }

    /** Resolves when `condition` holds, the timeout passes, or the job is cancelled */
    private waitForOutput (condition: () => boolean): Promise<void> {
        return new Promise(resolve => {
            let done = false
            let subscription: Subscription|null = null
            const finish = () => {
                if (!done) {
                    done = true
                    subscription?.unsubscribe()
                    resolve()
                }
            }
            if (condition()) {
                finish()
                return
            }
            subscription = this.outputChanged.subscribe(() => {
                if (this.cancelled || condition()) {
                    finish()
                }
            })
            if (this.options.waitTimeout > 0) {
                this.sleep(this.options.waitTimeout).then(finish, finish)
            }
        })
    }
}
