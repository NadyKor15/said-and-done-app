import { afterEach, describe, expect, it } from 'vitest';
import { fallbackTime, isValidDateTimeFormat, parseWhen, withDateTime } from '../server/src/datetime.ts';
import { Approach, formatDistance, haversineMeters, parseLatLon } from '../server/src/geo.ts';
import { summarizeBusiness } from '../server/src/probes/business.ts';
import { sendDateTime } from '../server/src/probes/datetime.ts';
import { LocationTracker, locationFromUpdate } from '../server/src/probes/location.ts';
import type { TgUpdate } from '../server/src/telegram.ts';
import { FakeBotApi, update, user } from './fake-bot-api.ts';

let fake: FakeBotApi;
afterEach(async () => fake?.stop());

describe('geo', () => {
  it('haversine: one degree of latitude ≈ 111.2 km; same point = 0', () => {
    expect(haversineMeters({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(111_195, -1);
    expect(haversineMeters({ lat: 40.7, lon: -74 }, { lat: 40.7, lon: -74 })).toBe(0);
  });

  it('parses "lat,lon" and rejects junk', () => {
    expect(parseLatLon(' 25.76, -80.19 ')).toEqual({ lat: 25.76, lon: -80.19 });
    expect(() => parseLatLon('91,0')).toThrow(/out of range/);
    expect(() => parseLatLon('miami')).toThrow(/expected/);
  });

  it('ETA from the measured speed; arrived inside the radius', () => {
    const target = { lat: 25.0, lon: -80.0 };
    const ap = new Approach(target, { arriveRadiusM: 80, fallbackSpeedMps: null });
    // ~3 km south of the target, then 600 m closer 60 s later (10 m/s)
    const p0 = { lat: 25.0 - 3000 / 111_195, lon: -80.0 };
    const p1 = { lat: 25.0 - 2400 / 111_195, lon: -80.0 };
    const r0 = ap.update(p0, 1000);
    expect(r0.etaMin).toBeNull(); // no speed yet, no fallback
    const r1 = ap.update(p1, 1060);
    expect(r1.speedMps).toBeCloseTo(10, 0);
    expect(r1.etaMin).toBe(4); // 2400 m / 10 m/s = 240 s
    expect(r1.progress).toBeCloseTo(0.2, 2);
    const r2 = ap.update({ lat: 25.0 - 50 / 111_195, lon: -80.0 }, 1300);
    expect(r2).toMatchObject({ arrived: true, etaMin: 0, progress: 1 });
  });

  it('standing still with GPS jitter keeps the fallback ETA (live 24.11: 4 min jumped to 43 min); driving still updates it', () => {
    const target = { lat: 25.7, lon: -80.25 };
    const home = { lat: 25.7141, lon: -80.25 }; // ≈1.57 km north of the target
    const ap = new Approach(target, { arriveRadiusM: 80, fallbackSpeedMps: 8 });
    const etas: Array<number | null> = [];
    // 12 fixes 4 s apart, each a few metres off (≈2–6 m), as a phone on a table reports
    for (let i = 0; i < 12; i++) {
      const jitter = ((i % 3) - 1) * 0.00004; // ≈ ±4.4 m
      etas.push(ap.update({ lat: home.lat + jitter, lon: home.lon + jitter / 2 }, 1000 + i * 4).etaMin);
    }
    expect(new Set(etas)).toEqual(new Set([4])); // 1.57 km / 8 m/s ≈ 3.3 → 4 min, never 43
    // then he drives south at ≈12 m/s: the measured speed takes over and the ETA falls
    let t = 1000 + 12 * 4;
    let lat = home.lat;
    let last = 4;
    for (let i = 0; i < 6; i++) {
      t += 10;
      lat -= 0.00108; // ≈120 m per 10 s
      const r = ap.update({ lat, lon: home.lon }, t);
      expect(r.etaMin!).toBeLessThanOrEqual(last);
      last = r.etaMin!;
    }
    expect(last).toBeLessThan(4);
  });

  it('formats distance', () => {
    expect(formatDistance(640)).toBe('640 m');
    expect(formatDistance(1234)).toBe('1.2 km');
  });
});

describe('probe location', () => {
  const target = { lat: 25.0, lon: -80.0 };
  const live = (id: number, lat: number, at: number, edited: boolean): TgUpdate => {
    const m = { message_id: 7, date: 1000, chat: { id: 12, type: 'private' as const }, from: user(12, 'Mike'), location: { latitude: lat, longitude: -80.0, live_period: 3600 } };
    return update(id, edited ? { edited_message: { ...m, edit_date: at } } : { message: m });
  };

  it('reads the first point from message and moves from edited_message', () => {
    expect(locationFromUpdate(live(1, 24.97, 1000, false))).toMatchObject({ name: 'Mike', live: true, edited: false, at: 1000 });
    expect(locationFromUpdate(live(2, 24.98, 1060, true))).toMatchObject({ edited: true, at: 1060 });
    expect(locationFromUpdate(update(3, { message: { message_id: 1, date: 1, chat: { id: 1, type: 'private' }, text: 'hi' } }))).toBeNull();
  });

  it('prints distance, ETA and lens lines as Mike approaches', () => {
    const t = new LocationTracker(target, 'Daycare', 80);
    const a = t.handle(live(1, 25.0 - 3000 / 111_195, 1000, false))!;
    expect(a.line).toBe('Mike · 3.0 km to Daycare · ~7 min (live start)'); // fallback 8 m/s
    const b = t.handle(live(2, 25.0 - 2400 / 111_195, 1060, true))!;
    expect(b.line).toBe('Mike · 2.4 km to Daycare · ~4 min (live update)');
    expect(b.lens).toEqual(['Mike to Daycare · 4 min', '━━━───────────']); // 0.2 of 14 cells
    const c = t.handle(live(3, 25.0 - 30 / 111_195, 1300, true))!;
    expect(c.line).toMatch(/arrived ✓/);
    expect(c.lens).toEqual(['Mike is at Daycare ✓']);
  });
});

describe('date_time entity', () => {
  it('format rule r|w?[dD]?[tT]?', () => {
    for (const f of ['', 'r', 't', 'T', 'd', 'wDT', 'wdt', 'Dt']) expect(isValidDateTimeFormat(f)).toBe(true);
    for (const f of ['rt', 'tw', 'x', 'DD']) expect(isValidDateTimeFormat(f)).toBe(false);
  });

  it('offsets are UTF-16 units (emoji and Cyrillic before the time)', () => {
    const r = withDateTime('📅 Созвон в ', '11:30 AM ET', '.', 1_795_000_000, 't');
    expect(r.text).toBe('📅 Созвон в 11:30 AM ET.');
    expect(r.entities[0]).toEqual({ type: 'date_time', offset: 12, length: 11, unix_time: 1_795_000_000, date_time_format: 't' });
    expect(r.text.slice(12, 23)).toBe('11:30 AM ET');
    expect(withDateTime('a', 'b', '', 1, '').entities[0]).not.toHaveProperty('date_time_format');
  });

  it('parses unix seconds or zoned ISO, refuses a zoneless time', () => {
    expect(parseWhen('1795000000')).toBe(1_795_000_000);
    expect(parseWhen('2026-11-24T11:30:00-05:00')).toBe(Date.UTC(2026, 10, 24, 16, 30) / 1000);
    expect(() => parseWhen('2026-11-24T11:30')).toThrow(/needs a zone/);
  });

  it('fallback text in Florida time', () => {
    expect(fallbackTime(Date.UTC(2026, 10, 24, 16, 30) / 1000, 'America/New_York', 'ET')).toBe('11:30 AM ET');
    expect(fallbackTime(Date.UTC(2026, 10, 24, 16, 30) / 1000, 'America/Los_Angeles', 'PT')).toBe('8:30 AM PT');
  });

  it('probe sends text + entities and checks Telegram kept the entity', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    const at = Date.UTC(2026, 10, 24, 16, 30) / 1000;
    const res = await sendDateTime(api, 7, at);
    const p = fake.callsOf('sendMessage')[0]!.params;
    expect(p.text).toBe('Call moved to 11:30 AM ET. Oleg sees it in his own time.');
    expect(p.entities).toEqual([{ type: 'date_time', offset: 14, length: 11, unix_time: at, date_time_format: 't' }]);
    expect(p).not.toHaveProperty('parse_mode');
    expect(res.kept).toBe(true);
  });
});

describe('probe business (print only)', () => {
  it('summarizes connection, message, edit and delete', () => {
    const conn = summarizeBusiness(update(1, { business_connection: { id: 'bc1', user: user(1, 'Nadya'), user_chat_id: 1, date: 1, rights: { can_reply: true, can_read_messages: true, can_delete_all_messages: false }, is_enabled: true } }));
    expect(conn).toBe('business_connection bc1: Nadya (1), enabled, user_chat_id 1, rights [can_reply, can_read_messages]');
    const msg = summarizeBusiness(update(2, { business_message: { message_id: 5, date: 1, chat: { id: 77, type: 'private' }, from: user(77, 'Jane'), text: 'Can you call me?', business_connection_id: 'bc1' } }));
    expect(msg).toBe('business_message via bc1 in chat 77 from Jane (77): "Can you call me?"');
    const long = summarizeBusiness(update(3, { edited_business_message: { message_id: 5, date: 1, chat: { id: 77, type: 'private' }, text: 'x'.repeat(300), business_connection_id: 'bc1' } }));
    expect(long!.length).toBeLessThan(300);
    const del = summarizeBusiness(update(4, { deleted_business_messages: { business_connection_id: 'bc1', chat: { id: 77, type: 'private' }, message_ids: [5, 6] } }));
    expect(del).toBe('deleted_business_messages via bc1 in chat 77: 5, 6');
    expect(summarizeBusiness(update(5, { message: { message_id: 1, date: 1, chat: { id: 1, type: 'private' } } }))).toBeNull();
  });
});
