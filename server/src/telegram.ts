// Minimal Telegram Bot API client: one POST per method, JSON in and out.
// The token never appears in errors, results or logs: every message that leaves
// this module goes through redact().

export const DEFAULT_API_BASE = 'https://api.telegram.org';

export class TelegramError extends Error {
  readonly method: string;
  readonly errorCode: number;
  readonly description: string;
  readonly parameters: unknown;

  constructor(method: string, errorCode: number, description: string, parameters?: unknown) {
    super(`Bot API ${method} failed: ${errorCode} ${description}`);
    this.name = 'TelegramError';
    this.method = method;
    this.errorCode = errorCode;
    this.description = description;
    this.parameters = parameters;
  }
}

export interface BotApi {
  call<T = unknown>(method: string, params?: Record<string, unknown>, opts?: CallOptions): Promise<T>;
  /** Replaces the token in any text with "<token>". */
  redact(text: string): string;
}

export interface CallOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface BotApiOptions {
  token: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function redactToken(text: string, token: string): string {
  if (!token) return text;
  let out = text.split(token).join('<token>');
  // The numeric bot id before the colon is public, the secret part after it is not.
  const secret = token.includes(':') ? token.slice(token.indexOf(':') + 1) : '';
  if (secret.length >= 8) out = out.split(secret).join('<token>');
  return out;
}

export function createBotApi(opts: BotApiOptions): BotApi {
  const base = (opts.baseUrl ?? DEFAULT_API_BASE).replace(/\/+$/, '');
  const doFetch = opts.fetchImpl ?? fetch;
  const defaultTimeout = opts.timeoutMs ?? 30_000;
  const redact = (text: string) => redactToken(text, opts.token);

  async function call<T>(method: string, params: Record<string, unknown> = {}, callOpts: CallOptions = {}): Promise<T> {
    const url = `${base}/bot${opts.token}/${method}`;
    let res: Response;
    try {
      res = await doFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(dropUndefined(params)),
        signal: callOpts.signal
          ? AbortSignal.any([AbortSignal.timeout(callOpts.timeoutMs ?? defaultTimeout), callOpts.signal])
          : AbortSignal.timeout(callOpts.timeoutMs ?? defaultTimeout),
      });
    } catch (err) {
      const cause = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      throw new Error(redact(`network error calling ${method}: ${cause}`));
    }
    let body: { ok?: boolean; result?: T; error_code?: number; description?: string; parameters?: unknown };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      throw new TelegramError(method, res.status, redact(`non-JSON response (HTTP ${res.status})`));
    }
    if (!body.ok) {
      throw new TelegramError(method, body.error_code ?? res.status, redact(body.description ?? 'unknown error'), body.parameters);
    }
    return body.result as T;
  }

  return { call, redact };
}

function dropUndefined(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) if (v !== undefined) out[k] = v;
  return out;
}

// ---- the few Bot API shapes the probes read (only the fields we use) ----

export interface TgUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TgChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  first_name?: string;
  username?: string;
}

export interface TgLocation {
  latitude: number;
  longitude: number;
  horizontal_accuracy?: number;
  live_period?: number;
  heading?: number;
}

export interface TgMessageEntity {
  type: string;
  offset: number;
  length: number;
  unix_time?: number;
  date_time_format?: string;
}

export interface TgWidget {
  id?: string;
  width?: number;
  height?: number;
  html: string;
  public_data?: string;
  chat_data?: string;
}

export interface TgMessage {
  message_id: number;
  date: number;
  edit_date?: number;
  chat: TgChat;
  from?: TgUser;
  text?: string;
  entities?: TgMessageEntity[];
  location?: TgLocation;
  voice?: { file_id: string; duration: number; mime_type?: string };
  widget?: TgWidget;
  business_connection_id?: string;
  receiver_user?: TgUser;
  ephemeral_message_id?: number;
  write_access_allowed?: {
    from_request?: boolean;
    web_app_name?: string;
    from_attachment_menu?: boolean;
    inviter?: TgUser;
  };
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  inline_message_id?: string;
  chat_instance: string;
  data?: string;
}

export interface TgWidgetQuery {
  id: string;
  from: TgUser;
  chat?: TgChat;
  message_id?: number;
  inline_message_id?: string;
  chat_instance: string;
  type: { type: string };
  data: string;
  widget_id?: string;
}

export interface TgBusinessConnection {
  id: string;
  user: TgUser;
  user_chat_id: number;
  date: number;
  rights?: Record<string, boolean>;
  is_enabled: boolean;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  callback_query?: TgCallbackQuery;
  widget_query?: TgWidgetQuery;
  business_connection?: TgBusinessConnection;
  business_message?: TgMessage;
  edited_business_message?: TgMessage;
  deleted_business_messages?: { business_connection_id: string; chat: TgChat; message_ids: number[] };
}

/** getMe returns BotFullInfo since Bot API 10.5 (22.11.2026). */
export interface TgBotFullInfo {
  id: number;
  is_bot: true;
  first_name: string;
  username?: string;
  active_usernames?: string[];
  can_join_groups: boolean;
  can_read_all_group_messages: boolean;
  supports_guest_queries?: boolean;
  supports_inline_queries: boolean;
  can_connect_to_business?: boolean;
  has_main_web_app?: boolean;
  has_topics_enabled?: boolean;
  [key: string]: unknown;
}

export type InlineButton = { text: string; callback_data?: string; url?: string; style?: 'danger' | 'success' | 'primary' };
export type InlineKeyboard = { inline_keyboard: InlineButton[][] };
