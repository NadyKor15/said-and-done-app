// Said & Done on Even G2: draws the frame the server prepared (text and image containers of
// the Even Hub SDK) and sends taps and swipes back. Double tap exits (system confirmation,
// required on the root page). Event routing follows even-realities/evenhub-templates/minimal (MIT).
//
// Voice: long press = push to talk (release sends); on the idle frame a tap starts and the next
// tap sends. The glasses mic PCM goes to the server in chunks (POST /lens/audio); the server
// shows "Listening…" on the lens and treats the phrase like her words in Telegram.

import {
  AudioInputSource,
  waitForEvenAppBridge,
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ImageRawDataUpdateResult,
  OsEventTypeList,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
} from '@evenrealities/even_hub_sdk'
import { CHUNK_BYTES, MAX_RECORD_MS, POLL_MS, WAITING, audioUrl, concatBytes, deviceText, imageContainer, micAction, parseLensState, pcmBytes, planDraw, textContainer, textLevels, type ImageBox, type LensAction, type LensLayout, type LensState } from './display.ts'
import { rasterize } from './raster.ts'

// The origin must also be in app.json → permissions → network → whitelist.
const SERVER = (import.meta.env.VITE_SERVER_URL as string | undefined) ?? 'http://localhost:8787'
// Lens key (server --lens-key): given at build time from the vault, never in the source.
const KEY = (import.meta.env.VITE_LENS_KEY as string | undefined) || ''
const KEY_HEADERS: Record<string, string> = KEY ? { 'x-lens-key': KEY } : {}

const bridge = await waitForEvenAppBridge()

let shown: LensLayout | null = null
let lastSeq = -Infinity
let lastKind: string | null = null
let queue: Promise<void> = Promise.resolve()

function page(layout: LensLayout) {
  const levels = textLevels(layout)
  return {
    containerTotalNum: layout.texts.length + layout.images.length,
    textObject: layout.texts.map((t) => new TextContainerProperty(textContainer(t, levels.get(t.id)))),
    imageObject: layout.images.map((i) => new ImageContainerProperty(imageContainer(i))),
  }
}

async function sendImage(i: ImageBox): Promise<void> {
  const res = await bridge.updateImageRawData(
    new ImageRawDataUpdate({ containerID: i.id, containerName: i.name, imageData: Array.from(rasterize(i.image, i.w, i.h)) }),
  )
  if (!ImageRawDataUpdateResult.isSuccess(res)) console.warn('image update failed', i.name, res)
}

async function draw(layout: LensLayout): Promise<void> {
  const plan = planDraw(shown, layout)
  if (plan.kind === 'none') return
  if (plan.kind === 'create') {
    const result = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(page(plan.layout)))
    if (result !== 0) console.error('createStartUpPageContainer failed:', result)
  } else if (plan.kind === 'rebuild') {
    if (!(await bridge.rebuildPageContainer(new RebuildPageContainer(page(plan.layout))))) console.error('rebuildPageContainer failed')
  }
  shown = layout
  // Image updates one at a time: each one is a Bluetooth transfer.
  if (plan.kind === 'upgrade') {
    for (const t of plan.texts) await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: t.id, containerName: t.name, content: deviceText(t.text) }))
    for (const i of plan.images) await sendImage(i)
  } else {
    for (const i of plan.layout.images) await sendImage(i)
  }
}

function accept(state: LensState | null): void {
  if (!state || state.seq < lastSeq) return
  lastSeq = state.seq
  lastKind = state.kind ?? null
  queue = queue.then(() => draw(state.layout)).catch((err) => console.warn('draw failed', err))
}

async function refresh(): Promise<void> {
  try {
    const res = await fetch(`${SERVER}/lens/state`, { cache: 'no-store', headers: KEY_HEADERS })
    accept(parseLensState(await res.json()))
  } catch (err) {
    console.warn('state fetch failed', err)
  }
}

async function act(action: LensAction): Promise<void> {
  try {
    const res = await fetch(`${SERVER}/lens/tap`, { method: 'POST', headers: { 'content-type': 'application/json', ...KEY_HEADERS }, body: JSON.stringify({ action }) })
    accept(parseLensState(await res.json()))
  } catch (err) {
    console.warn('tap failed', err)
  }
}

accept(WAITING)

// Server-Sent Events while they work; polling when the stream is down.
let poller: ReturnType<typeof setInterval> | null = null
// EventSource cannot send headers: the key goes in the query.
const stream = new EventSource(`${SERVER}/lens/stream${KEY ? `?key=${encodeURIComponent(KEY)}` : ''}`)
stream.addEventListener('frame', (e) => {
  if (poller) {
    clearInterval(poller)
    poller = null
  }
  try {
    accept(parseLensState(JSON.parse((e as MessageEvent<string>).data)))
  } catch (err) {
    console.warn('bad frame', err)
  }
})
stream.onerror = () => {
  if (!poller) poller = setInterval(refresh, POLL_MS)
}

// ------------------------------------------------------------------ voice

interface Recording {
  id: string
  seq: number
  via: 'hold' | 'tap'
  pending: Uint8Array[]
  pendingBytes: number
  bytes: number
  chain: Promise<void>
  timer: ReturnType<typeof setTimeout>
}
let rec: Recording | null = null

function postChunk(r: Recording, pcm: Uint8Array, end: boolean): void {
  const seq = r.seq++
  r.chain = r.chain.then(async () => {
    try {
      const res = await fetch(audioUrl(SERVER, r.id, seq, { end, via: seq === 0 ? r.via : undefined }), {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', ...KEY_HEADERS },
        body: pcm as unknown as BodyInit,
      })
      const body = (await res.json().catch(() => ({}))) as { full?: boolean; error?: string }
      if (!res.ok) console.warn('audio chunk', seq, res.status, body.error ?? '')
      if (body.full && rec === r) void stopRecording()
    } catch (err) {
      console.warn('audio chunk failed', seq, err)
    }
  })
}

function flush(r: Recording, end: boolean): void {
  const pcm = concatBytes(r.pending)
  r.pending = []
  r.pendingBytes = 0
  postChunk(r, pcm, end)
}

async function startRecording(via: 'hold' | 'tap'): Promise<void> {
  if (rec) return
  const r: Recording = { id: `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, seq: 0, via, pending: [], pendingBytes: 0, bytes: 0, chain: Promise.resolve(), timer: setTimeout(() => void stopRecording(), MAX_RECORD_MS) }
  rec = r
  postChunk(r, new Uint8Array(0), false) // "Listening…" on the lens right away
  if (!(await bridge.audioControl(true, AudioInputSource.Glasses))) {
    console.warn('glasses mic did not open')
    rec = null
    clearTimeout(r.timer)
    flush(r, true) // the server drops it as too short and gives the lens back
  }
}

async function stopRecording(): Promise<void> {
  const r = rec
  if (!r) return
  rec = null
  clearTimeout(r.timer)
  await bridge.audioControl(false)
  flush(r, true)
}

function onAudio(pcm: Uint8Array): void {
  const r = rec
  if (!r || !pcm.length) return
  r.pending.push(pcm)
  r.pendingBytes += pcm.length
  r.bytes += pcm.length
  if (r.pendingBytes >= CHUNK_BYTES) flush(r, false)
}

/** Touch with the mic in mind; false = not about the mic, send it to the server as before. */
function micTouch(input: 'long_press' | 'long_press_release' | 'click'): boolean {
  const a = micAction(input, rec !== null, lastKind)
  if (a === 'start-hold') void startRecording('hold')
  else if (a === 'start-tap') void startRecording('tap')
  else if (a === 'stop') void stopRecording()
  return a !== 'pass' || input !== 'click'
}

// CLICK_EVENT is 0 and protobuf drops zero values, so a tap arrives with eventType undefined:
// resolve the default inside the envelope check (see the template's comment).
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

const unsubscribe = bridge.onEvenHubEvent((event) => {
  if (event.audioEvent) {
    onAudio(pcmBytes(event.audioEvent.audioPcm))
    return
  }
  const type = eventTypeOf(event.sysEvent) ?? eventTypeOf(event.textEvent)
  if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    bridge.shutDownPageContainer(1)
    return
  }
  if (type === OsEventTypeList.LONG_PRESS_EVENT) micTouch('long_press')
  else if (type === OsEventTypeList.LONG_PRESS_RELEASE_EVENT) micTouch('long_press_release')
  else if (type === OsEventTypeList.CLICK_EVENT) {
    if (!micTouch('click')) void act('click')
  }
  else if (type === OsEventTypeList.SCROLL_TOP_EVENT) void act('up')
  else if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT) void act('down')
  else if (type === OsEventTypeList.SYSTEM_EXIT_EVENT || type === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
    stream.close()
    if (poller) clearInterval(poller)
    void stopRecording()
    unsubscribe()
  }
})
