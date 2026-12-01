/**
 * @file events.test.ts
 * @description Integration test cho sự kiện của server: tạo cần Manage Events, kiểm tra dữ liệu,
 * quan tâm / bỏ quan tâm, sửa và huỷ (người tạo hoặc Manage Events), thông báo "bắt đầu" chỉ gửi một lần.
 * Cần MongoDB chạy ở MONGODB_URI.
 */

import { Channel } from '../../../src/models/Channel';
import { Event } from '../../../src/models/Event';
import { runEventNotices } from '../../../src/controllers/event.controller';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
let voiceId: string;
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const events = (path = '') => `/api/servers/${w.serverId}/events${path}`;

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
  voiceId = String((await Channel.create({ name: 'Lounge', type: 'voice', serverId: w.serverId }))._id);
});

afterAll(disconnectTestDb);

describe('scheduling', () => {
  it('needs Manage Events', async () => {
    const body = { title: 'Game night', channelId: voiceId, startsAt: inHours(2) };
    expect((await as(w, 'member').post(events(), body)).status).toBe(403);
    expect((await as(w, 'outsider').post(events(), body)).status).toBe(404);
    const res = await as(w, 'mod').post(events(), body);
    expect(res.status).toBe(201);
    expect(res.body.event.meInterested).toBe(true);
  });

  it('checks the place, the times and the channel', async () => {
    expect((await as(w, 'admin').post(events(), { title: 'x', startsAt: inHours(1) })).status).toBe(400);
    expect((await as(w, 'admin').post(events(), { title: 'x', place: 'Cafe', startsAt: inHours(-2) })).status).toBe(
      400
    );
    expect(
      (await as(w, 'admin').post(events(), { title: 'x', place: 'Cafe', startsAt: inHours(3), endsAt: inHours(2) }))
        .status
    ).toBe(400);
    expect(
      (await as(w, 'admin').post(events(), { title: 'x', channelId: w.general, startsAt: inHours(1) })).status
    ).toBe(400);
  });

  it('lists live and upcoming events to members, with their own interest', async () => {
    await as(w, 'admin').post(events(), { title: 'Study session', place: 'Library', startsAt: inHours(5) });
    const res = await as(w, 'member').get(events());
    expect(res.status).toBe(200);
    expect(res.body.events.map((e: { title: string }) => e.title)).toEqual(['Game night', 'Study session']);
    expect(res.body.events[0]).toMatchObject({ interestedCount: 1, meInterested: false });
    expect(res.body.events[0].interested).toBeUndefined();
  });
});

describe('interest, editing and cancelling', () => {
  let id: string;
  beforeAll(async () => {
    id = (await as(w, 'member').get(events())).body.events[0]._id;
  });

  it('lets members mark and unmark interest', async () => {
    expect((await as(w, 'member').put(`/api/events/${id}/interest`)).body).toEqual({
      interestedCount: 2,
      meInterested: true,
    });
    expect((await as(w, 'member').put(`/api/events/${id}/interest`)).body.interestedCount).toBe(2); // twice = once
    expect((await as(w, 'member').delete(`/api/events/${id}/interest`)).body.interestedCount).toBe(1);
  });

  it('lets the organiser or Manage Events edit and cancel, nobody else', async () => {
    const body = { title: 'Game night (moved)', channelId: voiceId, startsAt: inHours(3) };
    expect((await as(w, 'member').patch(`/api/events/${id}`, body)).status).toBe(403);
    expect((await as(w, 'mod').patch(`/api/events/${id}`, body)).status).toBe(200);
    expect((await as(w, 'member').delete(`/api/events/${id}`)).status).toBe(403);
    expect((await as(w, 'admin').delete(`/api/events/${id}`)).status).toBe(200);
    expect(await Event.exists({ _id: id })).toBeNull();
  });
});

describe('starting now', () => {
  it('sends the notice once and keeps the event listed while it runs', async () => {
    const res = await as(w, 'admin').post(events(), { title: 'Right now', place: 'Online', startsAt: inHours(0.01) });
    await Event.updateOne({ _id: res.body.event._id }, { startsAt: new Date(Date.now() - 60_000) });
    await runEventNotices();
    const first = (await Event.findById(res.body.event._id).lean())!.startNoticeAt;
    expect(first).toBeTruthy();
    await runEventNotices();
    expect((await Event.findById(res.body.event._id).lean())!.startNoticeAt!.getTime()).toBe(first!.getTime());
    const list = await as(w, 'member').get(events());
    expect(list.body.events.some((e: { title: string }) => e.title === 'Right now')).toBe(true);
  });
});
