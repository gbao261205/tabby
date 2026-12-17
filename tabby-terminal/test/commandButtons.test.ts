import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Subject } from 'rxjs'
import {
    findPlaceholders, renderTemplate, syncFields, previewCommand, missingFields,
    answerPrompts, newCommandButton, COMMAND_BUTTON_PRESETS, validateResponsePatterns,
} from '../src/commandButtons.ts'

const juniper = () => newCommandButton(COMMAND_BUTTON_PRESETS.find(p => p.id === 'juniper-ftp-copy')!, 'id-1')

describe('command button templates', () => {
    it('finds placeholders once, in order', () => {
        assert.deepEqual(findPlaceholders('a {{x}} {{ y }} {{x}}', 'b {{z-1}}'), ['x', 'y', 'z-1'])
    })

    it('renders values and leaves missing ones empty', () => {
        assert.equal(renderTemplate('ftp://{{user}}@{{host}}/{{dir}}', { user: 'u', host: '10.0.0.1' }), 'ftp://u@10.0.0.1/')
    })

    it('renders the Juniper preset', () => {
        const button = juniper()
        const values = { file: '/var/tmp/core.tgz', username: 'noc', server: '10.1.1.10', remote_folder: 'logs/', password: 'p@ss' }
        assert.equal(renderTemplate(button.command, values), 'file copy /var/tmp/core.tgz ftp://noc@10.1.1.10/logs/')
        assert.ok(!renderTemplate(button.command, values).includes('p@ss'), 'password is not in the command')
        assert.equal(previewCommand(button, values), 'file copy /var/tmp/core.tgz ftp://noc@10.1.1.10/logs/')
        assert.deepEqual(validateResponsePatterns(button), [])
    })

    it('keeps field settings and guesses new ones', () => {
        const fields = syncFields({
            command: 'copy {{file}} {{server}}',
            responses: [{ prompt: 'assword', send: '{{password}}' }],
            fields: [{ key: 'server', label: 'Server IP', secret: false, remember: true, defaultValue: '' }],
        })
        assert.deepEqual(fields.map(f => [f.key, f.label, f.secret, f.remember]), [
            ['file', 'File', false, false],
            ['server', 'Server IP', false, true],
            ['password', 'Password', true, true],
        ])
    })

    it('asks for fields that are not remembered', () => {
        const button = juniper()
        const values = { file: '/var/tmp/', username: 'noc', server: '10.1.1.10', remote_folder: '', password: 'x' }
        // the file is never remembered; the empty optional folder still counts as missing
        assert.deepEqual(missingFields(button, values).map(f => f.key), ['file', 'remote_folder'])
    })
})

describe('answerPrompts', () => {
    it('answers the password prompt once', async () => {
        const output = new Subject<string>()
        const sent: string[] = []
        const { done } = answerPrompts(output, juniper().responses, { password: 'secret' }, d => sent.push(d), 1000)
        output.next('noc@sw1> file copy /var/tmp/a ftp://noc@10.1.1.10/\r\n')
        output.next('Password for noc@10.1.1.10:')
        output.next('\r\n/var/tmp/a  100% of 1 kB\r\nnoc@sw1> ')
        output.next('Password for noc@10.1.1.10:')
        await done
        assert.deepEqual(sent, ['secret\r'])
    })

    it('gives up after the timeout', async () => {
        const output = new Subject<string>()
        const sent: string[] = []
        const { done } = answerPrompts(output, juniper().responses, { password: 'secret' }, d => sent.push(d), 50)
        output.next('error: could not connect\r\nnoc@sw1> ')
        await done
        assert.deepEqual(sent, [])
    })

    it('resolves at once without replies', async () => {
        await answerPrompts(new Subject<string>(), [], {}, () => null).done
    })
})
