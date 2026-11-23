// Said & Done on Even G2: draws the frame the server prepared (text and image containers of
// the Even Hub SDK) and sends taps and swipes back. Double tap exits (system confirmation,
// required on the root page). Event routing follows even-realities/evenhub-templates/minimal (MIT).

import {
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
import { POLL_MS, WAITING, deviceText, imageContainer, parseLensState, planDraw, textContainer, textLevels, type ImageBox, type LensAction, type LensLayout, type LensState } from './display.ts'
import { rasterize } from './raster.ts'

// The origin must also be in app.json → permissions → network → whitelist.
const SERVER = (import.meta.env.VITE_SERVER_URL as string | undefined) ?? 'http://localhost:8787'

const bridge = await waitForEvenAppBridge()

let shown: LensLayout | null = null
let lastSeq = -Infinity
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
  queue = queue.then(() => draw(state.layout)).catch((err) => console.warn('draw failed', err))
}

async function refresh(): Promise<void> {
  try {
    const res = await fetch(`${SERVER}/lens/state`, { cache: 'no-store' })
    accept(parseLensState(await res.json()))
  } catch (err) {
    console.warn('state fetch failed', err)
  }
}

async function act(action: LensAction): Promise<void> {
  try {
    const res = await fetch(`${SERVER}/lens/tap`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) })
    accept(parseLensState(await res.json()))
  } catch (err) {
    console.warn('tap failed', err)
  }
}

accept(WAITING)

// Server-Sent Events while they work; polling when the stream is down.
let poller: ReturnType<typeof setInterval> | null = null
const stream = new EventSource(`${SERVER}/lens/stream`)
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

// CLICK_EVENT is 0 and protobuf drops zero values, so a tap arrives with eventType undefined:
// resolve the default inside the envelope check (see the template's comment).
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

const unsubscribe = bridge.onEvenHubEvent((event) => {
  const type = eventTypeOf(event.sysEvent) ?? eventTypeOf(event.textEvent)
  if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    bridge.shutDownPageContainer(1)
    return
  }
  if (type === OsEventTypeList.CLICK_EVENT) void act('click')
  else if (type === OsEventTypeList.SCROLL_TOP_EVENT) void act('up')
  else if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT) void act('down')
  else if (type === OsEventTypeList.SYSTEM_EXIT_EVENT || type === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
    stream.close()
    if (poller) clearInterval(poller)
    unsubscribe()
  }
})
