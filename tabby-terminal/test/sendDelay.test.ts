import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Subject } from 'rxjs'
import {
    SendJob, SEND_DELAY_DEFAULTS, SendDelayOptions, prepareTextForSending, applySendDelayPreset,
    normalizeSendDelayOptions, matchesSendDelayPreset, stripAnsi, lastOutputLine, findError, compileErrorPatterns, formatOutputForDisplay, SendErrorInfo,
} from '../src/sendDelay.ts'

const textOptions = { stripIndentation: false, skipComments: false, commentPrefixes: '! #', skipEmptyLines: false }

describe('prepareTextForSending', () => {
    it('splits on any line break and keeps whether the last line is submitted', () => {
        assert.deepEqual(prepareTextForSending('a\r\nb\nc\r', textOptions), { lines: ['a', 'b', 'c'], submitLastLine: true })
        assert.deepEqual(prepareTextForSending('a\nb', textOptions), { lines: ['a', 'b'], submitLastLine: false })
    })

    it('strips indentation when asked', () => {
        const text = 'aaaaa{\n    bbbb{\n        cccc\n    }\n}\n'
        assert.deepEqual(prepareTextForSending(text, { ...textOptions, stripIndentation: true }).lines,
            ['aaaaa{', 'bbbb{', 'cccc', '}', '}'])
        assert.deepEqual(prepareTextForSending('\t x', { ...textOptions, stripIndentation: true }).lines, ['x'])
        // Off by default: indentation is kept
        assert.deepEqual(prepareTextForSending('  x\n', textOptions).lines, ['  x'])
    })

    it('skips comments and empty lines when asked', () => {
        const text = '!\nhostname R1\n  ! indented comment\n\n# hash\ninterface Gi0/1\n   \n'
        assert.deepEqual(prepareTextForSending(text, { ...textOptions, skipComments: true }).lines,
            ['hostname R1', '', 'interface Gi0/1', '   '])
        assert.deepEqual(prepareTextForSending(text, { ...textOptions, skipComments: true, skipEmptyLines: true }).lines,
            ['hostname R1', 'interface Gi0/1'])
        assert.deepEqual(prepareTextForSending('!a\n#b\n', { ...textOptions, skipComments: true, commentPrefixes: '!' }).lines, ['#b'])
    })
})

describe('helpers', () => {
    it('strips escape sequences and finds the last line', () => {
        assert.equal(stripAnsi('\x1b[1;32mSwitch\x1b[0m#'), 'Switch#')
        assert.equal(lastOutputLine('show ver\r\n...\r\nSwitch(config)#'), 'Switch(config)#')
    })

    it('finds errors line by line, case-insensitively', () => {
        const patterns = compileErrorPatterns(SEND_DELAY_DEFAULTS.errorPatterns + '\n[invalid regex')
        assert.equal(findError('foo\r\n% Invalid input detected at \'^\' marker.\r\nR1#', patterns), '% Invalid input detected at \'^\' marker.')
        assert.equal(findError('ERROR: bad', patterns), 'ERROR: bad')
        assert.equal(findError('all good\r\nR1#', patterns), null)
    })

    it('formats output for display', () => {
        assert.equal(formatOutputForDisplay('\r\n\x1b[31mR1#\x1b[0mfoo  \r\nbar\r\n\r\n'), 'R1#foo\nbar')
        assert.equal(formatOutputForDisplay('50%\r100%\r\ndone'), '100%\ndone')
        assert.equal(formatOutputForDisplay('1\n2\n3\n4', 2), '3\n4')
    })

    it('applies presets and normalizes options', () => {
        const options = { ...SEND_DELAY_DEFAULTS }
        applySendDelayPreset(options, 'cisco')
        assert.equal(options.preset, 'cisco')
        assert.equal(options.waitFor, 'prompt')
        assert.equal(options.commentPrefixes, '!')
        assert.equal(matchesSendDelayPreset(options), true)
        options.lineDelay = 999
        assert.equal(matchesSendDelayPreset(options), false)
        const normalized = normalizeSendDelayOptions({ characterDelay: -5 as any, lineDelay: '20' as any, waitFor: 'bogus' as any })
        assert.equal(normalized.characterDelay, 0)
        assert.equal(normalized.lineDelay, 20)
        assert.equal(normalized.waitFor, 'none')
        assert.equal(normalized.promptPattern, SEND_DELAY_DEFAULTS.promptPattern)
    })
})

/**
 * A fake network device: echoes what it receives and, on Enter, answers
 * after `latency` ms with the command's output and a new prompt.
 */
function fakeDevice (latency: number, respond: (command: string) => string = () => '') {
    const output = new Subject<string>()
    const received: string[] = []
    let current = ''
    const send = (data: string) => {
        received.push(data)
        if (data === '\r') {
            const command = current
            current = ''
            setTimeout(() => {
                const answer = respond(command)
                output.next('\r\n' + (answer ? answer + '\r\n' : '') + 'R1(config)#')
            }, latency)
        } else {
            current += data
            output.next(data)
        }
    }
    return { output, received, send, typed: () => received.join('') }
}

function options (overrides: Partial<SendDelayOptions>): SendDelayOptions {
    return { ...SEND_DELAY_DEFAULTS, enabled: true, ...overrides }
}

describe('SendJob', () => {
    it('sends every line, then submits it', async () => {
        const device = fakeDevice(1)
        const job = new SendJob(prepareTextForSending('a\nb\nc', textOptions), options({}), {
            send: device.send, output$: device.output, onError: async () => 'continue',
        })
        await job.run()
        assert.equal(device.typed(), 'a\rb\rc')
        assert.equal(job.state, 'finished')
        assert.equal(job.sent, 3)
    })

    it('sends character by character with a character delay', async () => {
        const device = fakeDevice(1)
        const job = new SendJob(prepareTextForSending('ab\n', textOptions), options({ characterDelay: 1 }), {
            send: device.send, output$: device.output, onError: async () => 'continue',
        })
        await job.run()
        assert.deepEqual(device.received, ['a', 'b', '\r'])
    })

    it('waits for the prompt before sending the next line', async () => {
        const device = fakeDevice(40)
        const sentAt: number[] = []
        const start = Date.now()
        const job = new SendJob(prepareTextForSending('one\ntwo\n', textOptions), options({ waitFor: 'prompt', promptPattern: '[>#]\\s*$' }), {
            send: data => {
                sentAt.push(Date.now() - start)
                device.send(data)
            },
            output$: device.output,
            onError: async () => 'continue',
        })
        await job.run()
        assert.equal(device.typed(), 'one\rtwo\r')
        // "two" is only sent once the device answered "one" with a prompt
        assert.ok(sentAt[2] >= 35, `second line sent after ${sentAt[2]}ms`)
    })

    it('does not take a "#" typed in the line itself for the prompt', async () => {
        const device = fakeDevice(40)
        const sentAt: number[] = []
        const start = Date.now()
        const job = new SendJob(prepareTextForSending('description a#\nexit\n', textOptions), options({ waitFor: 'prompt', promptPattern: '[>#]\\s*$' }), {
            send: data => {
                sentAt.push(Date.now() - start)
                device.send(data)
            },
            output$: device.output,
            onError: async () => 'continue',
        })
        await job.run()
        assert.ok(sentAt[2] >= 35)
    })

    it('waits for the echo in echo mode', async () => {
        const output = new Subject<string>()
        const received: string[] = []
        const job = new SendJob(prepareTextForSending('x\ny\n', textOptions), options({ waitFor: 'echo', waitTimeout: 2000 }), {
            send: data => {
                received.push(data)
                // echo only after Enter, a little later
                if (data === '\r') {
                    const line = received[received.length - 2]
                    setTimeout(() => output.next(line + '\r\n'), 20)
                }
            },
            output$: output,
            onError: async () => 'continue',
        })
        await job.run()
        assert.deepEqual(received, ['x', '\r', 'y', '\r'])
    })

    it('gives up waiting after the timeout', async () => {
        const output = new Subject<string>()
        const received: string[] = []
        const start = Date.now()
        const job = new SendJob(prepareTextForSending('a\nb\n', textOptions), options({ waitFor: 'prompt', waitTimeout: 30 }), {
            send: data => received.push(data), output$: output, onError: async () => 'continue',
        })
        await job.run()
        assert.deepEqual(received, ['a', '\r', 'b', '\r'])
        assert.ok(Date.now() - start >= 55)
    })

    it('stops on error when told to', async () => {
        const device = fakeDevice(1, command => command === 'bad' ? '% Invalid input detected at \'^\' marker.' : '')
        const errors: SendErrorInfo[] = []
        const job = new SendJob(prepareTextForSending('good\nbad\nnever\n', textOptions), options({ waitFor: 'prompt', stopOnError: true }), {
            send: device.send,
            output$: device.output,
            onError: async info => {
                errors.push(info)
                return 'stop'
            },
        })
        await job.run()
        assert.equal(errors.length, 1)
        assert.equal(errors[0].lineNumber, 2)
        assert.equal(errors[0].total, 3)
        assert.equal(errors[0].line, 'bad')
        assert.equal(errors[0].error, '% Invalid input detected at \'^\' marker.')
        // The prompt the line was typed after, its echo and the answer, so a ^ marker lines up
        assert.equal(errors[0].output, 'R1(config)#bad\n% Invalid input detected at \'^\' marker.\nR1(config)#')
        assert.equal(device.typed(), 'good\rbad\r')
        assert.equal(job.state, 'cancelled')
    })

    it('continues after an error when told to', async () => {
        const device = fakeDevice(1, command => command === 'bad' ? '% Incomplete command.' : '')
        const job = new SendJob(prepareTextForSending('bad\nnext\n', textOptions), options({ waitFor: 'prompt', stopOnError: true }), {
            send: device.send, output$: device.output, onError: async () => 'continue',
        })
        await job.run()
        assert.equal(device.typed(), 'bad\rnext\r')
        assert.equal(job.state, 'finished')
    })

    it('can be paused, resumed and cancelled', async () => {
        const device = fakeDevice(1)
        const job = new SendJob(prepareTextForSending('1\n2\n3\n4\n', textOptions), options({ lineDelay: 10 }), {
            send: device.send, output$: device.output, onError: async () => 'continue',
        })
        const running = job.run()
        job.pause()
        await new Promise(resolve => setTimeout(resolve, 40))
        const whilePaused = device.typed()
        assert.ok(whilePaused.length <= 2, `sent "${whilePaused}" while paused`)
        job.resume()
        await new Promise(resolve => setTimeout(resolve, 15))
        job.cancel()
        await running
        assert.equal(job.state, 'cancelled')
        assert.ok(job.sent < 4)
    })
})
