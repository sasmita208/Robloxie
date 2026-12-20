import { apiClient } from './api.js'

export const GIFT_PROGRESS_STATUSES = [
  { value: 'not-started', label: 'Not started' },
  { value: 'purchased', label: 'Purchased' },
  { value: 'packed', label: 'Packed' },
  { value: 'delivered', label: 'Delivered' },
]

const FRONTEND_TO_BACKEND_STATUS = {
  'not-started': 'planning',
  purchased: 'purchased',
  packed: 'wrapped',
  delivered: 'ready_to_give',
}

const BACKEND_TO_FRONTEND_STATUS = Object.fromEntries(
  Object.entries(FRONTEND_TO_BACKEND_STATUS).map(([frontend, backend]) => [
    backend,
    frontend,
  ]),
)

function numericId(value, label) {
  if (
    (typeof value !== 'number' && typeof value !== 'string')
    || (typeof value === 'string' && !/^[1-9]\d*$/.test(value))
  ) {
    throw new Error(`Invalid ${label}.`)
  }

  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`Invalid ${label}.`)
  }
  return id
}

function groupPath(exchangeId) {
  return `/groups/${numericId(exchangeId, 'exchange ID')}`
}

function mapProgress(data) {
  const drawVersion = data?.draw_version_id
  const status = Object.hasOwn(BACKEND_TO_FRONTEND_STATUS, data?.status)
    ? BACKEND_TO_FRONTEND_STATUS[data.status]
    : null

  if (typeof drawVersion !== 'number' || !Number.isSafeInteger(drawVersion) || drawVersion <= 0 || !status) {
    throw new Error('The API returned invalid gift progress.')
  }

  return { drawVersion, status, updatedAt: null }
}

function count(value, label) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`The API returned an invalid ${label} count.`)
  }
  return value
}

function mapSummary(data) {
  const drawVersion = data?.draw_version_id
  if (typeof drawVersion !== 'number' || !Number.isSafeInteger(drawVersion) || drawVersion <= 0) {
    throw new Error('The API returned an invalid gift progress summary.')
  }

  return {
    totalGifts: count(data?.total_assignments, 'total gifts'),
    notStarted: count(data?.planning, 'not started'),
    purchased: count(data?.purchased, 'purchased'),
    packed: count(data?.wrapped, 'packed'),
    delivered: count(data?.ready_to_give, 'delivered'),
  }
}

export function createGiftProgressService(client) {
  return {
    async getOwnGiftProgress(exchangeId) {
      const result = await client.get(
        `${groupPath(exchangeId)}/assignment/progress`,
      )
      return mapProgress(result)
    },

    async updateOwnGiftProgress(exchangeId, status, drawVersionId) {
      if (!Object.hasOwn(FRONTEND_TO_BACKEND_STATUS, status)) {
        throw new Error('Choose a valid gift progress status.')
      }

      const backendStatus = FRONTEND_TO_BACKEND_STATUS[status]

      const result = await client.put(
        `${groupPath(exchangeId)}/assignment/progress`,
        {
          draw_version_id: numericId(drawVersionId, 'draw version ID'),
          status: backendStatus,
        },
      )
      return mapProgress(result)
    },

    async getGiftProgressSummary(exchangeId) {
      const result = await client.get(
        `${groupPath(exchangeId)}/gift-progress/summary`,
      )
      return mapSummary(result)
    },
  }
}

const service = createGiftProgressService(apiClient)

export const getOwnGiftProgress = service.getOwnGiftProgress
export const updateOwnGiftProgress = service.updateOwnGiftProgress
export const getGiftProgressSummary = service.getGiftProgressSummary
