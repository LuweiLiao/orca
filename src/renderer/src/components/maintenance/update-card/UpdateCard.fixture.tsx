import { defineFixture } from '../../../component-fixtures/component-fixture'
import { NotificationCardStack } from '../../notifications/NotificationCardStack'
import { UpdateCard } from './UpdateCard'

export const available = defineFixture({
  width: 1280,
  store: {
    updateStatus: { state: 'available', version: '1.4.246', changelog: null },
    updateChangelog: null,
    updateCardCollapsed: false,
    dismissedUpdateVersion: null,
    updateReassuranceSeen: true
  },
  render: () => (
    <div className="h-[868px]">
      <NotificationCardStack>
        <UpdateCard />
      </NotificationCardStack>
    </div>
  )
})

export const downloadingLong = defineFixture({
  width: 1280,
  store: {
    updateStatus: { state: 'downloading', version: '1.4.246', percent: 2 },
    updateChangelog: {
      release: {
        title: '超长中文发行说明与LongReleaseTitleWithoutSpacesForNarrowWindows',
        description: Array.from(
          { length: 14 },
          () =>
            '本次更新包含一段很长的中文发行说明，用于确认正文会在窗口内换行并独立滚动。' +
            '代码样式和长无空格字符串也不能撑破卡片边界。' +
            '`BACKEND_WINDOW_RELAY_BROADCAST_CHANNEL_runtime:projectFlow` ' +
            'a7cb6b315b98d6e3d7595da89dbea91a4bd7e88ce4a4b3e70d3f8c4a9a0b0289f'
        ).join(' '),
        releaseNotesUrl: 'https://github.com/stablyai/orca/releases/tag/v1.4.246'
      },
      releasesBehind: 4
    },
    updateCardCollapsed: false,
    dismissedUpdateVersion: null,
    updateReassuranceSeen: true
  },
  render: () => (
    <div className="h-[868px]">
      <NotificationCardStack>
        <UpdateCard />
      </NotificationCardStack>
    </div>
  )
})
