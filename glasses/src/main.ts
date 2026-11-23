// Said & Done on Even G2: shows the lines the server prepared, a tap does the suggested action,
// a double tap exits (system confirmation, required on the root page).
// Event routing follows even-realities/evenhub-templates/minimal (MIT).

import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { POLL_MS, UPGRADE_LIMIT, WAITING, changed, parseLensView, toContent, type LensView } from './display.ts'

// The origin must also be in app.json → permissions → network → whitelist.
const SERVER = (import.meta.env.VITE_SERVER_URL as string | undefined) ?? 'http://localhost:8787'

const bridge = await waitForEvenAppBridge()

const main = new TextContainerProperty({
  xPosition: 0,
  yPosition: 0,
  width: 576,
  height: 288,
  borderWidth: 0,
  borderColor: 5,
  paddingLength: 8,
  containerID: 1,
  containerName: 'main',
  content: toContent(WAITING),
  isEventCapture: 1,
})

const result = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({ containerTotalNum: 1, textObject: [main] }),
)
if (result !== 0) console.error('createStartUpPageContainer failed:', result)

let shown: LensView | null = null

async function draw(view: LensView): Promise<void> {
  if (!changed(shown, view)) return
  shown = view
  await bridge.textContainerUpgrade(
    new TextContainerUpgrade({ containerID: 1, containerName: 'main', content: toContent(view, UPGRADE_LIMIT) }),
  )
}

async function refresh(): Promise<void> {
  try {
    const res = await fetch(`${SERVER}/glasses/state`, { cache: 'no-store' })
    const view = parseLensView(await res.json())
    if (view) await draw(view)
  } catch (err) {
    console.warn('state fetch failed', err)
  }
}

async function tap(): Promise<void> {
  if (!shown?.tap) return
  try {
    const res = await fetch(`${SERVER}/glasses/tap`, { method: 'POST' })
    const view = parseLensView(await res.json())
    if (view) await draw(view)
  } catch (err) {
    console.warn('tap failed', err)
  }
}

// CLICK_EVENT is 0 and protobuf drops zero values, so a tap arrives with eventType undefined:
// resolve the default inside the envelope check (see the template's comment).
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

const timer = setInterval(refresh, POLL_MS)
void refresh()

const unsubscribe = bridge.onEvenHubEvent((event) => {
  const sysType = eventTypeOf(event.sysEvent)
  const textType = eventTypeOf(event.textEvent)
  if (sysType === OsEventTypeList.DOUBLE_CLICK_EVENT || textType === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    bridge.shutDownPageContainer(1)
    return
  }
  if (sysType === OsEventTypeList.CLICK_EVENT || textType === OsEventTypeList.CLICK_EVENT) {
    void tap()
    return
  }
  if (sysType === OsEventTypeList.SYSTEM_EXIT_EVENT || sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
    clearInterval(timer)
    unsubscribe()
  }
})
