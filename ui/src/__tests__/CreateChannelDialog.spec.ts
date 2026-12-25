import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import CreateChannelDialog from '../components/CreateChannelDialog.vue'
import type { AdminChannel } from '../core/types'

function channel(overrides: Partial<AdminChannel> = {}): AdminChannel {
  return {
    name: 'chat-channel-demo',
    type: 'GROUP',
    displayName: '演示频道',
    description: '简介',
    avatar: null,
    owner: 'admin',
    visibility: 'AUTHENTICATED',
    postPolicy: 'AUTHENTICATED',
    memberCount: 0,
    members: [],
    announcement: null,
    composerMode: 'INHERIT',
    protectedChannel: false,
    lastMessageAt: null,
    createdAt: '2026-12-20T10:00:00Z',
    messageCount: 0,
    ...overrides,
  }
}

describe('CreateChannelDialog edit mode', () => {
  it('shows the real fixed PUBLIC type for the protected built-in channel', async () => {
    const wrapper = mount(CreateChannelDialog, {
      props: { open: false, channel: channel({ name: 'public', type: 'PUBLIC', protectedChannel: true }) },
      global: { stubs: { teleport: true } },
    })
    await wrapper.setProps({ open: true })
    const typeSelect = wrapper.find('.hc-modal select')
    expect((typeSelect.element as HTMLSelectElement).value).toBe('PUBLIC')
    expect(typeSelect.attributes('disabled')).toBeDefined()
    expect(typeSelect.text()).toContain('公共频道（固定）')
    const allSelects = wrapper.findAll('.hc-modal select')
    expect(allSelects[2]?.attributes('disabled')).toBeUndefined()
    expect(allSelects[3]?.attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).toContain('可见范围、发言权限、指定成员')
  })

  it('keeps ordinary group/topic choices enabled and selects TOPIC for a topic', async () => {
    const wrapper = mount(CreateChannelDialog, {
      props: { open: false, channel: channel({ type: 'TOPIC' }) },
      global: { stubs: { teleport: true } },
    })
    await wrapper.setProps({ open: true })
    const typeSelect = wrapper.find('.hc-modal select')
    expect((typeSelect.element as HTMLSelectElement).value).toBe('TOPIC')
    expect(typeSelect.attributes('disabled')).toBeUndefined()
    expect(typeSelect.text()).not.toContain('公共频道（固定）')
    expect(typeSelect.text()).toContain('群组')
  })
})
