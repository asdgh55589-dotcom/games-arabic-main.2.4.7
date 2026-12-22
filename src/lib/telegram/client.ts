/**
 * lib/telegram/client.ts — Unified Telegram Bot API client.
 */

import { TelegramRateLimitError } from '@/lib/social/telegram-send'

export { TelegramRateLimitError }

const TELEGRAM_API = 'https://api.telegram.org/bot'

export interface TelegramClientOptions {
  botToken?: string | null
  transport?: { baseUrl?: string }
}

export interface TelegramMessageResult {
  message_id?: number
  [key: string]: unknown
}

export interface TelegramResponse<T = TelegramMessageResult> {
  ok: boolean
  result?: T
  description?: string
  error_code?: number
  [key: string]: unknown
}

export type TelegramParams = Record<string, unknown>

export interface NormalizedTelegramResponse {
  ok: boolean
  messageId?: number
  error?: string
  description?: string
  result?: unknown
}

function asRecord(value: unknown): TelegramParams {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as TelegramParams)
    : {}
}

export interface SendMessageParams {
  chatId?: string
  chat_id?: string
  text?: string
  parseMode?: 'HTML' | 'Markdown' | 'MarkdownV2' | null
  parse_mode?: 'HTML' | 'Markdown' | 'MarkdownV2' | null
  replyMarkup?: object
  reply_markup?: object
  disablePreview?: boolean
  disable_web_page_preview?: boolean
  messageThreadId?: number | null
  message_thread_id?: number | null
}

export interface SendPhotoParams {
  chatId?: string
  chat_id?: string
  photo?: string
  caption?: string
  parseMode?: 'HTML' | 'Markdown' | 'MarkdownV2' | null
  parse_mode?: 'HTML' | 'Markdown' | 'MarkdownV2' | null
  messageThreadId?: number | null
  message_thread_id?: number | null
}

export interface EditMessageParams {
  chatId?: string
  chat_id?: string
  messageId?: number
  message_id?: number
  text?: string
  parseMode?: 'HTML' | 'Markdown' | 'MarkdownV2' | null
  parse_mode?: 'HTML' | 'Markdown' | 'MarkdownV2' | null
}

export interface DeleteMessageParams {
  chatId?: string
  chat_id?: string
  messageId?: number
  message_id?: number
}

function resolveToken(input?: string | null | TelegramClientOptions): string | null {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const opts = input as TelegramClientOptions
    if (opts.botToken !== undefined) {
      return opts.botToken && opts.botToken.length > 0
        ? opts.botToken
        : process.env.TELEGRAM_BOT_TOKEN || null
    }
  }
  if (typeof input === 'string') {
    return input.length > 0 ? input : process.env.TELEGRAM_BOT_TOKEN || null
  }
  if (input == null) {
    return process.env.TELEGRAM_BOT_TOKEN || null
  }
  return process.env.TELEGRAM_BOT_TOKEN || null
}

function redactToken(value: string, token: string | null): string {
  if (!token) return value
  return value.split(token).join('[REDACTED]')
}

export class TelegramClient {
  private botToken: string | null

  constructor(botTokenOrOptions?: string | null | TelegramClientOptions) {
    this.botToken = resolveToken(botTokenOrOptions)
  }

  get token(): string | null {
    return this.botToken
  }

  getToken(): string | null {
    return this.botToken
  }

  setToken(token: string | null): void {
    this.botToken = token && token.length > 0 ? token : null
  }

  private buildUrl(method: string): string {
    if (!this.botToken) return `${TELEGRAM_API}[REDACTED]/${method}`
    return `${TELEGRAM_API}${this.botToken}/${method}`
  }

  private async rawRequest(method: string, body: object): Promise<TelegramResponse> {
    if (!this.botToken) {
      return { ok: false, description: 'Bot token not configured' }
    }
    const url = this.buildUrl(method)
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    } catch (err) {
      const safe = redactToken(String(err), this.botToken)
      return { ok: false, description: safe }
    }

    if (res.status === 429) {
      let retryAfter = 30
      try {
        const data = (await res.json()) as { parameters?: { retry_after?: number } }
        if (typeof data?.parameters?.retry_after === 'number') {
          retryAfter = data.parameters.retry_after
        }
      } catch {
        // ignore
      }
      throw new TelegramRateLimitError(Math.min(retryAfter, 3600))
    }

    let json: TelegramResponse
    try {
      json = (await res.json()) as TelegramResponse
    } catch (err) {
      const safe = redactToken(String(err), this.botToken)
      return { ok: false, description: safe }
    }
    return json
  }

  // Generic request helper (extra)
  async request(method: string, body: object = {}): Promise<TelegramResponse> {
    return this.rawRequest(method, body)
  }

  async getMe(): Promise<TelegramResponse<{ username: string; first_name: string }>> {
    return this.rawRequest('getMe', {}) as Promise<
      TelegramResponse<{ username: string; first_name: string }>
    >
  }

  async getChat(chatId: string): Promise<TelegramResponse<{ title: string; id: number }>> {
    return this.rawRequest('getChat', { chat_id: chatId }) as Promise<
      TelegramResponse<{ title: string; id: number }>
    >
  }

  async sendMessage(
    ...args: unknown[]
  ): Promise<TelegramResponse & { result: TelegramMessageResult }> {
    let params: SendMessageParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = args[0] as SendMessageParams
    } else {
      params = { chatId: args[0] as string, text: args[1] as string, ...asRecord(args[2]) }
    }

    const chatId = params.chatId ?? params.chat_id
    if (!chatId) return { ok: false, description: 'chatId is required', result: {} }

    const body: Record<string, unknown> = {
      chat_id: chatId,
      text: params.text,
    }
    const parseMode = params.parseMode ?? params.parse_mode
    if (parseMode) body.parse_mode = parseMode
    const replyMarkup = params.replyMarkup ?? params.reply_markup
    if (replyMarkup) body.reply_markup = replyMarkup
    const disablePreview = params.disablePreview ?? params.disable_web_page_preview
    if (disablePreview !== undefined) body.disable_web_page_preview = disablePreview
    const threadId = params.messageThreadId ?? params.message_thread_id
    if (threadId != null) body.message_thread_id = threadId

    // Split long messages (keep parity with telegram-bot)
    if (typeof params.text === 'string' && params.text.length > 4096) {
      const chunks = splitMessage(params.text, 4096)
      let last: TelegramResponse & { result: TelegramMessageResult } = { ok: true, result: {} }
      for (const chunk of chunks) {
        last = (await this.rawRequest('sendMessage', {
          ...body,
          text: chunk,
        })) as TelegramResponse & {
          result: TelegramMessageResult
        }
        if (!last.ok) return last
      }
      return last
    }

    return this.rawRequest('sendMessage', body) as Promise<
      TelegramResponse & { result: TelegramMessageResult }
    >
  }

  async sendPhoto(...args: unknown[]): Promise<TelegramResponse> {
    let params: SendPhotoParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = args[0] as SendPhotoParams
    } else {
      if (args[2] && typeof args[2] === 'object') {
        params = { chatId: args[0] as string, photo: args[1] as string, ...asRecord(args[2]) }
      } else {
        params = {
          chatId: args[0] as string,
          photo: args[1] as string,
          caption: args[2] as string,
          ...asRecord(args[3]),
        }
      }
    }

    const chatId = params.chatId ?? params.chat_id
    if (!chatId) return { ok: false, description: 'chatId is required' }

    const body: Record<string, unknown> = {
      chat_id: chatId,
      photo: params.photo,
    }
    if (params.caption !== undefined) body.caption = String(params.caption).slice(0, 1024)
    const parseMode = params.parseMode ?? params.parse_mode
    if (parseMode) body.parse_mode = parseMode
    const threadId = params.messageThreadId ?? params.message_thread_id
    if (threadId != null) body.message_thread_id = threadId

    return this.rawRequest('sendPhoto', body)
  }

  private normalizeResponse(raw: TelegramResponse): NormalizedTelegramResponse {
    const result = raw.result
    let messageId: number | undefined
    if (Array.isArray(result)) {
      messageId = asRecord(result[0]).message_id as number | undefined
    } else if (result && typeof result === 'object') {
      messageId = asRecord(result).message_id as number | undefined
    }
    return {
      ok: raw.ok,
      messageId,
      error: raw.description,
      description: raw.description,
      result: raw.result,
    }
  }

  private mergeOptions(body: Record<string, unknown>, options: unknown): void {
    if (!options || typeof options !== 'object') return
    const mapping: Record<string, string> = {
      parseMode: 'parse_mode',
      parse_mode: 'parse_mode',
      replyMarkup: 'reply_markup',
      reply_markup: 'reply_markup',
      disablePreview: 'disable_web_page_preview',
      disable_web_page_preview: 'disable_web_page_preview',
      messageThreadId: 'message_thread_id',
      message_thread_id: 'message_thread_id',
      thumbnail: 'thumbnail',
      thumb: 'thumbnail',
      caption: 'caption',
    }
    for (const [k, v] of Object.entries(options)) {
      if (v === undefined) continue
      if (k === 'chatId' || k === 'chat_id' || k === 'items' || k === 'media' || k === 'type')
        continue
      const target = mapping[k] ?? k
      body[target] = v
    }
  }

  async sendMediaGroup(...args: unknown[]): Promise<NormalizedTelegramResponse> {
    let params: TelegramParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = asRecord(args[0])
    } else if (Array.isArray(args[1])) {
      params = { chatId: args[0], items: args[1], ...asRecord(args[2]) }
    } else {
      params = { chatId: args[0], items: args[1], ...asRecord(args[2]) }
    }

    const chatId = params.chatId ?? params.chat_id
    const items = params.items ?? params.media ?? []
    if (!chatId) return { ok: false, error: 'chatId is required' }
    if (!Array.isArray(items)) return { ok: false, error: 'items must be an array' }
    if (items.length < 2 || items.length > 10) {
      return { ok: false, error: 'Media group must contain 2-10 items' }
    }
    const types = new Set(items.map((i) => asRecord(i).type))
    if (types.size !== 1) {
      return { ok: false, error: 'All media items must be the same type' }
    }
    const type = asRecord(items[0]).type
    if (type !== 'photo' && type !== 'video') {
      return { ok: false, error: 'Unsupported media type' }
    }
    for (const rawItem of items) {
      const item = asRecord(rawItem)
      if (item.size != null || item.fileSize != null || item.file_size != null) {
        const size = item.size ?? item.fileSize ?? item.file_size
        if (!validateFileSize(type as string, size as number)) {
          return { ok: false, error: 'File too large' }
        }
      }
    }

    const media = items.map((rawItem) => {
      const i = asRecord(rawItem)
      const entry: Record<string, unknown> = { type: i.type, media: i.media }
      if (i.caption !== undefined) entry.caption = String(i.caption).slice(0, 1024)
      return entry
    })

    const body: Record<string, unknown> = { chat_id: chatId, media }
    // top-level options may include caption? no
    this.mergeOptions(body, params)
    // remove items/media from body if merged
    delete body.items
    const raw = await this.rawRequest('sendMediaGroup', body)
    return this.normalizeResponse(raw)
  }

  async sendDocument(...args: unknown[]): Promise<NormalizedTelegramResponse> {
    let params: TelegramParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = asRecord(args[0])
    } else if (args[2] && typeof args[2] === 'object') {
      params = { chatId: args[0], document: args[1], ...asRecord(args[2]) }
    } else {
      params = { chatId: args[0], document: args[1], caption: args[2], ...asRecord(args[3]) }
    }

    const chatId = params.chatId ?? params.chat_id
    if (!chatId) return { ok: false, error: 'chatId is required' }

    const body: Record<string, unknown> = { chat_id: chatId, document: params.document }
    if (params.caption !== undefined) body.caption = String(params.caption).slice(0, 1024)
    this.mergeOptions(body, params)
    const raw = await this.rawRequest('sendDocument', body)
    return this.normalizeResponse(raw)
  }

  async sendVideo(...args: unknown[]): Promise<NormalizedTelegramResponse> {
    let params: TelegramParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = asRecord(args[0])
    } else {
      const chatId = args[0]
      const video = args[1]
      let caption: unknown
      let thumbnail: unknown
      let options: unknown
      if (typeof args[2] === 'string' || args[2] == null) {
        caption = args[2]
        if (typeof args[3] === 'string' || args[3] == null) {
          thumbnail = args[3]
          options = args[4]
        } else {
          options = args[3]
        }
      } else if (args[2] && typeof args[2] === 'object') {
        options = args[2]
      }
      params = { chatId, video, caption, thumbnail, ...asRecord(options) }
      if (params.caption === undefined && asRecord(options).caption !== undefined)
        params.caption = asRecord(options).caption
      if (params.thumbnail === undefined && asRecord(options).thumbnail !== undefined)
        params.thumbnail = asRecord(options).thumbnail
    }

    const chatId = params.chatId ?? params.chat_id
    if (!chatId) return { ok: false, error: 'chatId is required' }

    // file size validation if provided
    const size = params.size ?? params.fileSize ?? params.file_size
    if (size != null && !validateFileSize('video', size as number)) {
      return { ok: false, error: 'File too large' }
    }

    const body: Record<string, unknown> = { chat_id: chatId, video: params.video }
    if (params.caption !== undefined) body.caption = String(params.caption).slice(0, 1024)
    if (params.thumbnail !== undefined) body.thumbnail = params.thumbnail
    this.mergeOptions(body, params)
    const raw = await this.rawRequest('sendVideo', body)
    return this.normalizeResponse(raw)
  }

  async sendAudio(...args: unknown[]): Promise<NormalizedTelegramResponse> {
    let params: TelegramParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = asRecord(args[0])
    } else if (args[2] && typeof args[2] === 'object') {
      params = { chatId: args[0], audio: args[1], ...asRecord(args[2]) }
    } else {
      params = { chatId: args[0], audio: args[1], caption: args[2], ...asRecord(args[3]) }
    }

    const chatId = params.chatId ?? params.chat_id
    if (!chatId) return { ok: false, error: 'chatId is required' }

    const body: Record<string, unknown> = { chat_id: chatId, audio: params.audio }
    if (params.caption !== undefined) body.caption = String(params.caption).slice(0, 1024)
    this.mergeOptions(body, params)
    const raw = await this.rawRequest('sendAudio', body)
    return this.normalizeResponse(raw)
  }

  async sendSticker(...args: unknown[]): Promise<NormalizedTelegramResponse> {
    let params: TelegramParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = asRecord(args[0])
    } else if (args[2] && typeof args[2] === 'object') {
      params = { chatId: args[0], sticker: args[1], ...asRecord(args[2]) }
    } else {
      params = { chatId: args[0], sticker: args[1], ...asRecord(args[2]) }
    }

    const chatId = params.chatId ?? params.chat_id
    if (!chatId) return { ok: false, error: 'chatId is required' }

    const body: Record<string, unknown> = { chat_id: chatId, sticker: params.sticker }
    this.mergeOptions(body, params)
    const raw = await this.rawRequest('sendSticker', body)
    return this.normalizeResponse(raw)
  }

  async sendPoll(...args: unknown[]): Promise<NormalizedTelegramResponse> {
    let params: TelegramParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = asRecord(args[0])
    } else {
      const chatId = args[0]
      const question = args[1]
      let optionsArray: unknown
      let optionsObj: unknown
      if (Array.isArray(args[2])) {
        optionsArray = args[2]
        optionsObj = args[3]
      } else if (args[2] && typeof args[2] === 'object') {
        optionsArray = asRecord(args[2]).options ?? asRecord(args[2]).pollOptions
        optionsObj = args[2]
      }
      params = { chatId, question, options: optionsArray, ...asRecord(optionsObj) }
    }

    const chatId = params.chatId ?? params.chat_id
    if (!chatId) return { ok: false, error: 'chatId is required' }

    const body: Record<string, unknown> = {
      chat_id: chatId,
      question: params.question,
      options: params.options,
    }
    this.mergeOptions(body, params)
    delete body.options // keep options? mergeOptions won't remove; re-set
    body.options = params.options
    const raw = await this.rawRequest('sendPoll', body)
    return this.normalizeResponse(raw)
  }

  async sendLocation(...args: unknown[]): Promise<NormalizedTelegramResponse> {
    let params: TelegramParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = asRecord(args[0])
    } else {
      params = { chatId: args[0], latitude: args[1], longitude: args[2], ...asRecord(args[3]) }
      // support sendLocation(chatId, latitude, longitude, options) signature in task: (chatId, latitude, longitude, options)
      if (args.length === 4 && typeof args[3] === 'object')
        params = { chatId: args[0], latitude: args[1], longitude: args[2], ...asRecord(args[3]) }
    }

    const chatId = params.chatId ?? params.chat_id
    if (!chatId) return { ok: false, error: 'chatId is required' }

    const body: Record<string, unknown> = {
      chat_id: chatId,
      latitude: params.latitude,
      longitude: params.longitude,
    }
    this.mergeOptions(body, params)
    const raw = await this.rawRequest('sendLocation', body)
    return this.normalizeResponse(raw)
  }

  async sendContact(...args: unknown[]): Promise<NormalizedTelegramResponse> {
    let params: TelegramParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = asRecord(args[0])
    } else {
      params = { chatId: args[0], phoneNumber: args[1], firstName: args[2], ...asRecord(args[3]) }
    }

    const chatId = params.chatId ?? params.chat_id
    if (!chatId) return { ok: false, error: 'chatId is required' }

    const body: Record<string, unknown> = {
      chat_id: chatId,
      phone_number: params.phoneNumber ?? params.phone_number,
      first_name: params.firstName ?? params.first_name,
    }
    this.mergeOptions(body, params)
    const raw = await this.rawRequest('sendContact', body)
    return this.normalizeResponse(raw)
  }

  async editMessage(...args: unknown[]): Promise<TelegramResponse> {
    let params: EditMessageParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = args[0] as EditMessageParams
    } else {
      params = {
        chatId: args[0] as string,
        messageId: args[1] as number,
        text: args[2] as string,
        ...asRecord(args[3]),
      }
    }

    const chatId = params.chatId ?? params.chat_id
    const messageId = params.messageId ?? params.message_id
    if (!chatId) return { ok: false, description: 'chatId is required' }
    if (messageId === undefined || messageId === null)
      return { ok: false, description: 'messageId is required' }

    const body: Record<string, unknown> = {
      chat_id: chatId,
      message_id: messageId,
      text: params.text,
    }
    const parseMode = params.parseMode ?? params.parse_mode
    if (parseMode) body.parse_mode = parseMode

    return this.rawRequest('editMessageText', body)
  }

  async deleteMessage(...args: unknown[]): Promise<TelegramResponse> {
    let params: DeleteMessageParams = {}
    if (args.length === 1 && args[0] && typeof args[0] === 'object') {
      params = args[0] as DeleteMessageParams
    } else {
      if (args[1] && typeof args[1] === 'object') {
        params = { chatId: args[0] as string, ...asRecord(args[1]) }
      } else {
        params = { chatId: args[0] as string, messageId: args[1] as number }
      }
    }

    const chatId = params.chatId ?? params.chat_id
    const messageId = params.messageId ?? params.message_id
    if (!chatId) return { ok: false, description: 'chatId is required' }
    if (messageId === undefined || messageId === null)
      return { ok: false, description: 'messageId is required' }

    const body: Record<string, unknown> = {
      chat_id: chatId,
      message_id: messageId,
    }

    return this.rawRequest('deleteMessage', body)
  }

  static validateFileSize(...args: unknown[]): boolean {
    return validateFileSize(...args)
  }

  validateFileSize(...args: unknown[]): boolean {
    return validateFileSize(...args)
  }

  static checkFileSize(...args: unknown[]): { ok: boolean; error?: string } {
    return checkFileSize(...args)
  }

  checkFileSize(...args: unknown[]): { ok: boolean; error?: string } {
    return checkFileSize(...args)
  }

  static isFileSizeValid(...args: unknown[]): boolean {
    return validateFileSize(...args)
  }

  isFileSizeValid(...args: unknown[]): boolean {
    return validateFileSize(...args)
  }
}

function splitMessage(text: string, maxLength: number): string[] {
  if (text.length <= maxLength) return [text]
  const chunks: string[] = []
  let remaining = text
  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      chunks.push(remaining)
      break
    }
    let splitIdx = remaining.lastIndexOf('\n', maxLength)
    if (splitIdx === 0 || splitIdx === -1) splitIdx = maxLength
    chunks.push(remaining.slice(0, splitIdx))
    remaining = remaining.slice(splitIdx).trimStart()
  }
  return chunks
}

export function validateFileSize(...args: unknown[]): boolean {
  let type: unknown
  let size: unknown
  if (args.length === 1 && args[0] && typeof args[0] === 'object') {
    const obj = asRecord(args[0])
    type = obj.type ?? obj.mediaType ?? obj.kind
    size = obj.size ?? obj.fileSize ?? obj.file_size ?? obj.bytes
  } else if (typeof args[0] === 'number') {
    size = args[0]
    type = args[1]
  } else {
    type = args[0]
    size = args[1]
  }
  if (size === null || size === undefined) return true
  const n = Number(size)
  if (!Number.isFinite(n)) return true
  const max = String(type).toLowerCase().includes('video')
    ? 2 * 1024 * 1024 * 1024
    : 50 * 1024 * 1024
  return n <= max
}

export function checkFileSize(...args: unknown[]): { ok: boolean; error?: string } {
  return validateFileSize(...args) ? { ok: true } : { ok: false, error: 'File too large' }
}

export const isFileSizeValid = validateFileSize
export const validateMediaSize = validateFileSize
export const checkMediaSize = checkFileSize
export const isMediaSizeValid = validateFileSize

export default TelegramClient
