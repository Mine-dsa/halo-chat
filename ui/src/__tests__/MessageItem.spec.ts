import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import MessageItem from '../components/MessageItem.vue'
import type { Me, Message } from '../core/types'

const me: Me = {
  type: 'USER',
  name: 'alice',
  displayName: 'Alice',
  avatar: null,
  canManage: false,
  guestEnabled: true,
  guestUploadEnabled: false,
  messageMaxLength: 2000,
  guestNameMaxLength: 20,
  composerMode: 'BUILTIN',
  maxFileSize: 0,
  maxTotalSize: 0,
  expireDays: 0,
  initialMessageWindow: 16,
  historyBatchSize: 20,
  commentWidgetAvailable: false,
}

function message(overrides: Partial<Message> = {}): Message {
  return {
    name: 'chat-msg-1',
    channel: 'public',
    senderType: 'USER',
    senderName: 'alice',
    senderDisplayName: 'Alice',
    senderAvatar: null,
    contentType: 'TEXT',
    content: 'hello',
    attachments: [],
    source: 'BUILTIN',
    onBehalf: false,
    createdAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  }
}

describe('MessageItem', () => {
  it('renders mirrored HTML through the sanitizer without executing handlers', () => {
    const wrapper = mount(MessageItem, {
      props: {
        me,
        message: message({
          contentType: 'HTML',
          content: '<p>Safe <strong>rich</strong></p><img src=x onerror="window.__xss=1"><script>window.__xss=2</script>',
        }),
      },
    })
    expect(wrapper.html()).toContain('<strong>rich</strong>')
    expect(wrapper.html()).not.toMatch(/onerror|script|window\.__xss/i)
    expect((window as unknown as Record<string, unknown>).__xss).toBeUndefined()
  })

  it('shows delete only for own plain messages and emits the message', async () => {
    const plain = message()
    const wrapper = mount(MessageItem, { props: { me, message: plain } })
    const remove = wrapper.find('.hc-message__delete')
    expect(remove.exists()).toBe(true)
    await remove.trigger('click')
    expect(wrapper.emitted('delete')?.[0]?.[0]).toEqual(plain)

    await wrapper.setProps({ message: message({ source: 'ADMIN', onBehalf: true }) })
    expect(wrapper.find('.hc-message__delete').exists()).toBe(false)
    expect(wrapper.text()).toContain('管理员代发')
  })

  it('renders file attachments as safe external links and expired files as unavailable', () => {
    const wrapper = mount(MessageItem, {
      props: {
        me,
        message: message({
          attachments: [
            { fileRef: 'f1', name: 'note.txt', size: 12, mediaType: null, image: false, url: '/apis/api.chat.halo.run/v1alpha1/files/f1', expired: false },
            { fileRef: 'f2', name: 'old.txt', size: 12, mediaType: null, image: false, url: '/apis/api.chat.halo.run/v1alpha1/files/f2', expired: true },
          ],
        }),
      },
    })
    const link = wrapper.find('a.hc-attachment')
    expect(link.attributes('href')).toBe('/apis/api.chat.halo.run/v1alpha1/files/f1')
    expect(link.attributes('rel')).toContain('noopener')
    expect(wrapper.text()).toContain('文件已过期')
  })
})
