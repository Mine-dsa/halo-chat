import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ChatComposer from '../components/ChatComposer.vue'

describe('ChatComposer', () => {
  it('sends trimmed text on Enter and clears the editor', async () => {
    const wrapper = mount(ChatComposer, { props: { maxLength: 120 } })
    const textarea = wrapper.find('textarea')
    await textarea.setValue('  hello halo  ')
    await textarea.trigger('keydown', { key: 'Enter', shiftKey: false, isComposing: false })
    expect(wrapper.emitted('send')).toEqual([['hello halo']])
    expect((textarea.element as HTMLTextAreaElement).value).toBe('')
  })

  it('keeps Shift+Enter and IME composition from sending', async () => {
    const wrapper = mount(ChatComposer)
    const textarea = wrapper.find('textarea')
    await textarea.setValue('draft')
    await textarea.trigger('keydown', { key: 'Enter', shiftKey: true })
    await textarea.trigger('compositionstart')
    await textarea.trigger('keydown', { key: 'Enter', shiftKey: false, isComposing: true })
    expect(wrapper.emitted('send')).toBeUndefined()
  })

  it('emits a selected file and disables upload when not allowed', async () => {
    const wrapper = mount(ChatComposer, { props: { canUpload: false } })
    const uploadButton = wrapper.find('button[aria-label="当前身份不能上传文件"]')
    expect(uploadButton.attributes('disabled')).toBeDefined()
    await wrapper.setProps({ canUpload: true })
    const input = wrapper.find('input[type="file"]')
    const file = new File(['hello'], 'note.txt', { type: 'text/plain' })
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    await input.trigger('change')
    expect(wrapper.emitted('upload')?.[0]?.[0]).toBeInstanceOf(File)
  })
})
